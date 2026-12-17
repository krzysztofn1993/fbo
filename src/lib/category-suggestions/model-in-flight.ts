// The transactions the app is asking the model about right after a write, in
// the memory of this server process: `pending` while a question waits in the
// model queue or runs, `failed` for a while after a question that got no
// answer. The details of a transaction, the endpoint its card polls and the
// notice of the category tree read it, and a write does not queue a
// transaction that is pending already. It is lost on a restart, together
// with the jobs it stands for; the questions of the bank scheduler are never
// in it.
//
// Loaded by plain `node` and the tests, so it imports nothing but types.

import type { TransactionId } from "../ids.ts";

/** How long the note of a failed question stays, in milliseconds. */
export const MODEL_FAILURE_NOTE_MS = 600_000;

export type ModelSuggestionState = "pending" | "failed" | "none";

type Entry = { state: "pending" } | { state: "failed"; until: number };

// Kept on globalThis so that every copy of this module in one server process
// (the Server Action, the page and the Route Handler may load their own)
// shares one registry, as `modelQueue` is shared.
const GLOBAL_KEY = "__fboModelSuggestionsInFlight";

type RegistryHolder = { [GLOBAL_KEY]?: Map<TransactionId, Entry> };

function registry(): Map<TransactionId, Entry> {
  const holder = globalThis as typeof globalThis & RegistryHolder;
  holder[GLOBAL_KEY] ??= new Map();
  return holder[GLOBAL_KEY];
}

/**
 * Marks `ids` pending and gives the ones it marked, leaving out those pending
 * already; a failed one becomes pending again.
 */
export function markModelPending(ids: readonly TransactionId[], now: number): TransactionId[] {
  const entries = registry();
  const marked: TransactionId[] = [];
  for (const id of ids) {
    if (modelSuggestionState(id, now) === "pending") {
      continue;
    }
    entries.set(id, { state: "pending" });
    marked.push(id);
  }
  return marked;
}

/** Forgets `id`: its question was answered, or there was nothing to ask. */
export function settleModelSuggestion(id: TransactionId): void {
  registry().delete(id);
}

/** Marks `ids` failed for `MODEL_FAILURE_NOTE_MS` from `now`. */
export function failModelSuggestions(ids: readonly TransactionId[], now: number): void {
  const entries = registry();
  for (const id of ids) {
    entries.set(id, { state: "failed", until: now + MODEL_FAILURE_NOTE_MS });
  }
}

/**
 * The state of `id` at `now`; a failure whose time is up (`until` reached) is
 * forgotten.
 */
export function modelSuggestionState(id: TransactionId, now: number): ModelSuggestionState {
  const entries = registry();
  const entry = entries.get(id);
  if (entry === undefined) {
    return "none";
  }
  if (entry.state === "failed" && entry.until <= now) {
    entries.delete(id);
    return "none";
  }
  return entry.state;
}

/**
 * The transactions pending at `now`. It also forgets every failure whose time
 * is up, so the notes of transactions nobody opens do not pile up.
 */
export function pendingModelSuggestions(now: number): TransactionId[] {
  const entries = registry();
  const pending: TransactionId[] = [];
  for (const [id, entry] of entries) {
    if (entry.state === "pending") {
      pending.push(id);
    } else if (entry.until <= now) {
      entries.delete(id);
    }
  }
  return pending;
}
