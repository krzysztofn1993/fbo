// The question to the model about one transaction, the last layer of the
// suggestions of categories, and the check of its answer.
//
// The model gets the minimum, and nothing else ever: the description and the
// name of the other party, normalised, with every run of at least 8 digits
// (spaces and dashes between them included) and every text in the shape of an
// IBAN masked; the direction of the amount; the currency; and the categories
// it may choose, each under a key of this question only (selectable, not
// `labeled`, since the model never makes up a label, and of the kind of the
// direction or a transfer). Never an account or card number, an ID of a
// record, the trace of a source, a raw row, an amount or a comment.
// `buildModelRequest` builds exactly these fields, whatever it is given.
//
// An answer holds only for the categories offered: the
// question carries the key of that list (`offeredCategoriesKey`), stored with
// the answer, and the transaction is asked again once the list the model would
// be offered for it is another (a category added, moved, renamed, of another
// kind, without labels any more, or deleted), unless it still shows a
// suggestion or the user rejected one of the model.
//
// The answer is a call of the tool `suggest_category`, checked like any input
// (`readModelAnswer`): no call, no category or a confidence below 70 % is no
// suggestion, and an answer of another shape or with a key that was not
// offered is an invalid answer. The model is called once, through the one
// client (`createModelClient`), with the time limit of the model setting and
// no retry; a failure is thrown for `classifyModelError`.
//
// Imports only packages and relative `.ts` paths, so plain `node` (the
// scheduler) and the tests load it.

import { createHash } from "node:crypto";

import { z } from "zod";

import type { CategoryId } from "../ids.ts";
import type { ModelClient, ModelTool, ModelTurnMessage } from "../model/client.ts";
import { normalizeText } from "../rules/normalize.ts";
import type { RuleDirection } from "../rules/rule-write.ts";
import type { Candidate } from "./cascade.ts";
import type { ModelSuggestionOutcome } from "./model-attempt-write.ts";

/** The least confidence of a suggestion of the model, in basis points. */
export const MODEL_MIN_CONFIDENCE_BPS = 7000;

/** The longest reason of the model that is kept, as the column allows. */
export const MODEL_REASON_MAX_LENGTH = 200;

/** The most tokens of the answer: one tool call with a short reason. */
const MODEL_ANSWER_MAX_TOKENS = 512;

/** What replaces a masked number. */
const MASK = "***";

/**
 * Two letters, two check digits, then groups of four letters or digits with
 * a digit in each (so a word after the number is not taken for a group), and
 * a last group of up to four digits. The letters and digits of a group
 * without a digit are left to `LONG_DIGITS`.
 */
const IBAN_SHAPE = /\b[A-Z]{2}\d{2}(?: ?(?=[A-Z]{0,3}\d)[A-Z0-9]{4}){2,7}(?: ?\d{1,4})?\b/giu;

/** At least 8 digits, with single spaces or dashes between them. */
const LONG_DIGITS = /\d(?:[ -]?\d){7,}/gu;

/** The text the model may read: normalised, numbers masked; null when blank. */
export function maskForModel(text: string | null): string | null {
  if (text === null) {
    return null;
  }
  const masked = normalizeText(text).replace(IBAN_SHAPE, MASK).replace(LONG_DIGITS, MASK);
  return masked === "" ? null : masked;
}

/** What the model pass reads of a transaction to ask about it. */
export type ModelQuestionTransaction = {
  description: string | null;
  counterpartyName: string | null;
  amountMinor: bigint;
  currency: string;
};

/** A category as the model pass reads it, to offer it or not. */
export type ModelCategoryOption = {
  id: CategoryId;
  /** "Root / Subcategory", or the name of a root. */
  path: string;
  kind: "income" | "expense" | "transfer";
  type: "standard" | "labeled";
  /** Whether a part may be put in it (`isSelectableCategory`). */
  selectable: boolean;
};

/** Exactly what the model is sent about a transaction. */
export type ModelRequest = {
  description: string | null;
  counterparty: string | null;
  direction: RuleDirection | null;
  currency: string;
  categories: { key: string; name: string }[];
};

