// The model pass of the suggestions of categories: the last layer, run by the
// bank scheduler after the suggestions of the rules and the history, for the
// transactions nothing else caught. It only leads the pass and writes nothing
// itself; each answer is written by `recordModelSuggestion`.
//
// - Before the first question the model must be in the home network
//   (`assertLocalModel`).
// - The candidates are read once (`readModelPassCandidates`: without parts,
//   without a current suggestion, without an answer that holds, with an
//   amount some category could be offered for, the newest first), at most
//   `limit`.
// - Each transaction is one job of the model queue with the gate across
//   processes (one question, so the chat waits for one question at most),
//   with a pause of `pauseMs` between two questions.
// - An answer (a suggestion, none, or an invalid one) is recorded with the
//   key of the categories offered. A transaction is asked again once the
//   categories it would be offered change (a category added, say), unless it
//   still shows a suggestion or the user rejected one of the model, and that
//   pass records the new answer in place of the old one. A model that cannot be reached or times out, a gate busy
//   past its limit of waiting, or a failed request ends the pass without a
//   record, so the transactions wait for the next pass; a refused key, no
//   credits or a model outside the home network end it too, with their code.
// - An abort of `signal` (the scheduler stops) ends it at once.
// - The app runs the same pass right after a write for a few given
//   transactions (`transactionIds`, without a pause), and hears of each one
//   done with (`onSettled`), so it can clear its mark at once.
//
// It never throws: what it did and why it stopped come back as numbers and a
// code, which is all the scheduler logs.
//
// Imports only packages and relative `.ts` paths, so plain `node` (the
// scheduler) and the database tests load it.

import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { loggableErrorCode } from "../error-code.ts";
import type { TransactionId } from "../ids.ts";
import type { ModelClient } from "../model/client.ts";
import type { ModelConfig, ModelConfigResult } from "../model/config.ts";
import { classifyModelError } from "../model/errors.ts";
import { pause } from "../model/gpu-lock.ts";
import {
  assertLocalModel,
  type HostLookup,
  ModelLocationError,
} from "../model/private-network.ts";
import { type ModelGate, ModelGateTimeoutError, type ModelQueue } from "../model/queue.ts";
import { askModel, buildModelRequest } from "./model.ts";
import { recordModelSuggestion } from "./model-attempt-write.ts";
import { readModelCategories, readModelPassCandidates } from "./model-queries.ts";

/** The most questions of one pass. */
export const MODEL_PASS_LIMIT = 50;

/** The pause between two questions of a pass, so the GPU is not held without a break. */
export const MODEL_PASS_PAUSE_MS = 5_000;

export type ModelPassOptions = {
  /** The place of the model, checked before the first question. */
  config: Pick<ModelConfig, "baseUrl" | "model">;
  client: ModelClient;
  queue: ModelQueue;
  /** The gate across processes, shared with the chat; none in tests without one. */
  gate?: ModelGate;
  limit?: number;
  pauseMs?: number;
  signal?: AbortSignal;
  /** The lookup of the host of the model; the system's unless a test gives one. */
  lookup?: HostLookup;
  /** Waits `ms` or until `signal` aborts; a test may give its own. */
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Asks only about these transactions, among those waiting (the questions right after a write). */
  transactionIds?: readonly TransactionId[];
  /**
   * Called once a transaction is done with: its answer was handled by
   * `recordModelSuggestion` (whatever it wrote), it had nothing to ask, or,
   * among `transactionIds`, the read of the waiting ones left it out.
   */
  onSettled?: (id: TransactionId) => void;
};

/**
 * What a pass did: the questions asked and answered, the answers recorded by
 * outcome, the answers about transactions that changed meanwhile (not
 * recorded), and why it stopped early (a code), or null when it asked about
 * every candidate.
 */
export type ModelPassResult = {
  candidates: number;
  asked: number;
  suggested: number;
  noSuggestion: number;
  invalidAnswer: number;
  skippedChanged: number;
  stopped: string | null;
};

