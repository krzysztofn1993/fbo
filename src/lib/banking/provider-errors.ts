// The errors of the bank intermediary as the rest of the app sees them: a kind
// that says what to do next and a short code, never a message or a body of a
// response, which may carry data of the account or the session.
//
// Loaded by plain `node` (the scheduler, the fake intermediary of the browser
// tests), so it imports nothing and uses erasable syntax only.

/**
 * What an error of the intermediary means for the caller:
 * - `rate_limited`: the bank refused more downloads for now (429); not retried;
 * - `reconnect`: the session or the consent is no longer valid; the user has
 *   to sign in at the bank again;
 * - `transient`: the intermediary or the network failed; a later try may work;
 * - `invalid_response`: the response did not have the expected shape;
 * - `failed`: any other refusal.
 */
export type BankProviderErrorKind =
  | "rate_limited"
  | "reconnect"
  | "transient"
  | "invalid_response"
  | "failed";

/** The longest code kept. */
export const ERROR_CODE_MAX_LENGTH = 40;

/** At most this many paths of fields are named by an error about the shape of a response. */
export const MAX_FIELD_PATHS = 16;

/**
 * `value` as a code that is safe to store and show: lower case, characters
 * other than `[a-z0-9_-]` turned into `_`, at most 40 characters; `failed`
 * when nothing is left.
 */
export function sanitizeErrorCode(value: string): string {
  const code = value
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "_")
    .slice(0, ERROR_CODE_MAX_LENGTH);
  return code === "" ? "failed" : code;
}

export class BankProviderError extends Error {
  readonly kind: BankProviderErrorKind;
  /** Sanitized (`sanitizeErrorCode`). */
  readonly code: string;
  /** The HTTP status of the response, or null when there was none. */
  readonly status: number | null;
  /** For `invalid_response`: the paths of the fields that failed, without their values. */
  readonly fieldPaths: readonly string[];

  constructor(
    kind: BankProviderErrorKind,
    code: string,
    options: { status?: number | null; fieldPaths?: readonly string[] } = {},
  ) {
    const safeCode = sanitizeErrorCode(code);
    const paths = (options.fieldPaths ?? []).slice(0, MAX_FIELD_PATHS);
    super(
      `The bank intermediary request failed (${kind}, ${safeCode})` +
        (paths.length > 0 ? `; fields: ${paths.join(", ")}` : ""),
    );
    this.name = "BankProviderError";
    this.kind = kind;
    this.code = safeCode;
    this.status = options.status ?? null;
    this.fieldPaths = paths;
  }
}

/** Codes of the intermediary that mean the session or the consent has ended. */
const RECONNECT_CODE = /SESSION|CONSENT|AUTHORIZATION/i;

/**
 * The kind of a refusal with HTTP status `status` and the code of the
 * intermediary `code`: 429 is `rate_limited`; 401, 403, 404 and a code about
 * the session, the consent or the authorization are `reconnect`; 5xx is
 * `transient`; anything else `failed`.
 */
export function errorKindOfResponse(status: number, code: string): BankProviderErrorKind {
  if (status === 429) {
    return "rate_limited";
  }
  if (status === 401 || status === 403 || status === 404 || RECONNECT_CODE.test(code)) {
    return "reconnect";
  }
  if (status >= 500) {
    return "transient";
  }
  return "failed";
}

/** The error of a refusal with HTTP status `status` and the code of the intermediary `code`. */
export function providerErrorOfResponse(status: number, code: string): BankProviderError {
  return new BankProviderError(errorKindOfResponse(status, code), code, { status });
}

/**
 * A variable of the configuration of the intermediary that cannot be used
 * when the client is created, such as a key file that cannot be read. Names
 * the variable, never its value.
 */
export class BankProviderConfigError extends Error {
  readonly variable: string;

  constructor(variable: string, problem: string) {
    super(`${variable} ${problem}`);
    this.name = "BankProviderConfigError";
    this.variable = variable;
  }
}
