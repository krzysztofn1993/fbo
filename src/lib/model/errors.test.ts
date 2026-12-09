// Made-up errors in the shapes `@anthropic-ai/sdk` throws, each mapped to the
// state the user is told about.

import {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
} from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";

import { classifyModelError } from "@/lib/model/errors";

/** The error the SDK makes of a response with `status` and an error body of `type`. */
function apiError(
  status: number,
  type: string,
  message = "Made-up message.",
  details?: Record<string, unknown>,
): APIError {
  return APIError.generate(
    status,
    { type: "error", error: { type, message, ...(details === undefined ? {} : { details }) } },
    undefined,
    new Headers(),
  );
}

function systemError(code: string): Error {
  return Object.assign(new Error(`connect ${code}`), { code });
}

describe("classifyModelError", () => {
  it.each([
    ["a refused connection", new APIConnectionError({ cause: systemError("ECONNREFUSED") })],
    ["a name that does not resolve", systemError("ENOTFOUND")],
    ["a connection timeout", new APIConnectionTimeoutError()],
    ["a timer of the turn", new DOMException("The operation timed out.", "TimeoutError")],
    ["a fetch failure with a cause", new TypeError("fetch failed", { cause: systemError("EHOSTUNREACH") })],
    ["a 504", apiError(504, "timeout_error")],
  ])("maps %s to model-unavailable", (_, error) => {
    expect(classifyModelError(error)).toBe("model-unavailable");
  });

  it.each([
    ["401", apiError(401, "authentication_error")],
    ["403", apiError(403, "permission_error")],
  ])("maps a %s to model-auth", (_, error) => {
    expect(classifyModelError(error)).toBe("model-auth");
  });

  it.each([
    ["a 402", apiError(402, "billing_error")],
    ["a billing_error with another status", apiError(400, "billing_error")],
    [
      "a 429 for a spending limit",
      apiError(429, "rate_limit_error", "Made-up message.", {
        error_code: "enforced_spend_limit_reached",
      }),
    ],
    ["a 429 about credits", apiError(429, "rate_limit_error", "Your credit balance is too low.")],
    ["a 429 about a usage limit", apiError(429, "rate_limit_error", "You reached your usage limit.")],
  ])("maps %s to out-of-credits", (_, error) => {
    expect(classifyModelError(error)).toBe("out-of-credits");
  });

  it.each([
    ["a 429 for the request rate", apiError(429, "rate_limit_error", "Too many requests.")],
    ["a 400", apiError(400, "invalid_request_error")],
    ["a 500", apiError(500, "api_error")],
    ["a 529", apiError(529, "overloaded_error")],
    ["an abort", new APIUserAbortError()],
    ["any other error", new Error("Made-up failure.")],
    ["a value that is no error", "made-up"],
  ])("maps %s to model-failed", (_, error) => {
    expect(classifyModelError(error)).toBe("model-failed");
  });
});
