// Reads of the connections to banks for their pages and for the assignment of
// their accounts: the list of connections, one connection with the accounts of
// its bank and their last balance from the bank, the transactions of its bank that wait for a decision, what each account of the app already holds from that bank (the
// rule of "Pobieraj od" and the suggestion of the form), and the suggested
// account of the app for each account of a bank.
//
// Nothing here gives the session of the intermediary or the ID of an account
// within it: those never leave the server, not even to a page.
//
// Reads only. Takes the database handle, or an open transaction, as a
// parameter and is loaded by the database tests and the write of the
// assignment, so it imports only packages and relative `.ts` paths.

import { and, asc, count, desc, eq, inArray, max, ne, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  accounts,
  bankAccountBalances,
  bankConnectionAccounts,
  bankConnections,
  bankHeldRecords,
  bankSyncRuns,
  legacyTransactionSources,
  transactionBankSources,
  transactions,
} from "../db/schema.ts";
import { dayInWarsaw } from "../dates/day.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type {
  AccountId,
  BankConnectionAccountId,
  BankConnectionId,
  TransactionId,
} from "../ids.ts";
import { transactionVersion } from "../transactions/approval-sql.ts";
import type { BankRef } from "./provider.ts";
import { nextSyncSlot } from "./schedule.ts";

type Handle = NodePgDatabase | DbTransaction;

type BankConnectionRow = typeof bankConnections.$inferSelect;
type BankConnectionAccountRow = typeof bankConnectionAccounts.$inferSelect;

/** A connection as the list of the page of banks shows it. */
export type BankConnectionListItem = Pick<
  BankConnectionRow,
  | "id"
  | "aspspName"
  | "aspspCountry"
  | "status"
  | "consentValidUntil"
  | "lastSuccessfulSyncAt"
  | "lastErrorCode"
> & {
  /** The accounts of the bank, the business ones among them. */
  accounts: number;
  /** Those assigned to an account of the app. */
  assignedAccounts: number;
  /** Those that wait for a choice. */
  unassignedAccounts: number;
  /** The next hour of the automatic downloads (`nextSyncSlot`); null for a connection that is not active. */
  nextSyncAt: Date | null;
  /** Transactions of its bank that wait for a decision. */
  heldRecords: number;
};

/**
 * The connections that are not deleted, by bank. `now` is the time the page
 * is shown at: an active connection downloads next at the first hour of the
 * automatic downloads after it.
 */
export async function listBankConnections(
  db: NodePgDatabase,
  now: Date,
): Promise<BankConnectionListItem[]> {
  const rows = await db
    .select({
      id: bankConnections.id,
      aspspName: bankConnections.aspspName,
      aspspCountry: bankConnections.aspspCountry,
      status: bankConnections.status,
      consentValidUntil: bankConnections.consentValidUntil,
      lastSuccessfulSyncAt: bankConnections.lastSuccessfulSyncAt,
      lastErrorCode: bankConnections.lastErrorCode,
      accounts: sql<number>`(count(${bankConnectionAccounts.id}))::int`,
      assignedAccounts: sql<number>`(count(${bankConnectionAccounts.id}) filter (where ${bankConnectionAccounts.mapping} = 'assigned'))::int`,
      unassignedAccounts: sql<number>`(count(${bankConnectionAccounts.id}) filter (where ${bankConnectionAccounts.mapping} = 'unassigned'))::int`,
      // Counted apart, so the join of the accounts does not multiply them.
      heldRecords: sql<number>`(select count(*) from ${bankHeldRecords}
        join ${bankConnectionAccounts} held_account on held_account.id = ${bankHeldRecords.connectionAccountId}
        where held_account.connection_id = ${bankConnections.id} and ${bankHeldRecords.status} = 'open')::int`,
    })
    .from(bankConnections)
    .leftJoin(bankConnectionAccounts, eq(bankConnectionAccounts.connectionId, bankConnections.id))
    .where(ne(bankConnections.status, "deleted"))
    .groupBy(bankConnections.id)
    .orderBy(asc(bankConnections.aspspName), asc(bankConnections.id));
  const nextSyncAt = nextSyncSlot(now);
  return rows.map((row) => ({
    ...row,
    nextSyncAt: row.status === "active" ? nextSyncAt : null,
  }));
}

/** A deleted connection as the section "Usunięte" of the page of banks shows it. */
export type DeletedBankConnectionItem = Pick<BankConnectionRow, "id" | "aspspName"> & {
  deletedAt: Date;
  /** Transactions of its bank that still wait for a decision. */
  heldRecords: number;
};

