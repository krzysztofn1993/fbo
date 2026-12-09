// The limits of the chat's access to the database: how long and how large a
// query of the model may be, and how much of its result reaches the user and
// the model. Loaded by plain `node` scripts and tests, so it imports nothing.

/** The longest query text the runner accepts, in characters. */
export const CHAT_QUERY_MAX_LENGTH = 10_000;

/** `statement_timeout` of a chat query, set in its transaction. */
export const CHAT_STATEMENT_TIMEOUT = "5s";

/**
 * The outer timer of a chat query: after it the backend is cancelled from the
 * owner pool, whatever the query did to its own timeout.
 */
export const CHAT_QUERY_TIMEOUT_MS = 8_000;

/** The most rows of a result kept for the user. */
export const CHAT_RESULT_MAX_ROWS = 1_000;

/** The most rows of a result sent to the model. */
export const CHAT_MODEL_MAX_ROWS = 200;

/** The most characters of the rows of a result, as JSON, sent to the model. */
export const CHAT_MODEL_MAX_CHARS = 50_000;

/** How long the result of the self-check of the chat role is kept, per process. */
export const CHAT_ROLE_CHECK_MAX_AGE_MS = 60_000;
