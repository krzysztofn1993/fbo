// One run of the automatic downloads (FR-008): every connection that is
// `active` downloads in turn, as the scheduler (`scripts/bank-scheduler.ts`)
// does at each hour of `SYNC_SLOTS`. Each download is `syncConnection` with
// the trigger `scheduled` and without the headers about the user present,
// because no user is there; its entry of the history has the source `bank`.
// A refusal of the bank for now (429) is the outcome of its connection only:
// the next connections still download, and nothing is tried again before the
// next hour. Each download starts at its own time from `clock`, never the
// time the run started: the lock of a download that waited for the ones
// before it must not look older than it is. Nothing here writes by itself.
//
// An hour of the scheduler (`runScheduledHour`) is that run and then one run
// of the suggestions of categories for every transaction
// (`suggestForTransactions` with the trigger `scheduled`), so the new
// transactions of every connection get their suggestions from the rules and
// the history; a failure of the suggestions is its own result and changes
// nothing of the downloads.
//
// Loaded by plain `node` (the scheduler) and by the database tests, so it
// imports only packages and relative `.ts` paths.

import { asc, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  type SuggestionRunResult,
  suggestForTransactions,
} from "../category-suggestions/new-transactions.ts";
import { bankConnections } from "../db/schema.ts";
import type { BankConnectionId } from "../ids.ts";
import type { BankProvider } from "./provider.ts";
import { emptySyncCounts, syncConnection, type SyncResult } from "./sync.ts";

/** The code of a download that ended in an error of the app or the database. */
export const UNEXPECTED_ERROR_CODE = "unexpected_error";

/** How the download of one connection in a run ended. */
export type ScheduledSyncItem = {
  connectionId: BankConnectionId;
  result: SyncResult;
  /**
   * The error of the app or the database that ended this download, thrown by
   * `syncConnection`; the result then is `failed` with `unexpected_error`.
   * The next connections still download.
   */
  error?: unknown;
};

/** The connections the automatic downloads fetch: the active ones, the oldest first. */
async function activeConnections(db: NodePgDatabase): Promise<BankConnectionId[]> {
  const rows = await db
    .select({ id: bankConnections.id })
    .from(bankConnections)
    .where(eq(bankConnections.status, "active"))
    .orderBy(asc(bankConnections.id));
  return rows.map((row) => row.id);
}

/**
 * Downloads every active connection in turn, each at the time `clock` gives
 * when it starts, without the headers about the user present, and gives the
 * result of each in that order.
 */
export async function runScheduledSync(
  db: NodePgDatabase,
  provider: BankProvider,
  clock: () => Date = () => new Date(),
): Promise<ScheduledSyncItem[]> {
  const items: ScheduledSyncItem[] = [];
  for (const connectionId of await activeConnections(db)) {
    try {
      const result = await syncConnection(db, provider, connectionId, {
        trigger: "scheduled",
        psuHeaders: null,
        now: clock(),
      });
      items.push({ connectionId, result });
    } catch (error) {
      items.push({
        connectionId,
        result: {
          outcome: "failed",
          counts: emptySyncCounts(),
          insertedTransactionIds: [],
          errorCode: UNEXPECTED_ERROR_CODE,
          psuHeadersSent: false,
          balanceWarnings: [],
        },
        error,
      });
    }
  }
  return items;
}

/** An hour of the scheduler: the download of each active connection, then the suggestions. */
export type ScheduledHour = {
  items: ScheduledSyncItem[];
  /** The run of the suggestions after the downloads; `{ failed: true }` leaves the downloads as they are. */
  suggestions: SuggestionRunResult;
};

/**
 * Downloads every active connection in turn (`runScheduledSync`), then runs
 * the suggestions of categories for every transaction once.
 */
export async function runScheduledHour(
  db: NodePgDatabase,
  provider: BankProvider,
  clock: () => Date = () => new Date(),
): Promise<ScheduledHour> {
  const items = await runScheduledSync(db, provider, clock);
  const suggestions = await suggestForTransactions(db, "all", "scheduled");
  return { items, suggestions };
}