/** The deleted connections, the latest deleted first. */
export async function listDeletedBankConnections(
  db: NodePgDatabase,
): Promise<DeletedBankConnectionItem[]> {
  const rows = await db
    .select({
      id: bankConnections.id,
      aspspName: bankConnections.aspspName,
      deletedAt: bankConnections.deletedAt,
      heldRecords: sql<number>`(count(${bankHeldRecords.id}))::int`,
    })
    .from(bankConnections)
    .leftJoin(bankConnectionAccounts, eq(bankConnectionAccounts.connectionId, bankConnections.id))
    .leftJoin(
      bankHeldRecords,
      and(
        eq(bankHeldRecords.connectionAccountId, bankConnectionAccounts.id),
        eq(bankHeldRecords.status, "open"),
      ),
    )
    .where(eq(bankConnections.status, "deleted"))
    .groupBy(bankConnections.id)
    .orderBy(desc(bankConnections.deletedAt), desc(bankConnections.id));
  // A deleted connection always has the moment it was deleted.
  return rows.flatMap((row) =>
    row.deletedAt === null ? [] : [{ ...row, deletedAt: row.deletedAt }],
  );
}

/**
 * The balance of an account of a bank as the bank gave it at the last download
 * started by the user that read one: shown next to the account only, never in
 * reports or opening balances.
 */
export type BankAccountBalanceItem = {
  amountMinor: bigint;
  currency: string;
  /** As the bank names it, for example `CLBD`. */
  balanceType: string;
  /** `YYYY-MM-DD`: the day the bank gave, else the day in Poland it was read. */
  date: string;
};

/** An account of a bank as the page of its connection shows it. */
export type BankConnectionAccountItem = Pick<
  BankConnectionAccountRow,
  "id" | "name" | "maskedNumber" | "currency" | "usage" | "mapping" | "accountId" | "fetchFrom"
> & {
  /**
   * The last session of the connection does not have the account ("Brak w
   * banku"), so it is not downloaded; its ID at the intermediary itself never
   * leaves the server.
   */
  missingInBank: boolean;
  /** Its last balance from the bank; null before a download started by the user read one. */
  balance: BankAccountBalanceItem | null;
};

/** A connection with the accounts of its bank. */
export type BankConnectionDetails = Pick<
  BankConnectionRow,
  | "id"
  | "aspspName"
  | "aspspCountry"
  | "status"
  | "consentValidUntil"
  | "authorizedAt"
  | "deletedAt"
  | "lastSuccessfulSyncAt"
  | "lastErrorCode"
> & { accounts: BankConnectionAccountItem[] };

/**
 * The connection `id` with the accounts of its bank, the private ones first,
 * then by name; null when there is none. A deleted connection is given too,
 * for the transactions of its bank that still wait for a decision and its
 * last downloads.
 */
export async function getBankConnection(
  db: NodePgDatabase,
  id: BankConnectionId,
): Promise<BankConnectionDetails | null> {
  const [connection] = await db
    .select({
      id: bankConnections.id,
      aspspName: bankConnections.aspspName,
      aspspCountry: bankConnections.aspspCountry,
      status: bankConnections.status,
      consentValidUntil: bankConnections.consentValidUntil,
      authorizedAt: bankConnections.authorizedAt,
      deletedAt: bankConnections.deletedAt,
      lastSuccessfulSyncAt: bankConnections.lastSuccessfulSyncAt,
      lastErrorCode: bankConnections.lastErrorCode,
    })
    .from(bankConnections)
    .where(eq(bankConnections.id, id));
  if (connection === undefined) {
    return null;
  }
  const rows = await db
    .select({
      id: bankConnectionAccounts.id,
      name: bankConnectionAccounts.name,
      maskedNumber: bankConnectionAccounts.maskedNumber,
      currency: bankConnectionAccounts.currency,
      usage: bankConnectionAccounts.usage,
      mapping: bankConnectionAccounts.mapping,
      accountId: bankConnectionAccounts.accountId,
      fetchFrom: bankConnectionAccounts.fetchFrom,
      missingInBank: sql<boolean>`${bankConnectionAccounts.providerAccountUid} is null`,
      balanceAmountMinor: bankAccountBalances.amountMinor,
      balanceCurrency: bankAccountBalances.currency,
      balanceType: bankAccountBalances.balanceType,
      balanceReferenceDate: bankAccountBalances.referenceDate,
      balanceFetchedAt: bankAccountBalances.fetchedAt,
    })
    .from(bankConnectionAccounts)
    .leftJoin(
      bankAccountBalances,
      eq(bankAccountBalances.connectionAccountId, bankConnectionAccounts.id),
    )
    .where(eq(bankConnectionAccounts.connectionId, id))
    .orderBy(asc(bankConnectionAccounts.id));
  const business = (row: BankConnectionAccountItem) => (row.usage === "business" ? 1 : 0);
  const accountsOfBank = rows
    .map(
      ({
        balanceAmountMinor,
        balanceCurrency,
        balanceType,
        balanceReferenceDate,
        balanceFetchedAt,
        ...row
      }): BankConnectionAccountItem => ({
        ...row,
        balance:
          balanceAmountMinor === null ||
          balanceCurrency === null ||
          balanceType === null ||
          balanceFetchedAt === null
            ? null
            : {
                amountMinor: balanceAmountMinor,
                currency: balanceCurrency,
                balanceType,
                date: balanceReferenceDate ?? dayInWarsaw(balanceFetchedAt),
              },
      }),
    )
    .sort(
    (a, b) =>
      business(a) - business(b) || (a.name ?? "").localeCompare(b.name ?? "", "pl") || 0,
  );
  return { ...connection, accounts: accountsOfBank };
}

