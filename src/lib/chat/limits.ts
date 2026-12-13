// The limits of the chat's access to the database: how long and how large a
// query of the model may be, and how much of its result reaches the user and
// the model, and of one question: its length, the conversation sent along,
// its tool calls and its time. Loaded by plain `node` scripts and tests, so it
// imports nothing.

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

/**
 * The most bytes of the rows of a result, as PostgreSQL counts them
 * (`pg_column_size`): a larger result is refused in the database before any
 * row reaches the app.
 */
export const CHAT_RESULT_MAX_BYTES = 4_000_000;

/** The most rows of a result sent to the model. */
export const CHAT_MODEL_MAX_ROWS = 200;

/** The most characters of the rows of a result, as JSON, sent to the model. */
export const CHAT_MODEL_MAX_CHARS = 50_000;

/** How long the result of the self-check of the chat role is kept, per process. */
export const CHAT_ROLE_CHECK_MAX_AGE_MS = 60_000;

/** The most tool calls the model may make for one question. */
export const CHAT_MAX_TOOL_CALLS = 8;

/**
 * How many times an answer whose amounts are not in its results is sent back
 * to the model for a rewrite before it is shown as it is (`loop.ts`).
 */
export const CHAT_ANSWER_CHECK_RETRIES = 2;

/** How long one question may take once it has the model (waiting in the queue not counted). */
export const CHAT_QUESTION_TIMEOUT_MS = 180_000;

/** The longest question, in characters. */
export const CHAT_QUESTION_MAX_LENGTH = 2_000;

/** The most earlier messages (questions and answers) sent along with a question. */
export const CHAT_MAX_HISTORY_MESSAGES = 20;

/** The longest earlier message sent along, in characters. */
export const CHAT_HISTORY_MESSAGE_MAX_LENGTH = 20_000;

/** The most tokens the model may write in one turn. */
export const CHAT_TURN_MAX_TOKENS = 4_096;
