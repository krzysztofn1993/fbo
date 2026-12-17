// How the card of a suggestion on the details of a transaction follows a
// question to the model the app asks right after a write: the answer of
// `GET /api/model-suggestions?transaction=<id>`, read where it enters, and
// what the card does after each poll. The card asks every
// `MODEL_POLL_INTERVAL_MS` while the transaction is pending, and stops when
// the state is no longer pending (a failure shows the note at once, the end
// of the mark refreshes the page once), after `MODEL_POLL_MAX_FAILURES`
// failed requests in a row, on an answer that is not the JSON of the
// endpoint (such as the sign-in page a request without a session is sent
// to), and after `MODEL_POLL_MAX_MS`; then it hides the mark, so it never
// says the model is looking when it can no longer tell.
//
// Imports only packages and relative `.ts` paths, so the unit tests load it.

import { z } from "zod";

import type { ModelSuggestionState } from "./model-in-flight.ts";

/** The pause between two polls of the card. */
export const MODEL_POLL_INTERVAL_MS = 2_000;

/** After this many failed polls in a row the card stops asking. */
export const MODEL_POLL_MAX_FAILURES = 3;

/** The card stops asking this long after it started (longer than the deadline of a job). */
export const MODEL_POLL_MAX_MS = 720_000;

/** The body of the answer of the endpoint. */
export const ModelSuggestionStateResponseSchema = z.strictObject({
  state: z.enum(["pending", "failed", "none"]),
});

export type ModelSuggestionStateResponse = z.infer<typeof ModelSuggestionStateResponseSchema>;

/** What one poll gave. */
export type ModelPollOutcome =
  | { kind: "state"; state: ModelSuggestionState }
  /** An answer that is not the JSON of the endpoint: the session ended, or something else answered. */
  | { kind: "not-json" }
  /** No answer, or an HTTP error. */
  | { kind: "error" };

/** What the card does after a poll. */
export type ModelPollStep =
  /** Asks again after the interval; `failures` is the count of failed polls in a row. */
  | { kind: "wait"; failures: number }
  /** Shows the note of a failed question, and stops. */
  | { kind: "failed" }
  /** Refreshes the page once to show what the model answered, and stops. */
  | { kind: "refresh" }
  /** Stops and hides the mark: the card can no longer tell whether the model is looking. */
  | { kind: "stop" };

/**
 * The step after a poll with `outcome`, `failures` failed polls before it in
 * a row and `elapsedMs` since the card started asking.
 */
export function nextModelPollStep(
  outcome: ModelPollOutcome,
  failures: number,
  elapsedMs: number,
): ModelPollStep {
  if (outcome.kind === "not-json") {
    return { kind: "stop" };
  }
  if (outcome.kind === "state" && outcome.state === "failed") {
    return { kind: "failed" };
  }
  if (outcome.kind === "state" && outcome.state === "none") {
    return { kind: "refresh" };
  }
  const nextFailures = outcome.kind === "error" ? failures + 1 : 0;
  if (nextFailures >= MODEL_POLL_MAX_FAILURES || elapsedMs >= MODEL_POLL_MAX_MS) {
    return { kind: "stop" };
  }
  return { kind: "wait", failures: nextFailures };
}

/** Reads the answer of a poll: its state, or why it is none. */
export async function readModelPollResponse(response: Response): Promise<ModelPollOutcome> {
  // A request without a session is sent to the sign-in page, which `fetch` follows.
  if (response.redirected) {
    return { kind: "not-json" };
  }
  if (!response.ok) {
    return { kind: "error" };
  }
  if (!(response.headers.get("content-type") ?? "").includes("application/json")) {
    return { kind: "not-json" };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { kind: "not-json" };
  }
  const parsed = ModelSuggestionStateResponseSchema.safeParse(body);
  return parsed.success ? { kind: "state", state: parsed.data.state } : { kind: "not-json" };
}