/** The request, and the category behind each key, which stays here. */
export type BuiltModelRequest = {
  request: ModelRequest;
  categoryIds: ReadonlyMap<string, CategoryId>;
  /** The key of the categories offered (`offeredCategoriesKey`), kept with the answer. */
  offeredKey: string;
};

function directionOf(amountMinor: bigint): RuleDirection | null {
  return amountMinor > 0n ? "income" : amountMinor < 0n ? "expense" : null;
}

/**
 * The categories the model may be offered for a transaction of `direction`
 * (null for an amount of zero): selectable, without labels (the model does
 * not make up labels), of that direction or transfers.
 */
function offeredCategories(
  categories: readonly ModelCategoryOption[],
  direction: RuleDirection | null,
): ModelCategoryOption[] {
  return categories.filter(
    (category) =>
      category.selectable &&
      category.type === "standard" &&
      (direction === null || category.kind === direction || category.kind === "transfer"),
  );
}

/**
 * For which amounts the model can be asked at all with `categories`: money in,
 * money out and zero, each when at least one category could be offered for
 * it (as `buildModelRequest` offers them). The reads of the model pass take
 * only those transactions, so one it could never ask about does not hold a
 * place in the limit of a pass or count as waiting.
 */
export type AskableAmounts = { income: boolean; expense: boolean; zero: boolean };

export function askableAmounts(categories: readonly ModelCategoryOption[]): AskableAmounts {
  return {
    income: offeredCategories(categories, "income").length > 0,
    expense: offeredCategories(categories, "expense").length > 0,
    zero: offeredCategories(categories, null).length > 0,
  };
}

/**
 * The key of the list of categories the model is offered for a transaction of
 * `direction` (null for an amount of zero): the SHA-256, in hexadecimal, of
 * the ID and the name of each, in the order of IDs. Equal exactly when the
 * model would be offered the same categories under the same names, whatever
 * else changed in the tree.
 */
export function offeredCategoriesKey(
  categories: readonly ModelCategoryOption[],
  direction: RuleDirection | null,
): string {
  const offered = offeredCategories(categories, direction)
    .map((category) => [category.id, category.path])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash("sha256").update(JSON.stringify(offered)).digest("hex");
}

/** The key of the offered categories for each kind of amount (`offeredCategoriesKey`). */
export type OfferedCategoriesKeys = { income: string; expense: string; zero: string };

export function offeredCategoriesKeys(
  categories: readonly ModelCategoryOption[],
): OfferedCategoriesKeys {
  return {
    income: offeredCategoriesKey(categories, "income"),
    expense: offeredCategoriesKey(categories, "expense"),
    zero: offeredCategoriesKey(categories, null),
  };
}

/**
 * The question about `transaction` with the categories of `categories` it may
 * get, or null when none fits (nothing to ask). Only the fields of
 * `ModelRequest` are built, whatever else the objects given hold.
 */
export function buildModelRequest(
  transaction: ModelQuestionTransaction,
  categories: readonly ModelCategoryOption[],
): BuiltModelRequest | null {
  const direction = directionOf(transaction.amountMinor);
  const offered = offeredCategories(categories, direction);
  if (offered.length === 0) {
    return null;
  }
  const categoryIds = new Map<string, CategoryId>();
  const list = offered.map((category, index) => {
    const key = `k${index + 1}`;
    categoryIds.set(key, category.id);
    return { key, name: category.path };
  });
  return {
    request: {
      description: maskForModel(transaction.description),
      counterparty: maskForModel(transaction.counterpartyName),
      direction,
      currency: transaction.currency,
      categories: list,
    },
    categoryIds,
    offeredKey: offeredCategoriesKey(categories, direction),
  };
}

