// The parameters the bank returns the user with, read the same way by the
// bounce (`/bank-connections/callback`, without a session) and by the
// authorization (`/bank-connections/authorize`, with one): a code and the
// state of the sign-in, or an error. Each may come once and has a limited
// length and alphabet; anything else the address carries is dropped, never
// passed on. The values are never logged or shown.
//
// Loaded by the Next server and by the unit tests, so it imports only
// packages and relative `.ts` paths.

import { z } from "zod";

/** Where the bounce sends the browser, on this site, with the session cookie. */
export const BANK_AUTHORIZE_PATH = "/bank-connections/authorize";

/** A code of the intermediary: printable ASCII without spaces. */
const CodeSchema = z
  .string()
  .min(1)
  .max(2048)
  .regex(/^[\x21-\x7e]+$/);

/** The state the app gave: 32 bytes in base64url (`newAuthorizationState`). */
const StateSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** An error code of the bank or the intermediary, as OAuth names them. */
const ErrorSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9_.-]+$/);

export type BankReturn =
  | { kind: "code"; code: string; state: string }
  | { kind: "error"; error: string }
  /** Parameters missing, repeated or malformed. */
  | { kind: "invalid" };

/** The one value of `name`, or undefined when it is missing or repeated. */
function single(params: URLSearchParams, name: string): string | undefined {
  const values = params.getAll(name);
  return values.length === 1 ? values[0] : undefined;
}

/** What the bank returned in `params`. An error wins over a code. */
export function readBankReturn(params: URLSearchParams): BankReturn {
  if (params.has("error")) {
    const error = ErrorSchema.safeParse(single(params, "error"));
    return error.success ? { kind: "error", error: error.data } : { kind: "invalid" };
  }
  const code = CodeSchema.safeParse(single(params, "code"));
  const state = StateSchema.safeParse(single(params, "state"));
  if (!code.success || !state.success) {
    return { kind: "invalid" };
  }
  return { kind: "code", code: code.data, state: state.data };
}

/**
 * The address of the authorization for what the bank returned: the code and
 * the state, or an error (`invalid_request` for parameters that could not be
 * read), and nothing else.
 */
export function bankAuthorizeHref(bankReturn: BankReturn): string {
  const search =
    bankReturn.kind === "code"
      ? new URLSearchParams({ code: bankReturn.code, state: bankReturn.state })
      : new URLSearchParams({
          error: bankReturn.kind === "error" ? bankReturn.error : "invalid_request",
        });
  return `${BANK_AUTHORIZE_PATH}?${search}`;
}