/** The code a failed question ends the pass with. */
function stopCode(error: unknown, signal: AbortSignal | undefined): string {
  if (signal?.aborted === true) {
    return "aborted";
  }
  if (error instanceof ModelGateTimeoutError) {
    return "model-busy";
  }
  if (error instanceof ModelLocationError) {
    return error.code;
  }
  return classifyModelError(error);
}

/** Asks the model about the transactions nothing else caught, one at a time. */
export async function runModelSuggestionPass(
  db: NodePgDatabase,
  options: ModelPassOptions,
): Promise<ModelPassResult> {
  const { client, queue, gate, signal } = options;
  const limit = options.limit ?? MODEL_PASS_LIMIT;
  const pauseMs = options.pauseMs ?? MODEL_PASS_PAUSE_MS;
  const wait = options.wait ?? pause;
  const result: ModelPassResult = {
    candidates: 0,
    asked: 0,
    suggested: 0,
    noSuggestion: 0,
    invalidAnswer: 0,
    skippedChanged: 0,
    stopped: null,
  };
  if (signal?.aborted === true) {
    return { ...result, stopped: "aborted" };
  }

  try {
    await assertLocalModel(options.config, options.lookup);
  } catch (error) {
    return { ...result, stopped: stopCode(error, signal) };
  }

  try {
    const categories = await readModelCategories(db);
    const candidates = await readModelPassCandidates(db, limit, categories, {
      ids: options.transactionIds,
    });
    result.candidates = candidates.length;
    if (options.transactionIds !== undefined && options.onSettled !== undefined) {
      // A given transaction the read left out (approved meanwhile, say)
      // waits for no question: done with at once.
      const read = new Set(candidates.map((candidate) => candidate.id));
      for (const id of options.transactionIds) {
        if (!read.has(id)) {
          options.onSettled(id);
        }
      }
    }
    let first = true;
    for (const candidate of candidates) {
      const built = buildModelRequest(candidate, categories);
      if (built === null) {
        // No category it could get: nothing to ask.
        options.onSettled?.(candidate.id);
        continue;
      }
      if (!first) {
        try {
          await wait(pauseMs, signal);
        } catch {
          return { ...result, stopped: "aborted" };
        }
      }
      first = false;

      let answer;
      try {
        answer = await queue.run(() => askModel(client, built, signal), { signal, gate });
      } catch (error) {
        return { ...result, stopped: stopCode(error, signal) };
      }
      result.asked += 1;

      const written = await recordModelSuggestion(db, {
        transactionId: candidate.id,
        version: candidate.version,
        outcome: answer.outcome,
        candidate: answer.candidate,
        offeredCategoriesKey: built.offeredKey,
      });
      options.onSettled?.(candidate.id);
      if (written === "skippedChanged") {
        result.skippedChanged += 1;
      } else if (answer.outcome === "suggested") {
        result.suggested += 1;
      } else if (answer.outcome === "no_suggestion") {
        result.noSuggestion += 1;
      } else {
        result.invalidAnswer += 1;
      }
    }
  } catch (error) {
    // A failure of the database: its code only, never its message.
    return { ...result, stopped: `failed:${loggableErrorCode(error)}` };
  }
  return result;
}

/**
 * The model pass of an hour of the bank scheduler, by the model setting:
 * nothing when the model is off (`off`) or set up wrong (`misconfigured`,
 * with the variables to fix), else a pass with the client of the setting.
 */
export type ScheduledModelPass =
  | { state: "off" }
  | { state: "misconfigured"; variables: string[] }
  | { state: "ran"; result: ModelPassResult };

/** Runs the model pass of an hour of the scheduler, when the model setting allows it. */
export async function runScheduledModelPass(
  db: NodePgDatabase,
  config: ModelConfigResult,
  options: Omit<ModelPassOptions, "config" | "client"> & {
    createClient: (config: ModelConfig) => ModelClient;
  },
): Promise<ScheduledModelPass> {
  if (!config.ok) {
    return config.disabled
      ? { state: "off" }
      : { state: "misconfigured", variables: config.variables };
  }
  const { createClient, ...rest } = options;
  return {
    state: "ran",
    result: await runModelSuggestionPass(db, { ...rest, config, client: createClient(config) }),
  };
}
