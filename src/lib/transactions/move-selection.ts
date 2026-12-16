// What a decision about many transactions of the list takes: the
// transactions chosen on one page of the list, or every transaction of the
// filters of the list. A move to another account and the approval or the
// rejection of their suggestions of categories share it. The list leads to
// the confirmation page with the selection in its address
// (`transactionMoveHref`, `transactionSuggestionsHref`), the confirmation form
// sends the same query back to the action, and both read it here, so the page
// and the write see the same selection. After the decision the list shows how
// many were moved (`transactionsMovedHref`, read by `parseMoveNotice`) or
// whose suggestions were decided (`transactionsSuggestionsDecidedHref`, read
// by `parseSuggestionsNotice`).
//
// Loaded by the database tests and the browser, so it imports only packages
// and relative `.ts` paths.

import { z } from "zod";

import { AccountIdSchema, type AccountId, type TransactionId, TransactionIdSchema } from "../ids.ts";
import {
  parseTransactionFilters,
  type SearchParamValues,
  type TransactionFilters,
  transactionsHref,
  transactionsQuery,
} from "./filters.ts";

/**
 * The most transactions chosen one by one: one page of the list
 * (`TRANSACTIONS_PAGE_SIZE`). Every transaction of the filters has no limit.
 */
export const MOVE_SELECTION_LIMIT = 50;

/** The transactions a move takes: chosen by ID, or every one of the filters. */
export type MoveSelection = { ids: readonly TransactionId[] } | { filters: TransactionFilters };

/** The query string parameter that chooses every transaction of the filters. */
export const MOVE_ALL_PARAM = "all";
/** The query string parameter of a transaction chosen by ID, repeated for each. */
export const MOVE_ID_PARAM = "id";

/**
 * The address of the confirmation of a move: the filters of the list, which it
 * leads back to, and the transactions chosen on its page, or `"filter"` for
 * every transaction of the filters.
 */
export function transactionMoveHref(
  filters: TransactionFilters,
  selection: { ids: readonly TransactionId[] } | "filter",
): string {
  return `/transactions/move?${selectionParams(filters, selection).toString()}`;
}

/** The filters of the list, then the selection: `all=1`, or the `id` of each transaction chosen. */
function selectionParams(
  filters: TransactionFilters,
  selection: { ids: readonly TransactionId[] } | "filter",
): URLSearchParams {
  const params = new URLSearchParams(transactionsQuery(filters));
  if (selection === "filter") {
    params.append(MOVE_ALL_PARAM, "1");
  } else {
    for (const id of selection.ids) {
      params.append(MOVE_ID_PARAM, id);
    }
  }
  return params;
}

/**
 * What the list has chosen: transactions of the page shown, or every
 * transaction of the filters.
 */
export type ChosenTransactions = ReadonlySet<TransactionId> | "filter";

/**
 * The choice of the list once its rows changed without a new page or new
 * filters (a row approved from the list may leave them): a chosen transaction
 * no longer on the page drops out and the others stay chosen. Every
 * transaction of the filters stays as it is. Gives `chosen` itself when
 * nothing dropped.
 */
export function pruneSelection(
  chosen: ReadonlySet<TransactionId>,
  pageIds: readonly TransactionId[],
): ReadonlySet<TransactionId>;
export function pruneSelection(
  chosen: ChosenTransactions,
  pageIds: readonly TransactionId[],
): ChosenTransactions;
export function pruneSelection(
  chosen: ChosenTransactions,
  pageIds: readonly TransactionId[],
): ChosenTransactions {
  if (chosen === "filter") {
    return chosen;
  }
  const shown = new Set(pageIds);
  const kept = [...chosen].filter((id) => shown.has(id));
  return kept.length === chosen.size ? chosen : new Set(kept);
}

/** What a confirmation of the suggestions of categories decides. */
export const SUGGESTION_DECISIONS = ["approve", "reject"] as const;
export type SuggestionDecision = (typeof SUGGESTION_DECISIONS)[number];

/** The query string parameter of the decision about the suggestions. */
export const SUGGESTION_DECISION_PARAM = "action";

/**
 * The address of the confirmation of a decision about the suggestions of
 * categories of the transactions chosen on the page, or `"filter"` for every
 * transaction of the filters: the filters of the list, which it leads back
 * to, the selection, and the decision.
 */
export function transactionSuggestionsHref(
  filters: TransactionFilters,
  selection: { ids: readonly TransactionId[] } | "filter",
  decision: SuggestionDecision,
): string {
  const params = selectionParams(filters, selection);
  params.append(SUGGESTION_DECISION_PARAM, decision);
  return `/transactions/suggestions?${params.toString()}`;
}

