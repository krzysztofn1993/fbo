// The suggestions of categories for transactions a write just added or
// changed: the one entry point after a download from a bank ("Pobierz teraz"
// and the hours of the scheduler) and after every write of the app that adds
// a transaction without parts or moves the version of one (added by hand
// without a category, its settings saved, moved to another account, a
// decision about an operation of a bank, a merge of accounts). A suggestion
// remembers the version of its transaction, so without a new run after such
// a write it would be out of date until the next hour of the scheduler. Also
// after a change of the category tree (a category added, edited, moved to
// another place, merged or deleted): a rule or an approved transaction whose
// target a category could not take may give a suggestion again, and a
// suggestion whose target no longer fits ends. The model is not asked here;
// its answers without a suggestion stop holding by themselves once the
// categories it would be offered change (`model-queries.ts`), and the next
// model pass of the scheduler, or the app right after its caller wrote
// (`model-after.ts`), asks again.
//
// It runs after the write, outside its database transaction, and never
// breaks its caller: the write is done whatever happens here. A failure is
// logged by its code only (never a description, an amount or the message of
// the database, which may carry them) and given as `{ failed: true }`; the
// next run (another write, the next hour, "Zastosuj reguły") catches up.
//
// Loaded by plain `node` (the scheduler) and by the database tests, so it
// imports only packages and relative `.ts` paths.

import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { loggableErrorCode } from "../error-code.ts";
import type { TransactionId } from "../ids.ts";
import {
  applyCategorySuggestions,
  type ApplySuggestionsSummary,
  type SuggestionTrigger,
} from "./apply-write.ts";

/** What added or changed the transactions, or changed the category tree. */
export type NewTransactionsTrigger = Exclude<
  SuggestionTrigger,
  "manual" | "rule_created" | "rule_deleted"
>;

/** What a run did, or that it failed, with the code it was logged with. */
export type SuggestionRunResult = ApplySuggestionsSummary | { failed: true; code: string };

/**
 * Runs the suggestions for every transaction (`"all"`) or for the
 * transactions `scope`, and gives what the run did; a failure is logged with
 * its code and given as `{ failed: true }`, never thrown.
 */
export async function suggestForTransactions(
  db: NodePgDatabase,
  scope: "all" | readonly TransactionId[],
  trigger: NewTransactionsTrigger,
): Promise<SuggestionRunResult> {
  try {
    return await applyCategorySuggestions(db, { scope, trigger });
  } catch (error) {
    const code = loggableErrorCode(error);
    console.error(`Suggesting categories failed: trigger=${trigger} code=${code}`);
    return { failed: true, code };
  }
}

/** Whether a run failed. */
export function suggestionsFailed(
  result: SuggestionRunResult,
): result is { failed: true; code: string } {
  return "failed" in result;
}
