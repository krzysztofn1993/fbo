// Writes the result of one download from a bank, decided by `syncConnection`
// (`sync.ts`) after every page was fetched: the new transactions with their
// sources (`insertBankTransactions`), the names of the other party that known transactions lacked, the
// transactions put aside for a decision, the older versions they supersede,
// the runs that saw the held ones again, how far each account was fetched in
// full, the balances the bank gave for a download started by the user, the
// counts of the run and the last successful download of the connection. All
// in one database transaction, and only while the run still holds the lock of
// the connection; when it changed the data (a transaction inserted, a name of
// the other party filled in, a transaction put aside for the first time),
// with one history entry (`bank_sync_completed`, source `bank`) about the
// accounts of the app it changed. A download that changed nothing appends no
// entry. A balance is a reading of the state of the bank, not a decision
// about data: it appends no entry and does not count as a change.
//
// Locks are taken in the order of the other writes: the transactions whose
// name of the other party is filled in first (`FOR UPDATE`, by ascending ID),
// then the accounts of the app (`FOR SHARE`, by ascending ID), then the
// connection (`FOR UPDATE`, where the lock of the run is checked) and its
// accounts of the bank (`FOR UPDATE`, where their assignment is checked
// against the one the run fetched for).
//
// Takes the database handle as a parameter and is loaded by the database
// tests and by plain `node` (the scheduler), so it imports only packages and
// relative `.ts` paths.

import { asc, eq, inArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  accounts,
  bankAccountBalances,
  bankConnectionAccounts,
  bankConnections,
  bankHeldRecords,
  bankSyncRuns,
  transactions,
} from "../db/schema.ts";
import { uuidIn } from "../db/uuid-any.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type {
  AccountId,
  BankConnectionAccountId,
  BankConnectionId,
  BankHeldRecordId,
  BankSyncRunId,
  TransactionId,
} from "../ids.ts";
import { NEXT_VERSION } from "../transactions/transaction-version-write.ts";
import { insertBankTransactions } from "./bank-transaction-write.ts";
import type { BankEntry, PickedBalance, SkipReason } from "./entries.ts";

type HeldReason = (typeof bankHeldRecords.$inferSelect)["reason"];
type SyncTrigger = (typeof bankSyncRuns.$inferSelect)["trigger"];

/** What a download counted, over every account it fetched. */
export type SyncCounts = {
  /** Transactions the bank gave. */
  fetched: number;
  inserted: number;
  /** Known with the same data, or given twice in one response. */
  alreadyPresent: number;
  /** This version was decided on before. */
  alreadyDecided: number;
  /** Waiting for a decision after this download, put aside now or before. */
  held: number;
  /** Put aside for a decision by this download. */
  newHeld: number;
  /** Whose amount could not be read: put aside as `unreadable` or found waiting, or present already. */
  unreadable: number;
  /** Known transactions that got the name of the other party they lacked. */
  counterpartiesFilled: number;
  /** Open versions closed because the bank now gives another one. */
  superseded: number;
  skipped: Record<SkipReason, number>;
  /** Accounts of the bank whose balance was saved (a download started by the user only). */
  balancesSaved: number;
  /**
   * Accounts of the bank whose balance was not read (the bank refused or
   * failed) or that gave a balance in another currency than the account.
   */
  balanceWarnings: number;
};

/** An account of the bank fetched in full, with the assignment the run fetched it for. */
export type FetchedAccount = {
  connectionAccountId: BankConnectionAccountId;
  accountId: AccountId;
  fetchFrom: string | null;
  /** The last day fetched (`date_to`). */
  fetchedThrough: string;
};

/** A transaction of the bank to insert into an account of the app. */
export type SyncInsert = {
  accountId: AccountId;
  connectionAccountId: BankConnectionAccountId;
  entry: BankEntry;
};

/**
 * The data of a transaction of the bank put aside: an unreadable one has no
 * `amountMinor` but the amount as the bank sent it (`amountText`).
 */
export type HeldEntry = Omit<BankEntry, "amountMinor"> & {
  amountMinor: bigint | null;
  amountText?: string;
};

/** A transaction of the bank to put aside for a decision, as a new row or one superseded before. */
export type SyncHeld = Omit<SyncInsert, "entry"> & {
  entry: HeldEntry;
  reason: HeldReason;
  existingTransactionId: TransactionId | null;
  /** The row of the same version superseded before, opened again; null for a new row. */
  reopenId: BankHeldRecordId | null;
};

/** The balance of an account of the bank fetched, to keep in place of the one before. */
export type SyncBalance = PickedBalance & { connectionAccountId: BankConnectionAccountId };

