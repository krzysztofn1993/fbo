// A code of an unexpected error that is safe to log, for the places that log
// an error by its code only: the bank scheduler and the suggestions of
// categories after a write.
//
// Loaded by plain `node` (the scheduler), so it imports nothing and uses
// erasable syntax only.

/**
 * The SQLSTATE of a database error, else the name of the error. Never its
 * message: Drizzle puts the parameters of the failed query there, and they
 * may hold descriptions.
 */
export function loggableErrorCode(error: unknown): string {
  const withCode = (value: unknown): string | null =>
    typeof value === "object" &&
    value !== null &&
    "code" in value &&
    typeof value.code === "string" &&
    /^[A-Za-z0-9_]{1,40}$/.test(value.code)
      ? value.code
      : null;
  if (error instanceof Error) {
    return withCode(error.cause) ?? withCode(error) ?? error.name;
  }
  return "unknown";
}