/** The instructions of the model: the task, the fields it gets and how to answer. */
export const MODEL_SYSTEM_PROMPT = [
  "You suggest a category for one transaction of a household's bank account.",
  "The user message is JSON with the transaction description (long numbers are masked as ***),",
  "the name of the counterparty, the direction (income or expense), the currency,",
  "and the categories you may choose, each with a key.",
  "Call the tool suggest_category once: the key of the one category that fits,",
  "your confidence from 0 to 10000 (10000 = certain), and a short reason in Polish of at most 200 characters.",
  "When no category fits or you cannot tell, call it with category null.",
  "Never use a key that is not in the list.",
].join(" ");

const TOOL_NAME = "suggest_category";

/** The one tool of the question. */
export const SUGGEST_CATEGORY_TOOL: ModelTool = {
  name: TOOL_NAME,
  description: "Suggest the category of the transaction, or none.",
  input_schema: {
    type: "object",
    properties: {
      category: {
        type: ["string", "null"],
        description: "The key of the category from the list, or null for none.",
      },
      confidenceBps: {
        type: "integer",
        minimum: 0,
        maximum: 10000,
        description: "How sure you are, from 0 to 10000.",
      },
      reason: {
        type: "string",
        maxLength: MODEL_REASON_MAX_LENGTH,
        description: "Why, in a few words in Polish.",
      },
    },
    required: ["category", "confidenceBps", "reason"],
  },
};

/** The input of the tool call, as the answer must give it. */
const ModelAnswerSchema = z.object({
  category: z.string().nullable(),
  confidenceBps: z.number().int().min(0).max(10000),
  reason: z.string().max(MODEL_REASON_MAX_LENGTH),
});

/** What the model answered about a transaction, checked. */
export type CheckedModelAnswer = {
  outcome: ModelSuggestionOutcome;
  /** The suggestion for `suggested`; none otherwise. */
  candidate: Candidate;
};

const NONE: Candidate = { kind: "none" };

/** The answer of the model in `message`, checked against the categories offered. */
export function readModelAnswer(
  message: ModelTurnMessage,
  categoryIds: ReadonlyMap<string, CategoryId>,
): CheckedModelAnswer {
  const call = message.content.find(
    (block) => block.type === "tool_use" && block.name === TOOL_NAME,
  );
  if (call === undefined || call.type !== "tool_use") {
    return { outcome: "no_suggestion", candidate: NONE };
  }
  const parsed = ModelAnswerSchema.safeParse(call.input);
  if (!parsed.success) {
    return { outcome: "invalid_answer", candidate: NONE };
  }
  const { category, confidenceBps, reason } = parsed.data;
  if (category === null) {
    return { outcome: "no_suggestion", candidate: NONE };
  }
  const categoryId = categoryIds.get(category);
  if (categoryId === undefined) {
    return { outcome: "invalid_answer", candidate: NONE };
  }
  if (confidenceBps < MODEL_MIN_CONFIDENCE_BPS) {
    return { outcome: "no_suggestion", candidate: NONE };
  }
  const trimmed = reason.trim();
  return {
    outcome: "suggested",
    candidate: {
      kind: "target",
      source: "model",
      ruleIds: [],
      target: { categoryId, label: null, reportingClass: "standard" },
      confidenceBps,
      reason: trimmed === "" ? null : trimmed,
    },
  };
}

/**
 * Asks `client` about the transaction of `built` once and gives its checked
 * answer. Throws the error of the client (`classifyModelError` reads it), and
 * stops when `signal` aborts.
 */
export async function askModel(
  client: ModelClient,
  built: BuiltModelRequest,
  signal?: AbortSignal,
): Promise<CheckedModelAnswer> {
  let message: ModelTurnMessage | undefined;
  for await (const event of client.streamTurn({
    system: MODEL_SYSTEM_PROMPT,
    messages: [{ role: "user", content: JSON.stringify(built.request) }],
    tools: [SUGGEST_CATEGORY_TOOL],
    toolChoice: "auto",
    maxTokens: MODEL_ANSWER_MAX_TOKENS,
    ...(signal === undefined ? {} : { signal }),
  })) {
    if (event.type === "message") {
      message = event;
    }
  }
  if (message === undefined) {
    throw new Error("The model turn ended without a message.");
  }
  return readModelAnswer(message, built.categoryIds);
}