/** What one download decided, for `writeSyncResult`. */
export type SyncPlan = {
  runId: BankSyncRunId;
  connectionId: BankConnectionId;
  trigger: SyncTrigger;
  now: Date;
  accounts: readonly FetchedAccount[];
  inserts: readonly SyncInsert[];
  counterpartyFills: readonly { transactionId: TransactionId; counterpartyName: string }[];
  held: readonly SyncHeld[];
  superseded: readonly BankHeldRecordId[];
  /** Rows of held versions the bank gave again. */
  seen: readonly BankHeldRecordId[];
  /** The balances read, each of an account in `accounts`; none for the scheduler. */
  balances: readonly SyncBalance[];
  counts: SyncCounts;
};

export type WriteSyncResult =
  | {
      ok: true;
      insertedTransactionIds: TransactionId[];
      counterpartiesFilled: number;
      /** Whether a history entry was appended. */
      recorded: boolean;
    }
  | {
      ok: false;
      /**
       * `lock_lost`: another run took the lock over; `assignment_changed`: an
       * account of the bank was assigned anew while the run fetched it.
       */
      reason: "lock_lost" | "assignment_changed";
    };

/** Rows in one insert of held transactions. */
const INSERT_BATCH_SIZE = 1000;

function batches<T>(rows: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < rows.length; start += size) {
    result.push(rows.slice(start, start + size));
  }
  return result;
}

/** One of `ids`, in one parameter however many there are. */
function heldIn(ids: readonly BankHeldRecordId[]) {
  return uuidIn(bankHeldRecords.id, ids);
}

/**
 * Writes the result of the download `plan.runId`; nothing when the run no
 * longer holds the lock of its connection or an account it fetched was
 * assigned anew meanwhile.
 */
