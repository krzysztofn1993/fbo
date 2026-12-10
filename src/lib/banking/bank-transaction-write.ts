// Inserts transactions of a bank with the rows of their source: the one way a
// transaction with the origin `bank` comes into the data, shared by the write
// of a download (`writeSyncResult` in `sync-write.ts`) and the decision about a
// transaction that waited for one (`resolveHeldRecord` in
// `held-record-write.ts`). A transaction of a bank is inserted unclassified,
// with the name of the other party the bank gave and the person and scope of
// its account, unless it takes the place of a transaction added by hand, whose
// comment, person and scope it then carries. Its source names the connection,
// the account of the bank, the first download that brought it and the hash of
// its entry, known from then on within the account it was inserted into.
//
// Runs inside the database transaction of its caller, which appends the
// history entry of the decision. Takes the transaction handle as a parameter
// and is loaded by the database tests and by plain `node` (the scheduler), so
// it imports only packages and relative `.ts` paths.

import { reportingScope, transactionBankSources, transactions } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type {
  AccountId,
  BankConnectionAccountId,
  BankConnectionId,
  BankSyncRunId,
  PersonId,
  TransactionId,
} from "../ids.ts";
import type { BankEntry } from "./entries.ts";

/** What a transaction of a bank that replaces one added by hand takes from it. */
export type CarriedSettings = {
  comment: string | null;
  personOverrideId: PersonId | null;
  reportingScopeOverride: (typeof reportingScope.enumValues)[number] | null;
};

/** A transaction of a bank to insert into an account of the app, with its source. */
export type BankTransactionInsert = {
  accountId: AccountId;
  connectionId: BankConnectionId;
  connectionAccountId: BankConnectionAccountId;
  /** The first download that brought it. */
  firstSyncRunId: BankSyncRunId;
  entry: Pick<
    BankEntry,
    | "entryHash"
    | "bookingDate"
    | "operationDate"
    | "amountMinor"
    | "description"
    | "counterpartyName"
    | "metadata"
  >;
  /** None for a new transaction of the bank. */
  carried?: CarriedSettings;
};

/** Rows in one insert of transactions: eight parameters each, well under the limit of one query. */
const INSERT_BATCH_SIZE = 1000;

/**
 * Inserts `rows` in their order, in batches, each transaction with its
 * source, and gives their IDs in the same order.
 */
export async function insertBankTransactions(
  tx: DbTransaction,
  rows: readonly BankTransactionInsert[],
): Promise<TransactionId[]> {
  const inserted: TransactionId[] = [];
  for (let start = 0; start < rows.length; start += INSERT_BATCH_SIZE) {
    const batch = rows.slice(start, start + INSERT_BATCH_SIZE);
    const ids = await tx
      .insert(transactions)
      .values(
        batch.map(({ accountId, entry, carried }) => ({
          accountId,
          bookingDate: entry.bookingDate,
          operationDate: entry.operationDate,
          amountMinor: entry.amountMinor,
          description: entry.description,
          counterpartyName: entry.counterpartyName,
          origin: "bank" as const,
          ...(carried === undefined ? {} : carried),
        })),
      )
      .returning({ id: transactions.id });
    if (ids.length !== batch.length) {
      throw new Error("The database returned another number of transactions than inserted.");
    }
    await tx.insert(transactionBankSources).values(
      batch.map((row, index) => ({
        transactionId: ids[index].id,
        dedupeAccountId: row.accountId,
        connectionId: row.connectionId,
        connectionAccountId: row.connectionAccountId,
        firstSyncRunId: row.firstSyncRunId,
        entryHash: row.entry.entryHash,
        metadata: row.entry.metadata,
      })),
    );
    inserted.push(...ids.map((row) => row.id));
  }
  return inserted;
}
