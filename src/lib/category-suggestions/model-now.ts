// The questions to the model the app asks right after a write (a transaction
// added by hand, a download with "Pobierz teraz", a decision "Dodaj" about an
// operation of a bank, a change of the category tree), in two steps:
//
// - `selectModelSuggestionsNow`, awaited by the write before it answers:
//   picks the newest transactions of its scope that still wait for the model
//   (the conditions of the scheduler's pass), at most `limit`, without those
//   pending already, marks them pending (`model-in-flight.ts`) and hands them
//   to `schedule`, which queues the job to run after the response.
// - `runModelSuggestionsNow`, the job: the model pass for just those
//   transactions, without a pause, which reads them again (one approved or
//   given a suggestion meanwhile is left out). Every transaction it was given
//   leaves `pending` when it ends: an answered one at once, the unanswered
//   ones of a pass that stopped with a code become failed, and the rest
//   (those the read no longer returned) are cleared.
//
// Neither ever throws, so neither can break the write or its response. They
// log counts and codes only, never a description or an amount.
//
// Loaded by the database tests, so it imports only packages and relative
// `.ts` paths; `after()` and the database of the app stay in the server-only
// wrapper that calls it.

import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { loggableErrorCode } from "../error-code.ts";
import type { TransactionId } from "../ids.ts";
import {
  failModelSuggestions,
  markModelPending,
  modelSuggestionState,
  pendingModelSuggestions,
  settleModelSuggestion,
} from "./model-in-flight.ts";
import { type ModelPassOptions, type ModelPassResult, runModelSuggestionPass } from "./model-pass.ts";
import { readModelCategories, readModelPassCandidates } from "./model-queries.ts";

/** The most transactions one write sends to the model. */
export const MODEL_NOW_LIMIT = 3;

/** How long a job of the app waits for the GPU lock held by another process. */
export const MODEL_NOW_GATE_WAIT_MS = 60_000;

/** The deadline of one job of the app, from its start. */
export const MODEL_NOW_DEADLINE_MS = 600_000;

/** The transactions a write sent to the model, and whether more were waiting. */
export type ModelNowSelection = { ids: TransactionId[]; more: boolean };

const NOTHING: ModelNowSelection = { ids: [], more: false };

/**
 * Picks at most `limit` transactions of `scope` that wait for the model (the
 * newest first, without those pending), marks them pending at `now` and
 * gives them to `schedule`. For `"all"` (a change of the category tree) the
 * limit is lowered by the transactions pending already, so a series of
 * changes never has more than `limit` in flight. `more` tells whether a
 * further transaction was waiting. A failed read, or a `schedule` that
 * throws (its marks are cleared), gives nothing; never throws.
 */
export async function selectModelSuggestionsNow(
  db: NodePgDatabase,
  scope: "all" | readonly TransactionId[],
  limit: number,
  now: number,
  schedule: (ids: TransactionId[]) => void,
): Promise<ModelNowSelection> {
  const pending = pendingModelSuggestions();
  const allowed = scope === "all" ? Math.max(0, limit - pending.length) : limit;
  if (allowed <= 0 || (scope !== "all" && scope.length === 0)) {
    return NOTHING;
  }

  let candidates;
  try {
    const categories = await readModelCategories(db);
    candidates = await readModelPassCandidates(db, allowed + 1, categories, {
      ids: scope === "all" ? undefined : scope,
      exclude: pending,
    });
  } catch (error) {
    console.error(`Selecting transactions for the model failed: code=${loggableErrorCode(error)}`);
    return NOTHING;
  }

  const more = candidates.length > allowed;
  // Another write may have marked one of them since the read: only those
  // marked here go to the job.
  const ids = markModelPending(
    candidates.slice(0, allowed).map((candidate) => candidate.id),
    now,
  );
  if (ids.length === 0) {
    return { ids, more };
  }
  try {
    schedule(ids);
  } catch (error) {
    for (const id of ids) {
      settleModelSuggestion(id);
    }
    console.error(`Queuing the model job failed: code=${loggableErrorCode(error)}`);
    return NOTHING;
  }
  return { ids, more };
}

/**
 * Asks the model about `ids` (marked pending by `selectModelSuggestionsNow`)
 * and settles every mark: answered ones at once, unanswered ones of a pass
 * that stopped with a code as failed, the rest cleared. Never throws.
 */
export async function runModelSuggestionsNow(
  db: NodePgDatabase,
  ids: readonly TransactionId[],
  options: Omit<ModelPassOptions, "transactionIds" | "onSettled" | "limit" | "pauseMs">,
): Promise<ModelPassResult> {
  const settled = new Set<TransactionId>();
  const unsettled = () => ids.filter((id) => !settled.has(id));
  let result: ModelPassResult = {
    candidates: 0,
    asked: 0,
    suggested: 0,
    noSuggestion: 0,
    invalidAnswer: 0,
    skippedChanged: 0,
    stopped: null,
  };
  let failed = 0;
  try {
    result = await runModelSuggestionPass(db, {
      ...options,
      transactionIds: ids,
      limit: ids.length,
      pauseMs: 0,
      onSettled: (id) => {
        settled.add(id);
        settleModelSuggestion(id);
      },
    });
  } catch (error) {
    // The pass never throws; this only keeps the promise of this function.
    result = { ...result, stopped: `failed:${loggableErrorCode(error)}` };
  } finally {
    const now = Date.now();
    const left = unsettled();
    if (result.stopped !== null) {
      failModelSuggestions(left, now);
      failed = left.length;
    } else {
      // The transactions the read no longer returned (approved, say), only
      // while still pending: a failure stays.
      for (const id of left) {
        if (modelSuggestionState(id, now) === "pending") {
          settleModelSuggestion(id);
        }
      }
    }
  }
  console.log(
    `Model suggestions after a write: given=${ids.length} candidates=${result.candidates} ` +
      `asked=${result.asked} suggested=${result.suggested} noSuggestion=${result.noSuggestion} ` +
      `invalidAnswer=${result.invalidAnswer} skippedChanged=${result.skippedChanged} ` +
      `failed=${failed} stopped=${result.stopped ?? "none"}`,
  );
  return result;
}