export async function writeSyncResult(
  db: NodePgDatabase,
  plan: SyncPlan,
): Promise<WriteSyncResult> {
  return db.transaction(async (tx): Promise<WriteSyncResult> => {
    const fillIds = [...new Set(plan.counterpartyFills.map((fill) => fill.transactionId))].sort();
    if (fillIds.length > 0) {
      await tx
        .select({ id: transactions.id })
        .from(transactions)
        .where(uuidIn(transactions.id, fillIds))
        .orderBy(asc(transactions.id))
        .for("update");
    }
    const accountIds = [...new Set(plan.accounts.map((account) => account.accountId))].sort();
    if (accountIds.length > 0) {
      await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(inArray(accounts.id, accountIds))
        .orderBy(asc(accounts.id))
        .for("share");
    }
    const [connection] = await tx
      .select({ syncRunId: bankConnections.syncRunId })
      .from(bankConnections)
      .where(eq(bankConnections.id, plan.connectionId))
      .for("update");
    if (connection === undefined || connection.syncRunId !== plan.runId) {
      return { ok: false, reason: "lock_lost" };
    }
    const assignments = await tx
      .select({
        id: bankConnectionAccounts.id,
        mapping: bankConnectionAccounts.mapping,
        accountId: bankConnectionAccounts.accountId,
        fetchFrom: bankConnectionAccounts.fetchFrom,
      })
      .from(bankConnectionAccounts)
      .where(eq(bankConnectionAccounts.connectionId, plan.connectionId))
      .orderBy(asc(bankConnectionAccounts.id))
      .for("update");
    for (const fetched of plan.accounts) {
      const now = assignments.find((row) => row.id === fetched.connectionAccountId);
      if (
        now === undefined ||
        now.mapping !== "assigned" ||
        now.accountId !== fetched.accountId ||
        now.fetchFrom !== fetched.fetchFrom
      ) {
        return { ok: false, reason: "assignment_changed" };
      }
    }

    // The names of the other party, only where the transaction has none.
    let counterpartiesFilled = 0;
    const filledAccounts = new Set<AccountId>();
    if (plan.counterpartyFills.length > 0) {
      const filled = await tx.execute<{ account_id: AccountId }>(sql`
        update ${transactions}
        set counterparty_name = fill.name, updated_at = ${NEXT_VERSION}
        from unnest(
          ${sql.param(plan.counterpartyFills.map((fill) => fill.transactionId))}::uuid[],
          ${sql.param(plan.counterpartyFills.map((fill) => fill.counterpartyName))}::text[]
        ) as fill(id, name)
        where ${transactions.id} = fill.id and ${transactions.counterpartyName} is null
        returning ${transactions.accountId} as account_id`);
      counterpartiesFilled = filled.rows.length;
      for (const row of filled.rows) {
        filledAccounts.add(row.account_id);
      }
    }

    // New transactions, unclassified, with the person and scope of their
    // account, in the order they were booked.
    const inserts = [...plan.inserts]
      .map((insert, index) => ({ insert, index }))
      .sort(
        (a, b) =>
          (a.insert.entry.bookingDate < b.insert.entry.bookingDate
            ? -1
            : a.insert.entry.bookingDate > b.insert.entry.bookingDate
              ? 1
              : 0) || a.index - b.index,
      )
      .map(({ insert }) => insert);
    const insertedTransactionIds = await insertBankTransactions(
      tx,
      inserts.map(({ accountId, connectionAccountId, entry }) => ({
        accountId,
        connectionId: plan.connectionId,
        connectionAccountId,
        firstSyncRunId: plan.runId,
        entry,
      })),
    );

    // Older open versions first: at most one version of an entry is open.
    if (plan.superseded.length > 0) {
      await tx
        .update(bankHeldRecords)
        .set({ status: "superseded", lastSeenRunId: plan.runId })
        .where(sql`${heldIn(plan.superseded)} and ${bankHeldRecords.status} = 'open'`);
    }
    if (plan.seen.length > 0) {
      await tx
        .update(bankHeldRecords)
        .set({ lastSeenRunId: plan.runId })
        .where(heldIn(plan.seen));
    }
    const heldData = (held: SyncHeld) => ({
      reason: held.reason,
      existingTransactionId: held.existingTransactionId,
      bookingDate: held.entry.bookingDate,
      operationDate: held.entry.operationDate,
      amountMinor: held.entry.amountMinor,
      amountText: held.entry.amountText ?? null,
      description: held.entry.description,
      counterpartyName: held.entry.counterpartyName,
      metadata: held.entry.metadata,
      lastSeenRunId: plan.runId,
    });
    for (const held of plan.held.filter((row) => row.reopenId !== null)) {
      await tx
        .update(bankHeldRecords)
        .set({ ...heldData(held), status: "open", decidedAt: null })
        .where(eq(bankHeldRecords.id, held.reopenId as BankHeldRecordId));
    }
    const newRows = plan.held.filter((row) => row.reopenId === null);
    for (const batch of batches(newRows, INSERT_BATCH_SIZE)) {
      await tx.insert(bankHeldRecords).values(
        batch.map((held) => ({
          ...heldData(held),
          accountId: held.accountId,
          connectionAccountId: held.connectionAccountId,
          entryHash: held.entry.entryHash,
          versionHash: held.entry.versionHash,
          status: "open" as const,
          firstSeenRunId: plan.runId,
        })),
      );
    }

    for (const fetched of plan.accounts) {
      await tx
        .update(bankConnectionAccounts)
        .set({ fetchedThrough: fetched.fetchedThrough, updatedAt: sql`now()` })
        .where(eq(bankConnectionAccounts.id, fetched.connectionAccountId));
    }
    // The balance the bank gave now replaces the one before; no entry.
    for (const balance of plan.balances) {
      const values = {
        amountMinor: balance.amountMinor,
        currency: balance.currency,
        balanceType: balance.balanceType,
        referenceDate: balance.referenceDate,
        fetchedAt: plan.now,
      };
      await tx
        .insert(bankAccountBalances)
        .values({ connectionAccountId: balance.connectionAccountId, ...values })
        .onConflictDoUpdate({ target: bankAccountBalances.connectionAccountId, set: values });
    }

    const { counts } = plan;
    await tx
      .update(bankSyncRuns)
      .set({
        fetched: counts.fetched,
        inserted: insertedTransactionIds.length,
        alreadyPresent: counts.alreadyPresent,
        alreadyDecided: counts.alreadyDecided,
        held: counts.held,
        counterpartiesFilled,
        superseded: counts.superseded,
        skippedPending: counts.skipped.pending,
        skippedNoReference: counts.skipped.no_reference,
        skippedNoDate: counts.skipped.no_date,
        skippedZeroAmount: counts.skipped.zero_amount,
        skippedCurrency: counts.skipped.currency,
        skippedBeforeStart: counts.skipped.before_start,
        unreadable: counts.unreadable,
      })
      .where(eq(bankSyncRuns.id, plan.runId));
    await tx
      .update(bankConnections)
      .set({ lastSuccessfulSyncAt: plan.now, lastErrorCode: null, updatedAt: sql`now()` })
      .where(eq(bankConnections.id, plan.connectionId));

    const changedAccounts = new Set<AccountId>([
      ...filledAccounts,
      ...plan.inserts.map((insert) => insert.accountId),
      ...plan.held.map((held) => held.accountId),
    ]);
    const recorded = insertedTransactionIds.length + counterpartiesFilled + plan.held.length > 0;
    if (recorded) {
      await appendHistoryEntry(tx, {
        kind: "bank_sync_completed",
        source: "bank",
        transactionId: null,
        details: {
          connectionId: plan.connectionId,
          runId: plan.runId,
          trigger: plan.trigger,
          inserted: insertedTransactionIds.length,
          counterpartiesFilled,
          held: plan.held.length,
          accountIds: [...changedAccounts].sort(),
        },
      });
    }
    return { ok: true, insertedTransactionIds, counterpartiesFilled, recorded };
  });
}
