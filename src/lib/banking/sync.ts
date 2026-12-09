// One download from a bank: the network first, then one write. The run takes
// the lock of its connection (`acquireSyncLock`), checks the consent and the
// session at the intermediary, fetches every page of the booked transactions
// of each account of the bank assigned to an account of the app, decides what
// to do with each transaction, writes the result in one database transaction
// (`writeSyncResult`) and ends the run, which gives the lock back
// (`finishSyncRun`). Nothing here writes by itself, and no database
// transaction is open while the bank answers.
//
// The rule of each transaction of the bank (FR-007), in this order:
// 1. skipped, and counted by reason, when `classifyEntry` says so (not booked,
//    no ID of the entry, no date, another currency, an amount of 0, booked
//    before "Pobieraj od");
// 2. "already there" when the same response gave the entry before;
// 3. a known entry (by its hash on the account of the app, downloaded or moved
//    over from the old version) with the same data (booking date, amount,
//    description) is "already there", and gets the name of the other party
//    when it has none; with other data it waits for a decision (`changed`),
//    unless that version was turned down before ("already decided");
// 4. an unknown entry whose version waits already counts as waiting, and one
//    whose version was decided before as "already decided";
// 5. an unknown entry that looks like a transaction added by hand (the same
//    amount on the same account, booked at most three days apart) waits as
//    `manual_match` next to the nearest one;
// 6. an unknown entry booked no later than the last operation the old version
//    downloaded onto the account waits as `uncertain`;
// 7. anything else is a new transaction, unclassified, with its source.
// An entry with an open version and another version from the bank now closes
// the open one (`superseded`) before the new version goes through the rule,
// so at most one version of an entry waits.
//
// A download started by the user ("Pobierz teraz") also reads the balances of
// each account it fetches, after its transactions, and keeps one
// (`pickBalance`) with them in the same write. A balance is a reading of the
// state of the bank, not a decision: it appends no history entry and does not
// count as a change of the download. A balance the bank refuses or fails to
// give, or gives in another currency only, is a warning of the result
// (`balanceWarnings`), never a failure of the download. The scheduler reads no
// balances.
//
// Each account of the bank is fetched from the day after which it was not yet
// fetched in full in its assignment: from "Pobieraj od" (or all the bank
// gives) the first time, else from `fetched_through` minus
// `FETCH_OVERLAP_DAYS`, to today in Poland. A run has `SYNC_TIME_BUDGET_MS` to
// fetch, checked between the accounts and between the pages of one; past it,
// it ends as `failed` with `time_budget`, shorter than the takeover of a lock,
// so a run never writes after its lock could be taken.
//
// Loaded by the Server Action of "Pobierz teraz", by the database tests and by
// plain `node` (the scheduler), so it imports only packages and relative
// `.ts` paths.