/**
 * What an account of the app already holds: its transactions moved over from
 * the old version, and among them those the old version downloaded from the
 * bank of a connection (`bank_api` with the name of that bank), with the
 * booking date of the last of each.
 */
export type AccountBankHistory = {
  migratedTransactions: number;
  lastMigratedDate: string | null;
  bankOperations: number;
  lastBankOperationDate: string | null;
};

const NO_HISTORY: AccountBankHistory = {
  migratedTransactions: 0,
  lastMigratedDate: null,
  bankOperations: 0,
  lastBankOperationDate: null,
};

/**
 * What each of `accountIds` holds from the old version and from `bank`
 * (`AccountBankHistory`); an account without any gets zeros.
 */
export async function accountBankHistory(
  db: Handle,
  accountIds: readonly AccountId[],
  bank: BankRef,
): Promise<Map<AccountId, AccountBankHistory>> {
  const result = new Map<AccountId, AccountBankHistory>(
    accountIds.map((id) => [id, { ...NO_HISTORY }]),
  );
  if (accountIds.length === 0) {
    return result;
  }
  const fromBank = sql`${legacyTransactionSources.sourceKind} = 'bank_api' and ${legacyTransactionSources.bankName} = ${bank.name}`;
  const rows = await db
    .select({
      accountId: transactions.accountId,
      migratedTransactions: sql<number>`(count(*))::int`,
      lastMigratedDate: max(transactions.bookingDate),
      bankOperations: sql<number>`(count(*) filter (where ${fromBank}))::int`,
      lastBankOperationDate: sql<
        string | null
      >`(max(${transactions.bookingDate}) filter (where ${fromBank}))::text`,
    })
    .from(transactions)
    .leftJoin(legacyTransactionSources, eq(legacyTransactionSources.transactionId, transactions.id))
    .where(
      and(
        inArray(transactions.accountId, [...accountIds]),
        eq(transactions.origin, "legacy_migration"),
      ),
    )
    .groupBy(transactions.accountId);
  for (const row of rows) {
    result.set(row.accountId, {
      migratedTransactions: row.migratedTransactions,
      lastMigratedDate: row.lastMigratedDate,
      bankOperations: row.bankOperations,
      lastBankOperationDate: row.lastBankOperationDate,
    });
  }
  return result;
}

/**
 * Whether an account of the app with this history needs "Pobieraj od": it
 * holds transactions moved over from the old version, but none the old
 * version downloaded from this bank, so a download of all the bank gives
 * would bring them again.
 */
export function startDateRequired(history: AccountBankHistory): boolean {
  return history.migratedTransactions > 0 && history.bankOperations === 0;
}

/**
 * The accounts of the app that transactions downloaded from the account of
 * `bank` with `identificationHash` were inserted into (their duplicate scope),
 * in any connection, deleted ones too.
 */
