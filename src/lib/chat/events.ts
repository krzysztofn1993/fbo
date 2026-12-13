// What the chat tells the page while it answers one question: the events of
// the answer loop (`loop.ts`) and of the Route Handler around it, one per
// line of the stream. The page parses every line with `ChatEventSchema`, so
// the schema is the contract between the two. Also the request of a
// question, within the limits of `limits.ts`.
//
// Loaded by plain `node` scripts and tests, so it imports only packages and
// relative `.ts` paths.

import { z } from "zod";

import { MonthSchema } from "../reporting/month.ts";
import { REPORTING_VIEWS } from "../reporting/reporting-view.ts";
import {
  CHAT_HISTORY_MESSAGE_MAX_LENGTH,
  CHAT_MAX_HISTORY_MESSAGES,
  CHAT_QUESTION_MAX_LENGTH,
} from "./limits.ts";

/**
 * Why a question got no answer:
 * - `not-configured`: the database, the chat database or the model is not
 *   configured;
 * - `chat-role-missing`: the chat role cannot sign in or has no views;
 * - `chat-role-unsafe`: the chat role has more rights than it should;
 * - `model-not-local`, `model-cloud-tag`: the model is outside the home
 *   network or is an Ollama cloud model;
 * - `model-unavailable`, `model-auth`, `out-of-credits`: the model could not
 *   be reached, refused the key, or has run out of credits;
 * - `time-limit`: the question took longer than its limit;
 * - `failed`: anything else.
 */
export const CHAT_ERROR_CODES = [
  "not-configured",
  "chat-role-missing",
  "chat-role-unsafe",
  "model-not-local",
  "model-cloud-tag",
  "model-unavailable",
  "model-auth",
  "out-of-credits",
  "time-limit",
  "failed",
] as const;
export type ChatErrorCode = (typeof CHAT_ERROR_CODES)[number];

/**
 * What the chat is doing: the model thinks, a query or the totals run, the
 * model writes the answer, or it rewrites an answer whose amounts or
 * currencies the check found wrong (`check`).
 */
export const CHAT_STEP_KINDS = ["model", "query", "totals", "answer", "check"] as const;
export type ChatStepKind = (typeof CHAT_STEP_KINDS)[number];

const DigitsSchema = z.string().regex(/^-?\d+$/);

const ChatValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

/** One row of `MonthTotals`, with the amounts in minor units as digit text. */
export const ChatTotalsRowSchema = z.strictObject({
  view: z.enum(REPORTING_VIEWS),
  month: MonthSchema,
  currency: z.string(),
  income: DigitsSchema,
  incomeRefunds: DigitsSchema,
  expense: DigitsSchema,
  businessTax: DigitsSchema,
  savingsInvestment: DigitsSchema,
  expenseWithoutBusinessTax: DigitsSchema,
  expenseWithoutBusinessTaxAndSavings: DigitsSchema,
  net: DigitsSchema,
  pendingAmountMinor: DigitsSchema,
  transactionCount: z.number().int(),
  approvedCount: z.number().int(),
  needsReviewCount: z.number().int(),
  unclassifiedCount: z.number().int(),
  approvedBps: z.number().int(),
});
export type ChatTotalsRow = z.infer<typeof ChatTotalsRowSchema>;

export const ChatEventSchema = z.discriminatedUnion("type", [
  /** The question was received; the first event of every answer. */
  z.strictObject({ type: z.literal("accepted") }),
  /** The question waits for the model; `position` 1 means it is next. */
  z.strictObject({ type: z.literal("queued"), position: z.number().int().positive() }),
  /**
   * Its turn has come, but the model works for another process (the
   * suggestions of the bank scheduler), whose place in its line cannot be
   * known; the question waits until the model is free.
   */
  z.strictObject({ type: z.literal("busy") }),
  z.strictObject({ type: z.literal("step"), kind: z.enum(CHAT_STEP_KINDS) }),
  /** A query of the model and its result for the user, or the error it gave. */
  z.strictObject({
    type: z.literal("query"),
    sql: z.string(),
    columns: z.array(z.string()),
    rows: z.array(z.array(ChatValueSchema)),
    rowCount: z.number().int().nonnegative(),
    truncated: z.boolean(),
    error: z.string().optional(),
  }),
  /** The rows of a `month_totals` call. */
  z.strictObject({ type: z.literal("totals"), rows: z.array(ChatTotalsRowSchema) }),
  /**
   * A proposal the model stored (`propose_classification`): its category
   * path and label, its items, those approved already, and the transactions
   * left out as split or as unchanged. The user decides on it on the
   * proposals page.
   */
  z.strictObject({
    type: z.literal("proposal"),
    id: z.uuid(),
    categoryPath: z.string(),
    label: z.string().nullable(),
    itemCount: z.number().int().positive(),
    approvedCount: z.number().int().nonnegative(),
    skippedSplit: z.number().int().nonnegative(),
    skippedUnchanged: z.number().int().nonnegative(),
  }),
  /** A piece of the answer text. */
  z.strictObject({ type: z.literal("text"), delta: z.string() }),
  /** The answer is complete. */
  z.strictObject({ type: z.literal("done") }),
  /** The question ended without an answer, or without the rest of it. */
  z.strictObject({ type: z.literal("error"), code: z.enum(CHAT_ERROR_CODES) }),
]);
export type ChatEvent = z.infer<typeof ChatEventSchema>;

/** An earlier question or answer of the conversation, as text. */
export const ChatHistoryMessageSchema = z.strictObject({
  role: z.enum(["user", "assistant"]),
  text: z.string().min(1).max(CHAT_HISTORY_MESSAGE_MAX_LENGTH),
});
export type ChatHistoryMessage = z.infer<typeof ChatHistoryMessageSchema>;

/** A question: not blank, at most `CHAT_QUESTION_MAX_LENGTH` characters. */
export const ChatQuestionSchema = z
  .string()
  .max(CHAT_QUESTION_MAX_LENGTH)
  .refine((value) => value.trim() !== "");

/** A question with the earlier questions and answers of its conversation. */
export const ChatRequestSchema = z.strictObject({
  question: ChatQuestionSchema,
  history: z.array(ChatHistoryMessageSchema).max(CHAT_MAX_HISTORY_MESSAGES),
});
export type ChatRequest = z.infer<typeof ChatRequestSchema>;