import { and, asc, eq, isNotNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { accounts, bankConnectionAccounts } from "../db/schema.ts";
import { dayInWarsaw } from "../dates/day.ts";
import type {
  AccountId,
  BankConnectionId,
  BankHeldRecordId,
  BankSyncRunId,
  TransactionId,
} from "../ids.ts";
import {
  type BankEntry,
  classifyEntry,
  type UnreadableEntry,
  pickBalance,
  SKIP_REASONS,
  versionHash,
} from "./entries.ts";
import {
  EntryIdentityConflictError,
  findHeldRecords,
  findKnownEntries,
  findManualMatches,
  type HeldVersion,
  migratedCutoff,
} from "./known-entries.ts";
import type { BankProvider, BankTransaction, PsuHeaders } from "./provider.ts";
import { BankProviderError } from "./provider-errors.ts";
import { acquireSyncLock, finishSyncRun } from "./sync-run-write.ts";
import {
  type FetchedAccount,
  type SyncBalance,
  type SyncCounts,
  type SyncHeld,
  type SyncInsert,
  writeSyncResult,
} from "./sync-write.ts";

export type { SyncCounts } from "./sync-write.ts";

/** How long a run may fetch: 20 minutes, less than the takeover of a lock. */
export const SYNC_TIME_BUDGET_MS = 20 * 60 * 1000;

/** Days fetched again before the last day fetched in full, for transactions booked late. */
export const FETCH_OVERLAP_DAYS = 14;

export const TIME_BUDGET_CODE = "time_budget";

export type SyncOutcome =
  | "succeeded"
  | "skipped-running"
  | "rate_limited"
  | "reconnect_required"
  | "failed";

/**
 * Why the balance of an account of the bank was not kept by a download
 * started by the user, named by the account of the bank (its name, which may
 * be missing): `other_currency` when the bank gave balances in other
 * currencies than the account (`currencies`; one in the currency of the
 * account, if any, is still kept), `read_failed` when it refused or failed to
 * give them (`code`, a code only).
 */
export type BalanceWarning = {
  connectionAccountId: FetchedAccount["connectionAccountId"];
  accountName: string | null;
} & (
  | { reason: "other_currency"; accountCurrency: string; currencies: string[] }
  | { reason: "read_failed"; code: string }
);

export type SyncResult = {
  outcome: SyncOutcome;
  /** The run; none when the download did not start (running already, or no active connection). */
  runId?: BankSyncRunId;
  counts: SyncCounts;
  /** The transactions this download inserted, for later suggestions of categories. */
  insertedTransactionIds: TransactionId[];
  /** A code only, for an outcome other than `succeeded`. */
  errorCode?: string;
  /** For `entry_identity_conflict`: the account of the app holding the same entry twice. */
  conflictAccountId?: AccountId;
  /** Whether the headers about the user present were sent to the bank. */
  psuHeadersSent: boolean;
  /** The balances not kept, of a download started by the user; empty otherwise. */
  balanceWarnings: BalanceWarning[];
};

export type SyncOptions = {
  trigger: "manual" | "scheduled";
  /** The headers about the user present to send, all the bank requires; null to send none. */
  psuHeaders: PsuHeaders | null;
  now: Date;
  /** Milliseconds since the epoch, for the time budget; the clock of the machine by default. */
  clock?: () => number;
};

/** Counts at zero. */
export function emptySyncCounts(): SyncCounts {
  return {
    fetched: 0,
    inserted: 0,
    alreadyPresent: 0,
    alreadyDecided: 0,
    held: 0,
    newHeld: 0,
    unreadable: 0,
    counterpartiesFilled: 0,
    superseded: 0,
    skipped: Object.fromEntries(SKIP_REASONS.map((reason) => [reason, 0])) as SyncCounts["skipped"],
    balancesSaved: 0,
    balanceWarnings: 0,
  };
}

class TimeBudgetExceeded extends Error {
  constructor() {
    super("A download from a bank ran out of its time.");
    this.name = "TimeBudgetExceeded";
  }
}

function shiftDays(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/** The first day to fetch an account from, or undefined for all the bank gives. */
export function fetchDateFrom(account: {
  fetchFrom: string | null;
  fetchedThrough: string | null;
}): string | undefined {
  if (account.fetchedThrough === null) {
    return account.fetchFrom ?? undefined;
  }
  const overlap = shiftDays(account.fetchedThrough, -FETCH_OVERLAP_DAYS);
  return account.fetchFrom !== null && overlap < account.fetchFrom ? account.fetchFrom : overlap;
}

/** An account of the bank the run fetches. */
type SyncTarget = {
  connectionAccountId: FetchedAccount["connectionAccountId"];
  /** The name of the account of the bank, for a warning about its balance. */
  name: string | null;
  providerAccountUid: string;
  accountId: AccountId;
  currency: string;
  fetchFrom: string | null;
  fetchedThrough: string | null;
};

/** The accounts of the bank of the connection assigned to an account of the app, with an ID in the session. */
async function syncTargets(
  db: NodePgDatabase,
  connectionId: BankConnectionId,
): Promise<SyncTarget[]> {
  const rows = await db
    .select({
      connectionAccountId: bankConnectionAccounts.id,
      name: bankConnectionAccounts.name,
      providerAccountUid: bankConnectionAccounts.providerAccountUid,
      accountId: bankConnectionAccounts.accountId,
      currency: accounts.currency,
      fetchFrom: bankConnectionAccounts.fetchFrom,
      fetchedThrough: bankConnectionAccounts.fetchedThrough,
    })
    .from(bankConnectionAccounts)
    .innerJoin(accounts, eq(accounts.id, bankConnectionAccounts.accountId))
    .where(
      and(
        eq(bankConnectionAccounts.connectionId, connectionId),
        eq(bankConnectionAccounts.mapping, "assigned"),
        isNotNull(bankConnectionAccounts.providerAccountUid),
      ),
    )
    .orderBy(asc(bankConnectionAccounts.id));
  return rows.flatMap((row) =>
    row.providerAccountUid === null || row.accountId === null
      ? []
      : [{ ...row, providerAccountUid: row.providerAccountUid, accountId: row.accountId }],
  );
}

/** The decisions of a run so far, which each account adds to. */
type PlanParts = {
  inserts: SyncInsert[];
  counterpartyFills: { transactionId: TransactionId; counterpartyName: string }[];
  held: SyncHeld[];
  superseded: BankHeldRecordId[];
  seen: BankHeldRecordId[];
};

/** Closes the open versions of an entry other than `versionHash`: at most one version waits. */
function supersedeOthers(
  versions: readonly HeldVersion[],
  versionHash: string,
  counts: SyncCounts,
  plan: PlanParts,
): void {
  for (const open of versions) {
    if (open.status === "open" && open.versionHash !== versionHash) {
      plan.superseded.push(open.id);
      counts.superseded += 1;
    }
  }
}

/**
 * Whether the same version waits already or was decided on (`same`), so it is
 * not put aside again; counts it and marks it seen by this run.
 */
function seenBefore(same: HeldVersion | undefined, counts: SyncCounts, plan: PlanParts): boolean {
  if (same === undefined || same.status === "superseded") {
    return false;
  }
  plan.seen.push(same.id);
  if (same.status === "open") {
    counts.held += 1;
  } else {
    counts.alreadyDecided += 1;
  }
  return true;
}

/** Decides what to do with the transactions the bank gave for one account (the rule above). */
async function decideAccount(
  db: NodePgDatabase,
  target: SyncTarget,
  bankTransactions: readonly BankTransaction[],
  counts: SyncCounts,
  plan: PlanParts,
): Promise<void> {
  const candidates: BankEntry[] = [];
  const unreadable: UnreadableEntry[] = [];
  const given = new Set<string>();
  for (const tx of bankTransactions) {
    counts.fetched += 1;
    const classified = classifyEntry(tx, { currency: target.currency, fetchFrom: target.fetchFrom });
    if (classified.kind === "skip") {
      counts.skipped[classified.reason] += 1;
      continue;
    }
    if (given.has(classified.entry.entryHash)) {
      counts.alreadyPresent += 1;
      continue;
    }
    given.add(classified.entry.entryHash);
    if (classified.kind === "unreadable") {
      unreadable.push(classified.entry);
    } else {
      candidates.push(classified.entry);
    }
  }
  if (candidates.length === 0 && unreadable.length === 0) {
    return;
  }

  const hashes = [...candidates, ...unreadable].map((entry) => entry.entryHash);
  const [known, held, cutoff] = await Promise.all([
    findKnownEntries(db, target.accountId, hashes),
    findHeldRecords(db, target.accountId, hashes),
    migratedCutoff(db, target.accountId),
  ]);
  const manual = await findManualMatches(
    db,
    target.accountId,
    candidates.filter((entry) => !known.has(entry.entryHash)),
  );

  const base = { accountId: target.accountId, connectionAccountId: target.connectionAccountId };

  // An unreadable one waits for the administrator, who adds it by hand; one
  // the account holds already (inserted or migrated) cannot be compared and
  // counts as present.
  for (const entry of unreadable) {
    counts.unreadable += 1;
    const versions = held.get(entry.entryHash) ?? [];
    supersedeOthers(versions, entry.versionHash, counts, plan);
    if (known.has(entry.entryHash)) {
      counts.alreadyPresent += 1;
      continue;
    }
    const same = versions.find((version) => version.versionHash === entry.versionHash);
    if (seenBefore(same, counts, plan)) {
      continue;
    }
    plan.held.push({
      ...base,
      entry: { ...entry, amountMinor: null },
      reason: "unreadable",
      existingTransactionId: null,
      reopenId: same?.status === "superseded" ? same.id : null,
    });
    counts.held += 1;
    counts.newHeld += 1;
  }

  for (const entry of candidates) {
    const versions = held.get(entry.entryHash) ?? [];
    supersedeOthers(versions, entry.versionHash, counts, plan);
    const same = versions.find((version) => version.versionHash === entry.versionHash);
    const hold = (
      reason: SyncHeld["reason"],
      existingTransactionId: TransactionId | null,
    ): void => {
      plan.held.push({
        ...base,
        entry,
        reason,
        existingTransactionId,
        reopenId: same?.status === "superseded" ? same.id : null,
      });
      counts.held += 1;
      counts.newHeld += 1;
    };
    const decidedBefore = (): boolean => seenBefore(same, counts, plan);

    const existing = known.get(entry.entryHash);
    if (existing !== undefined) {
      const current = versionHash({
        bookingDate: existing.bookingDate,
        amountMinor: existing.amountMinor,
        description: existing.description,
      });
      if (current === entry.versionHash) {
        counts.alreadyPresent += 1;
        if (same !== undefined && same.status !== "superseded") {
          plan.seen.push(same.id);
        }
        if (existing.counterpartyName === null && entry.counterpartyName !== null) {
          plan.counterpartyFills.push({
            transactionId: existing.transactionId,
            counterpartyName: entry.counterpartyName,
          });
        }
      } else if (!decidedBefore()) {
        hold("changed", existing.transactionId);
      }
      continue;
    }
    if (decidedBefore()) {
      continue;
    }
    const lookalike = manual.get(entry.entryHash)?.[0];
    if (lookalike !== undefined) {
      hold("manual_match", lookalike.transactionId);
    } else if (cutoff !== null && entry.bookingDate <= cutoff) {
      hold("uncertain", null);
    } else {
      plan.inserts.push({ ...base, entry });
    }
  }
}

/**
 * The balance of the account `target` as the bank gives it now, or why there
 * is none to keep: a refusal or failure of the intermediary, and an amount it
 * cannot read, are a warning, never a failure of the download.
 */
async function readBalance(
  provider: BankProvider,
  target: SyncTarget,
  psuHeaders: PsuHeaders | undefined,
): Promise<{ balance: SyncBalance | null; warning: BalanceWarning | null }> {
  const about = { connectionAccountId: target.connectionAccountId, accountName: target.name };
  try {
    const balances = await provider.getBalances(
      target.providerAccountUid,
      psuHeaders !== undefined ? { psuHeaders } : {},
    );
    const pick = pickBalance(balances, target.currency);
    return {
      balance:
        pick.balance === null
          ? null
          : { ...pick.balance, connectionAccountId: target.connectionAccountId },
      warning:
        pick.otherCurrencies.length === 0
          ? null
          : {
              ...about,
              reason: "other_currency",
              accountCurrency: target.currency,
              currencies: pick.otherCurrencies,
            },
    };
  } catch (error) {
    if (error instanceof BankProviderError) {
      return { balance: null, warning: { ...about, reason: "read_failed", code: error.code } };
    }
    throw error;
  }
}

/** The outcome and code a failure of a run is recorded with. */
function failureOf(error: unknown): {
  outcome: "rate_limited" | "reconnect_required" | "failed";
  errorCode: string;
  conflictAccountId?: AccountId;
} | null {
  if (error instanceof BankProviderError) {
    if (error.kind === "rate_limited") {
      return { outcome: "rate_limited", errorCode: error.code };
    }
    if (error.kind === "reconnect") {
      return { outcome: "reconnect_required", errorCode: error.code };
    }
    return { outcome: "failed", errorCode: error.code };
  }
  if (error instanceof EntryIdentityConflictError) {
    return { outcome: "failed", errorCode: error.code, conflictAccountId: error.accountId };
  }
  if (error instanceof TimeBudgetExceeded) {
    return { outcome: "failed", errorCode: TIME_BUDGET_CODE };
  }
  return null;
}

/**
 * Downloads the booked transactions of the accounts of the connection
 * `connectionId` assigned to accounts of the app, and writes what the rule
 * above decides. Gives the outcome with its counts; a refusal of the bank or a
 * failure of the intermediary is an outcome, never an exception. Any other
 * error (of the database) ends the run as `failed` and is thrown.
 */
export async function syncConnection(
  db: NodePgDatabase,
  provider: BankProvider,
  connectionId: BankConnectionId,
  options: SyncOptions,
): Promise<SyncResult> {
  const clock = options.clock ?? (() => Date.now());
  const psuHeaders =
    options.psuHeaders !== null && Object.keys(options.psuHeaders).length > 0
      ? options.psuHeaders
      : undefined;
  const psuHeadersSent = psuHeaders !== undefined;
  const counts = emptySyncCounts();
  const balanceWarnings: BalanceWarning[] = [];
  const lock = await acquireSyncLock(db, {
    connectionId,
    trigger: options.trigger,
    psuHeadersSent,
    now: options.now,
  });
  if (!lock.ok) {
    const base = { counts, insertedTransactionIds: [], psuHeadersSent: false, balanceWarnings };
    if (lock.reason === "running") {
      return { ...base, outcome: "skipped-running" };
    }
    if (lock.reason === "not-active" && lock.status === "reconnect_required") {
      return { ...base, outcome: "reconnect_required", errorCode: "reconnect_required" };
    }
    return {
      ...base,
      outcome: "failed",
      errorCode: lock.reason === "not-found" ? "not_found" : "not_active",
    };
  }

  const { runId } = lock;
  const started = clock();
  const withinBudget = (): void => {
    if (clock() - started > SYNC_TIME_BUDGET_MS) {
      throw new TimeBudgetExceeded();
    }
  };
  const finish = async (
    outcome: "succeeded" | "rate_limited" | "reconnect_required" | "failed",
    errorCode: string | null,
    extra: Partial<SyncResult> = {},
  ): Promise<SyncResult> => {
    const ended = await finishSyncRun(db, {
      runId,
      connectionId,
      outcome,
      errorCode,
      now: options.now,
    });
    return {
      outcome: ended.outcome,
      runId,
      counts,
      insertedTransactionIds: [],
      psuHeadersSent,
      balanceWarnings,
      ...(ended.errorCode !== null ? { errorCode: ended.errorCode } : {}),
      ...extra,
    };
  };

  try {
    if (lock.sessionId === null || lock.consentValidUntil.getTime() <= options.now.getTime()) {
      return await finish("reconnect_required", "consent_expired");
    }
    const session = await provider.getSession(lock.sessionId);
    if (session.status !== "AUTHORIZED") {
      return await finish("reconnect_required", `session_${session.status.toLowerCase()}`);
    }

    const dateTo = dayInWarsaw(options.now);
    const targets = await syncTargets(db, connectionId);
    const fetched: { target: SyncTarget; transactions: BankTransaction[] }[] = [];
    const balances: SyncBalance[] = [];
    for (const target of targets) {
      withinBudget();
      const dateFrom = fetchDateFrom(target);
      const bankTransactions = await provider.listTransactions(target.providerAccountUid, {
        ...(dateFrom !== undefined ? { dateFrom } : {}),
        dateTo,
        ...(psuHeaders !== undefined ? { psuHeaders } : {}),
        beforeNextPage: withinBudget,
      });
      withinBudget();
      fetched.push({ target, transactions: bankTransactions });
      if (options.trigger === "manual") {
        const read = await readBalance(provider, target, psuHeaders);
        withinBudget();
        if (read.balance !== null) {
          balances.push(read.balance);
        }
        if (read.warning !== null) {
          balanceWarnings.push(read.warning);
        }
      }
    }

    const plan: PlanParts = { inserts: [], counterpartyFills: [], held: [], superseded: [], seen: [] };
    for (const { target, transactions } of fetched) {
      await decideAccount(db, target, transactions, counts, plan);
    }
    withinBudget();
    const written = await writeSyncResult(db, {
      runId,
      connectionId,
      trigger: options.trigger,
      now: options.now,
      accounts: fetched.map(({ target }) => ({
        connectionAccountId: target.connectionAccountId,
        accountId: target.accountId,
        fetchFrom: target.fetchFrom,
        fetchedThrough: dateTo,
      })),
      ...plan,
      balances,
      counts,
    });
    if (!written.ok) {
      balanceWarnings.length = 0;
      return await finish("failed", written.reason);
    }
    counts.inserted = written.insertedTransactionIds.length;
    counts.counterpartiesFilled = written.counterpartiesFilled;
    counts.balancesSaved = balances.length;
    counts.balanceWarnings = balanceWarnings.length;
    const result = await finish("succeeded", null);
    return { ...result, insertedTransactionIds: written.insertedTransactionIds };
  } catch (error) {
    const failure = failureOf(error);
    if (failure === null) {
      await finish("failed", "unexpected_error").catch(() => undefined);
      throw error;
    }
    // Nothing was written: the counts of a failed run stay at zero, and the
    // balances read were not kept either.
    Object.assign(counts, emptySyncCounts());
    balanceWarnings.length = 0;
    return finish(failure.outcome, failure.errorCode, {
      ...(failure.conflictAccountId !== undefined
        ? { conflictAccountId: failure.conflictAccountId }
        : {}),
    });
  }
}
