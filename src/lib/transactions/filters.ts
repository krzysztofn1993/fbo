// The filters of the transaction list in one place: their type, how they are
// read from the query string, and the canonical address of a filtered list.
// Every link to the list (pages, state buttons, the month overview) is built
// by `transactionsHref`, so the same filters always give the same address. A
// transaction opened from the list carries the same query in its address
// (`transactionDetailsHref`), so its page can link back to that list.
//
// Each parameter is one value: a repeated key (an array), an empty or a
// malformed value is no filter. The tags are the one exception, on purpose: a
// trip may span several of them, so `tag` may be repeated and the list shows
// the transactions with any of the tags; of its values only the malformed ones
// are dropped. Imports only packages and relative `.ts` paths.

import { z } from "zod";

import { reportingClass } from "../db/schema.ts";
import {
  type AccountId,
  AccountIdSchema,
  type CategoryId,
  CategoryIdSchema,
  type PersonId,
  PersonIdSchema,
  type TagId,
  TagIdSchema,
  type TransactionId,
} from "../ids.ts";
import { MonthSchema } from "../reporting/month.ts";
import { REPORTING_VIEWS, type ReportingView } from "../reporting/month-totals.ts";
import { CLASSIFICATION_STATES, type ClassificationState } from "./classification-state.ts";

export type ReportingClass = (typeof reportingClass.enumValues)[number];

export const DIRECTIONS = ["income", "expense"] as const;
export type Direction = (typeof DIRECTIONS)[number];

/**
 * Transactions that ask for attention: `income-in-expense` has a part of a
 * positive amount in an expense category, such as a refund booked there before
 * the refunds had a category of their own.
 */
export const ATTENTION_FILTERS = ["income-in-expense"] as const;
export type AttentionFilter = (typeof ATTENTION_FILTERS)[number];

/**
 * Transactions with a current suggestion of a category: `pending` one with a
 * target, `conflict` rules that disagree. A stale or decided suggestion is no
 * current one.
 */
export const SUGGESTION_FILTERS = ["pending", "conflict"] as const;
export type SuggestionFilter = (typeof SUGGESTION_FILTERS)[number];

export type TransactionFilters = {
  /** Text searched in the description, the comment and the name of the other party, trimmed, never empty. */
  q?: string;
  /** Booking date from, inclusive, as `YYYY-MM-DD`. */
  from?: string;
  /** Booking date to, inclusive, as `YYYY-MM-DD`. */
  to?: string;
  account?: AccountId;
  /** The person of the transaction: set on it by hand, else the person of its account. */
  person?: PersonId;
  /** A category; a root category also matches its subcategories. */
  category?: CategoryId;
  /**
   * A label of a part, trimmed, never empty, whatever its case; with a
   * category, the label of a part in that category.
   */
  label?: string;
  /**
   * Transactions with at least one of these tags. Never empty, without
   * repeats and in ascending order (`tagsFilter`), so equal filters give one
   * address.
   */
  tags?: readonly TagId[];
  /** `income` is a positive amount, `expense` a negative one. */
  direction?: Direction;
  reportingClass?: ReportingClass;
  /** The currency of the account. */
  currency?: string;
  scope?: ReportingView;
  /** Only transactions in a possible duplicate pair. */
  duplicates?: true;
  attention?: AttentionFilter;
  state?: ClassificationState;
  suggestion?: SuggestionFilter;
};

/** The query string values the page receives from Next. */
export type SearchParamValues = Record<string, string | string[] | undefined>;

/** A real date as `YYYY-MM-DD`, in the years the month rules accept (1900–2999). */
export const DateParamSchema = z.iso
  .date()
  .refine((value) => MonthSchema.safeParse(value.slice(0, 7)).success);

/**
 * The filter by the tags `ids`: each once, in ascending order, or `undefined`
 * for none, as an empty list would count as a filter that is set.
 */
export function tagsFilter(ids: Iterable<TagId>): readonly TagId[] | undefined {
  const tags = [...new Set(ids)].sort();
  return tags.length === 0 ? undefined : tags;
}

/** The tags of one `tag` parameter or of a repeated one, without the malformed values. */
const TagsParamSchema = z
  .union([z.string().transform((value) => [value]), z.array(z.string())])
  .catch([])
  .transform((values) =>
    tagsFilter(
      values.flatMap((value) => {
        const id = TagIdSchema.safeParse(value);
        return id.success ? [id.data] : [];
      }),
    ),
  );

/** A value that fails its schema, an array or a missing value is no filter. */
function optional<T extends z.ZodType>(schema: T) {
  return schema.optional().catch(undefined);
}