const SuggestionDecisionSchema = z.enum(SUGGESTION_DECISIONS);

/** The decision in the query string, or null for none, a repeated one or another value. */
export function parseSuggestionDecision(params: SearchParamValues): SuggestionDecision | null {
  const parsed = SuggestionDecisionSchema.safeParse(params[SUGGESTION_DECISION_PARAM]);
  return parsed.success ? parsed.data : null;
}

/** A value of the query string as a list: none, one or a repeated key. */
function values(value: string | string[] | undefined): string[] {
  if (value === undefined) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

/**
 * The selection in the query string: every transaction of the filters with
 * `all=1`, else the transactions of the `id` parameters. Null for none, for an
 * ID that is not one and for more than `MOVE_SELECTION_LIMIT` IDs, which the
 * list never sends.
 */
export function parseMoveSelection(params: SearchParamValues): MoveSelection | null {
  if (params[MOVE_ALL_PARAM] === "1") {
    return { filters: parseTransactionFilters(params) };
  }
  const ids = values(params[MOVE_ID_PARAM]);
  if (ids.length === 0 || ids.length > MOVE_SELECTION_LIMIT) {
    return null;
  }
  const parsed = z.array(TransactionIdSchema).safeParse(ids);
  return parsed.success ? { ids: [...new Set(parsed.data)] } : null;
}

/** The query string values of a query, as Next gives them to a page. */
export function searchParamValues(query: URLSearchParams): SearchParamValues {
  const result: SearchParamValues = {};
  for (const key of new Set(query.keys())) {
    const all = query.getAll(key);
    result[key] = all.length === 1 ? all[0] : all;
  }
  return result;
}

/** How many transactions a move moved, which the list says after it. */
export type MoveNotice = {
  moved: number;
  /** Those already on the account, which the move left as they were. */
  alreadyThere: number;
  accountId: AccountId;
};

const CountSchema = z.string().regex(/^\d{1,9}$/).transform(Number);

const NoticeSchema = z.object({
  moved: CountSchema,
  skipped: CountSchema,
  movedTo: AccountIdSchema,
});

/**
 * The list with the filters it was left with, on its first page, and the
 * notice of the move after its filters.
 */
export function transactionsMovedHref(filters: TransactionFilters, notice: MoveNotice): string {
  const params = new URLSearchParams(transactionsQuery(filters));
  params.append("moved", String(notice.moved));
  params.append("skipped", String(notice.alreadyThere));
  // Not `to`, which is the last day of the date filter.
  params.append("movedTo", notice.accountId);
  return `${transactionsHref({})}?${params.toString()}`;
}

/** The notice of a move in the query string of the list, or null for none or a malformed one. */
export function parseMoveNotice(params: SearchParamValues): MoveNotice | null {
  const parsed = NoticeSchema.safeParse({
    moved: params.moved,
    skipped: params.skipped,
    movedTo: params.movedTo,
  });
  if (!parsed.success) {
    return null;
  }
  return { moved: parsed.data.moved, alreadyThere: parsed.data.skipped, accountId: parsed.data.movedTo };
}

/** How many suggestions of categories a decision about many approved or rejected. */
export type SuggestionsNotice = { decision: SuggestionDecision; count: number };

/** The query string parameter of the notice of each decision. */
const SUGGESTIONS_NOTICE_PARAMS = {
  approve: "suggestionsApproved",
  reject: "suggestionsRejected",
} as const satisfies Record<SuggestionDecision, string>;

/**
 * The list with the filters it was left with, on its first page, and the
 * notice of the decision about the suggestions after its filters.
 */
export function transactionsSuggestionsDecidedHref(
  filters: TransactionFilters,
  notice: SuggestionsNotice,
): string {
  const params = new URLSearchParams(transactionsQuery(filters));
  params.append(SUGGESTIONS_NOTICE_PARAMS[notice.decision], String(notice.count));
  return `${transactionsHref({})}?${params.toString()}`;
}

/** The notice of a decision about suggestions in the query string, or null for none or a malformed one. */
export function parseSuggestionsNotice(params: SearchParamValues): SuggestionsNotice | null {
  for (const decision of SUGGESTION_DECISIONS) {
    const parsed = CountSchema.safeParse(params[SUGGESTIONS_NOTICE_PARAMS[decision]]);
    if (parsed.success) {
      return { decision, count: parsed.data };
    }
  }
  return null;
}
