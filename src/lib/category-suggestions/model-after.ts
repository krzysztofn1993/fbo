// The one place that sends transactions to the local model right after a
// write of the app (a transaction added by hand, a download with "Pobierz
// teraz", a decision "Dodaj" about an operation of a bank, a change of the
// category tree), called by their Server Actions after the run of the rules
// and the history.
//
// With the model setting on, it picks and marks the transactions to ask about
// (`selectModelSuggestionsNow`, awaited, so the page the action answers with
// already sees them pending) and queues the job that asks about them for
// after the response (`after()` of `next/server`): through the model queue of
// this process and the GPU gate on the pool of the app, as the chat, waiting
// at most `MODEL_NOW_GATE_WAIT_MS` for the lock held by another process, and
// under a deadline of `MODEL_NOW_DEADLINE_MS` counted from the start of the
// job. A model turned off or set up wrong sends nothing and changes nothing
// for the write; the transactions wait for the next model pass of the bank
// scheduler, as do those beyond the limit.
//
// It never throws, so it can never break the write or its response, and logs
// variable names and codes only.

import "server-only";

import { after } from "next/server";

import {
  MODEL_NOW_DEADLINE_MS,
  MODEL_NOW_GATE_WAIT_MS,
  runModelSuggestionsNow,
  selectModelSuggestionsNow,
} from "@/lib/category-suggestions/model-now";
import type { AppDb } from "@/lib/db/client";
import { loggableErrorCode } from "@/lib/error-code";
import type { TransactionId } from "@/lib/ids";
import { createModelClient } from "@/lib/model/client";
import { readModelConfig } from "@/lib/model/config";
import { createGpuGate } from "@/lib/model/gpu-lock";
import { modelQueue } from "@/lib/model/queue";

/** How many transactions a write sent to the model now, and whether more were waiting. */
export type ModelSuggestionsStarted = { queued: number; more: boolean };

const NOTHING: ModelSuggestionsStarted = { queued: 0, more: false };

/**
 * Sends at most `limit` transactions of `scope` that wait for the model to it
 * after the response (`"all"`: of every transaction, the limit lowered by
 * those pending already), and tells how many it sent; nothing with the model
 * off or set up wrong. Never throws.
 */
export async function startModelSuggestions(
  db: AppDb,
  scope: "all" | readonly TransactionId[],
  limit: number,
): Promise<ModelSuggestionsStarted> {
  try {
    const config = readModelConfig();
    if (!config.ok) {
      if (!config.disabled) {
        // The variables only, never a value.
        console.error(
          `Model suggestions after a write skipped: check ${config.variables.join(", ")}`,
        );
      }
      return NOTHING;
    }
    const selection = await selectModelSuggestionsNow(db, scope, limit, Date.now(), (ids) => {
      after(() =>
        runModelSuggestionsNow(db, ids, {
          config,
          client: createModelClient(config),
          queue: modelQueue,
          gate: createGpuGate(db.$client, { maxWaitMs: MODEL_NOW_GATE_WAIT_MS }),
          // Created when the job starts, so the deadline counts from then.
          signal: AbortSignal.timeout(MODEL_NOW_DEADLINE_MS),
        }),
      );
    });
    return { queued: selection.ids.length, more: selection.more };
  } catch (error) {
    console.error(`Starting model suggestions after a write failed: code=${loggableErrorCode(error)}`);
    return NOTHING;
  }
}