export async function fetchedIntoAccounts(
  db: Handle,
  bank: BankRef,
  identificationHash: string,
): Promise<AccountId[]> {
  const rows = await db
    .selectDistinct({ accountId: transactionBankSources.dedupeAccountId })
    .from(transactionBankSources)
    .innerJoin(
      bankConnectionAccounts,
      eq(bankConnectionAccounts.id, transactionBankSources.connectionAccountId),
    )
    .innerJoin(bankConnections, eq(bankConnections.id, bankConnectionAccounts.connectionId))
    .where(
      and(
        eq(bankConnectionAccounts.identificationHash, identificationHash),
        eq(bankConnections.aspspName, bank.name),
        eq(bankConnections.aspspCountry, bank.country),
      ),
    );
  return rows.map((row) => row.accountId);
}

/** Why an account of the app is suggested for an account of a bank. */
export type AccountSuggestion =
  | {
      /** The account the same account of the bank was assigned to before, also in a deleted connection. */
      reason: "previous";
      accountId: AccountId;
    }
  | {
      /** An account of the same currency with operations the old version downloaded from this bank. */
      reason: "migrated";
      accountId: AccountId;
      bankOperations: number;
      lastBankOperationDate: string | null;
    };

/**
 * The suggested account of the app for each account of the bank of the
 * connection `connectionId` that is not business: the account the same
 * account of the bank (by its `identification_hash`) was assigned to in
 * another connection of the bank, deleted ones too, the latest first; and
 * without one, the account of the same currency with the most operations the
 * old version downloaded from this bank. An account of a bank without either
 * has no suggestion.
 */
export async function suggestAccounts(
  db: NodePgDatabase,
  connectionId: BankConnectionId,
): Promise<Map<BankConnectionAccountId, AccountSuggestion>> {
  const suggestions = new Map<BankConnectionAccountId, AccountSuggestion>();
  const [connection] = await db
    .select({ name: bankConnections.aspspName, country: bankConnections.aspspCountry })
    .from(bankConnections)
    .where(eq(bankConnections.id, connectionId));
  if (connection === undefined) {
    return suggestions;
  }
  const own = await db
    .select({
      id: bankConnectionAccounts.id,
      identificationHash: bankConnectionAccounts.identificationHash,
      currency: bankConnectionAccounts.currency,
    })
    .from(bankConnectionAccounts)
    .where(
      and(
        eq(bankConnectionAccounts.connectionId, connectionId),
        ne(bankConnectionAccounts.usage, "business"),
      ),
    );
  if (own.length === 0) {
    return suggestions;
  }

  // Assigned in another connection of the same bank, the latest change first.
  const previous = await db
    .select({
      identificationHash: bankConnectionAccounts.identificationHash,
      accountId: bankConnectionAccounts.accountId,
    })
    .from(bankConnectionAccounts)
    .innerJoin(bankConnections, eq(bankConnections.id, bankConnectionAccounts.connectionId))
    .innerJoin(accounts, eq(accounts.id, bankConnectionAccounts.accountId))
    .where(
      and(
        ne(bankConnectionAccounts.connectionId, connectionId),
        eq(bankConnectionAccounts.mapping, "assigned"),
        eq(bankConnections.aspspName, connection.name),
        eq(bankConnections.aspspCountry, connection.country),
        inArray(
          bankConnectionAccounts.identificationHash,
          own.map((account) => account.identificationHash),
        ),
      ),
    )
    .orderBy(sql`${bankConnectionAccounts.updatedAt} desc`, sql`${bankConnectionAccounts.id} desc`);
  for (const account of own) {
    const match = previous.find((row) => row.identificationHash === account.identificationHash);
    if (match?.accountId !== null && match?.accountId !== undefined) {
      suggestions.set(account.id, { reason: "previous", accountId: match.accountId });
    }
  }

  // Operations of this bank moved over from the old version, by account.
  const migrated = await db
    .select({
      accountId: transactions.accountId,
      currency: accounts.currency,
      operations: count(),
      lastDate: max(transactions.bookingDate),
    })
    .from(legacyTransactionSources)
    .innerJoin(transactions, eq(transactions.id, legacyTransactionSources.transactionId))
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(
      and(
        eq(legacyTransactionSources.sourceKind, "bank_api"),
        eq(legacyTransactionSources.bankName, connection.name),
      ),
    )
    .groupBy(transactions.accountId, accounts.currency)
    .orderBy(sql`count(*) desc`, asc(transactions.accountId));
  for (const account of own) {
    if (suggestions.has(account.id)) {
      continue;
    }
    const match = migrated.find((row) => row.currency === account.currency);
    if (match !== undefined) {
      suggestions.set(account.id, {
        reason: "migrated",
        accountId: match.accountId,
        bankOperations: match.operations,
        lastBankOperationDate: match.lastDate,
      });
    }
  }
  return suggestions;
}

