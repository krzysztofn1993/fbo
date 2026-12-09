// The failures of a model request, in the few states the user is told about:
// the model cannot be reached, refuses the key, has run out of credits, or
// failed otherwise. The one place that reads provider errors, so the chat and
// the category suggestions say the same thing about the same failure.
//
// Loaded by plain `node` scripts and tests, so it imports only packages and
// relative `.ts` paths.

import { APIConnectionError, APIError } from "@anthropic-ai/sdk";

export type ModelErrorCode = "model-unavailable" | "model-auth" | "out-of-credits" | "model-failed";

/** System error codes of a host that does not resolve, refuses or does not answer. */
const UNREACHABLE_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_SOCKET",
]);

/** Error codes of the Messages API for a spending limit reached. */
const SPEND_LIMIT_CODES = new Set([
  "contract_spend_limit_reached",
  "enforced_spend_limit_reached",
  "linked_organization_spend_limit_reached",
  "linked_organization_billing_unavailable",
]);

/** A 429 about credits or a usage limit rather than the request rate. */
const CREDIT_MESSAGE = /credit|billing|usage limit|spend limit|quota/i;

/** Whether `error` or any error in its `cause` chain is a network failure. */
function isUnreachable(error: unknown): boolean {
  for (let current = error, depth = 0; current instanceof Error && depth < 5; depth += 1) {
    if (current instanceof APIConnectionError) {
      return true;
    }
    if (current.name === "TimeoutError") {
      return true;
    }
    const code = (current as Error & { code?: unknown }).code;
    if (typeof code === "string" && UNREACHABLE_CODES.has(code)) {
      return true;
    }
    current = current.cause;
  }
  return false;
}

/**
 * The state of a failed model request:
 * - `model-unavailable`: the connection was refused, the host did not
 *   resolve, or the request timed out;
 * - `model-auth`: the key was refused (401 or 403);
 * - `out-of-credits`: 402, a `billing_error`, or a 429 about a spending,
 *   usage or credit limit;
 * - `model-failed`: anything else.
 */
export function classifyModelError(error: unknown): ModelErrorCode {
  if (isUnreachable(error)) {
    return "model-unavailable";
  }
  if (!(error instanceof APIError)) {
    return "model-failed";
  }
  if (error.status === 401 || error.status === 403 || error.type === "authentication_error") {
    return "model-auth";
  }
  if (
    error.status === 402 ||
    error.type === "billing_error" ||
    (error.errorCode !== null && SPEND_LIMIT_CODES.has(error.errorCode))
  ) {
    return "out-of-credits";
  }
  if (error.status === 429 && CREDIT_MESSAGE.test(error.apiMessage ?? error.message)) {
    return "out-of-credits";
  }
  if (error.status === 408 || error.status === 504 || error.type === "timeout_error") {
    return "model-unavailable";
  }
  return "model-failed";
}