// Keys are the URL parameters, in the order of the canonical address.
const ParamsSchema = z.object({
  q: optional(z.string().trim().min(1)),
  from: optional(DateParamSchema),
  to: optional(DateParamSchema),
  account: optional(AccountIdSchema),
  person: optional(PersonIdSchema),
  category: optional(CategoryIdSchema),
  label: optional(z.string().trim().min(1)),
  tag: TagsParamSchema,
  direction: optional(z.enum(DIRECTIONS)),
  class: optional(z.enum(reportingClass.enumValues)),
  currency: optional(z.string().regex(/^[A-Z]{3}$/)),
  scope: optional(z.enum(REPORTING_VIEWS)),
  duplicates: optional(z.literal("only")),
  attention: optional(z.enum(ATTENTION_FILTERS)),
  state: optional(z.enum(CLASSIFICATION_STATES)),
  suggestion: optional(z.enum(SUGGESTION_FILTERS)),
});

/** The filters in the query string; anything not understood is left out. */
export function parseTransactionFilters(params: SearchParamValues): TransactionFilters {
  const parsed = ParamsSchema.parse({
    q: params.q,
    from: params.from,
    to: params.to,
    account: params.account,
    person: params.person,
    category: params.category,
    label: params.label,
    tag: params.tag,
    direction: params.direction,
    class: params.class,
    currency: params.currency,
    scope: params.scope,
    duplicates: params.duplicates,
    attention: params.attention,
    state: params.state,
    suggestion: params.suggestion,
  });
  const filters: TransactionFilters = {
    q: parsed.q,
    from: parsed.from,
    to: parsed.to,
    account: parsed.account,
    person: parsed.person,
    category: parsed.category,
    label: parsed.label,
    tags: parsed.tag,
    direction: parsed.direction,
    reportingClass: parsed.class,
    currency: parsed.currency,
    scope: parsed.scope,
    duplicates: parsed.duplicates === "only" ? true : undefined,
    attention: parsed.attention,
    state: parsed.state,
    suggestion: parsed.suggestion,
  };
  // Only the filters that are set, so equal filters compare equal.
  return Object.fromEntries(
    Object.entries(filters).filter(([, value]) => value !== undefined),
  ) as TransactionFilters;
}

// `?page=` is a whole number from 1; anything else, or nothing, is page 1. A
// page beyond the last one is clamped by the query.
const PageParamSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().min(1))
  .catch(1);

/** The page of the list in the query string; page 1 for anything not understood. */
export function parseTransactionsPage(params: SearchParamValues): number {
  return PageParamSchema.parse(params.page);
}

/** Whether any filter is set. */
export function hasFilters(filters: TransactionFilters): boolean {
  return Object.values(filters).some((value) => value !== undefined);
}

/**
 * The query string of the list with these filters and page, without `?`: only
 * the filters that are set, always in the same order, and `page` only beyond
 * the first page. Empty without filters on the first page.
 */
export function transactionsQuery(filters: TransactionFilters, page?: number): string {
  const entries: [string, string | undefined][] = [
    ["q", filters.q],
    ["from", filters.from],
    ["to", filters.to],
    ["account", filters.account],
    ["person", filters.person],
    ["category", filters.category],
    ["label", filters.label],
    ...(tagsFilter(filters.tags ?? []) ?? []).map((id): [string, string] => ["tag", id]),
    ["direction", filters.direction],
    ["class", filters.reportingClass],
    ["currency", filters.currency],
    ["scope", filters.scope],
    ["duplicates", filters.duplicates === true ? "only" : undefined],
    ["attention", filters.attention],
    ["state", filters.state],
    ["suggestion", filters.suggestion],
    ["page", page !== undefined && Number.isInteger(page) && page > 1 ? String(page) : undefined],
  ];
  const params = new URLSearchParams();
  for (const [name, value] of entries) {
    if (value !== undefined && value !== "") {
      params.append(name, value);
    }
  }
  return params.toString();
}

/**
 * The address of the list with these filters and page: only the filters that
 * are set, always in the same order, and `page` only beyond the first page.
 */
export function transactionsHref(filters: TransactionFilters, page?: number): string {
  const query = transactionsQuery(filters, page);
  return query === "" ? "/transactions" : `/transactions?${query}`;
}

/**
 * The address of one transaction opened from the list with these filters and
 * page: the query of `transactionsHref`, so the details page can lead back to
 * that list. Without filters on the first page, the bare address.
 */
export function transactionDetailsHref(
  id: TransactionId,
  filters: TransactionFilters,
  page?: number,
): string {
  const query = transactionsQuery(filters, page);
  return query === "" ? `/transactions/${id}` : `/transactions/${id}?${query}`;
}