/** The day after `isoDate` (`YYYY-MM-DD`), counted on the calendar. */
export function dayAfter(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

/** An account of the app that an account of a bank can be assigned to, with what it holds. */
export type MappingTarget = AccountBankHistory & {
  id: AccountId;
  name: string;
  currency: string;
  /** Whether choosing it needs "Pobieraj od" (`startDateRequired`). */
  startDateRequired: boolean;
  /** The day after its last transaction from the old version, which the form proposes then. */
  suggestedFetchFrom: string | null;
};

/**
 * Every account of the app with what it holds from the old version and from
 * the bank of the connection, for the choices of the page of the connection:
 * the form shows those of the currency of each account of the bank.
 */
export async function mappingTargets(
  db: NodePgDatabase,
  bank: BankRef,
): Promise<MappingTarget[]> {
  const rows = await db
    .select({ id: accounts.id, name: accounts.name, currency: accounts.currency })
    .from(accounts);
  const history = await accountBankHistory(
    db,
    rows.map((row) => row.id),
    bank,
  );
  const polish = new Intl.Collator("pl");
  return rows
    .map((row) => {
      const held = history.get(row.id) ?? NO_HISTORY;
      const required = startDateRequired(held);
      return {
        ...row,
        ...held,
        startDateRequired: required,
        suggestedFetchFrom:
          required && held.lastMigratedDate !== null ? dayAfter(held.lastMigratedDate) : null,
      };
    })
    .sort((a, b) => polish.compare(a.name, b.name) || a.id.localeCompare(b.id));
}

type BankSyncRunRow = typeof bankSyncRuns.$inferSelect;

/** A download as the list of the last downloads of a connection shows it. */
export type BankSyncRunItem = Pick<
  BankSyncRunRow,
  | "id"
  | "trigger"
  | "outcome"
  | "startedAt"
  | "finishedAt"
  | "fetched"
  | "inserted"
  | "alreadyPresent"
  | "alreadyDecided"
  | "held"
  | "unreadable"
  | "counterpartiesFilled"
  | "errorCode"
> & {
  /** The transactions of the bank skipped for any reason. */
  skipped: number;
};

/** How many of the last downloads the page of a connection lists. */
export const SYNC_RUNS_SHOWN = 10;

/** The last `SYNC_RUNS_SHOWN` downloads of the connection `connectionId`, the latest first. */
export async function listSyncRuns(
  db: NodePgDatabase,
  connectionId: BankConnectionId,
): Promise<BankSyncRunItem[]> {
  return db
    .select({
      id: bankSyncRuns.id,
      trigger: bankSyncRuns.trigger,
      outcome: bankSyncRuns.outcome,
      startedAt: bankSyncRuns.startedAt,
      finishedAt: bankSyncRuns.finishedAt,
      fetched: bankSyncRuns.fetched,
      inserted: bankSyncRuns.inserted,
      alreadyPresent: bankSyncRuns.alreadyPresent,
      alreadyDecided: bankSyncRuns.alreadyDecided,
      held: bankSyncRuns.held,
      unreadable: bankSyncRuns.unreadable,
      counterpartiesFilled: bankSyncRuns.counterpartiesFilled,
      errorCode: bankSyncRuns.errorCode,
      skipped: sql<number>`(${bankSyncRuns.skippedPending} + ${bankSyncRuns.skippedNoReference}
        + ${bankSyncRuns.skippedNoDate} + ${bankSyncRuns.skippedZeroAmount}
        + ${bankSyncRuns.skippedCurrency} + ${bankSyncRuns.skippedBeforeStart})::int`,
    })
    .from(bankSyncRuns)
    .where(eq(bankSyncRuns.connectionId, connectionId))
    .orderBy(desc(bankSyncRuns.startedAt), desc(bankSyncRuns.id))
    .limit(SYNC_RUNS_SHOWN);
}

/**
 * The headers about the user present that the bank of the connection `id`
 * requires, for a download started by the user; null when there is no such
 * connection, or it is deleted.
 */
export async function connectionRequiredPsuHeaders(
  db: NodePgDatabase,
  id: BankConnectionId,
): Promise<string[] | null> {
  const [row] = await db
    .select({ requiredPsuHeaders: bankConnections.requiredPsuHeaders })
    .from(bankConnections)
    .where(and(eq(bankConnections.id, id), ne(bankConnections.status, "deleted")));
  return row === undefined ? null : row.requiredPsuHeaders;
}

/**
 * The bank of the connection `id`, for a new sign-in that renews it; null
 * when there is no such connection, or it is deleted.
 */
export async function connectionBank(
  db: NodePgDatabase,
  id: BankConnectionId,
): Promise<BankRef | null> {
  const [row] = await db
    .select({ name: bankConnections.aspspName, country: bankConnections.aspspCountry })
    .from(bankConnections)
    .where(and(eq(bankConnections.id, id), ne(bankConnections.status, "deleted")));
  return row ?? null;
}

/** The name of the account of the app `id`, or null when there is none. */
export async function accountName(db: NodePgDatabase, id: AccountId): Promise<string | null> {
  const [row] = await db.select({ name: accounts.name }).from(accounts).where(eq(accounts.id, id));
  return row?.name ?? null;
}

type BankHeldRecordRow = typeof bankHeldRecords.$inferSelect;
type TransactionRow = typeof transactions.$inferSelect;

/** A transaction of a bank that waits for a decision, as the page of its connection shows it. */
export type HeldRecordItem = Pick<BankHeldRecordRow, "id" | "reason"> & {
  /** The account of the app it is on. */
  account: { id: AccountId; name: string; currency: string };
  /** What the bank gives. */
  bank: Pick<
    BankHeldRecordRow,
    "bookingDate" | "operationDate" | "amountMinor" | "amountText" | "description" | "counterpartyName"
  >;
  /**
   * The transaction it is compared with, as it is now: the known one the bank
   * changed, or the one added by hand it looks like; null for an uncertain
   * one, and when that transaction is gone.
   */
  existing:
    | (Pick<
        TransactionRow,
        "bookingDate" | "amountMinor" | "description" | "counterpartyName" | "origin"
      > & {
        id: TransactionId;
        /** The version the decision `replace` sends back. */
        version: string;
      })
    | null;
};

/**
 * The transactions of the bank of the connection `connectionId` that wait for
 * a decision, by booking date, then the older row first.
 */
export async function listHeldRecords(
  db: NodePgDatabase,
  connectionId: BankConnectionId,
): Promise<HeldRecordItem[]> {
  const rows = await db
    .select({
      id: bankHeldRecords.id,
      reason: bankHeldRecords.reason,
      accountId: accounts.id,
      accountName: accounts.name,
      currency: accounts.currency,
      bookingDate: bankHeldRecords.bookingDate,
      operationDate: bankHeldRecords.operationDate,
      amountMinor: bankHeldRecords.amountMinor,
      amountText: bankHeldRecords.amountText,
      description: bankHeldRecords.description,
      counterpartyName: bankHeldRecords.counterpartyName,
      existingId: transactions.id,
      existingBookingDate: transactions.bookingDate,
      existingAmountMinor: transactions.amountMinor,
      existingDescription: transactions.description,
      existingCounterpartyName: transactions.counterpartyName,
      existingOrigin: transactions.origin,
      existingVersion: sql<string | null>`${transactionVersion}`,
    })
    .from(bankHeldRecords)
    .innerJoin(
      bankConnectionAccounts,
      eq(bankConnectionAccounts.id, bankHeldRecords.connectionAccountId),
    )
    .innerJoin(accounts, eq(accounts.id, bankHeldRecords.accountId))
    .leftJoin(transactions, eq(transactions.id, bankHeldRecords.existingTransactionId))
    .where(
      and(
        eq(bankConnectionAccounts.connectionId, connectionId),
        eq(bankHeldRecords.status, "open"),
      ),
    )
    .orderBy(asc(bankHeldRecords.bookingDate), asc(bankHeldRecords.id));
  return rows.map((row): HeldRecordItem => ({
    id: row.id,
    reason: row.reason,
    account: { id: row.accountId, name: row.accountName, currency: row.currency },
    bank: {
      bookingDate: row.bookingDate,
      operationDate: row.operationDate,
      amountMinor: row.amountMinor,
      amountText: row.amountText,
      description: row.description,
      counterpartyName: row.counterpartyName,
    },
    existing:
      row.existingId === null ||
      row.existingBookingDate === null ||
      row.existingAmountMinor === null ||
      row.existingOrigin === null ||
      row.existingVersion === null
        ? null
        : {
            id: row.existingId,
            bookingDate: row.existingBookingDate,
            amountMinor: row.existingAmountMinor,
            description: row.existingDescription,
            counterpartyName: row.existingCounterpartyName,
            origin: row.existingOrigin,
            version: row.existingVersion,
          },
  }));
}
