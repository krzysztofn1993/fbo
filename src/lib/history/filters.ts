// The filters of the history page in one place: their type, how they are read
// from the query string, and the canonical address of a filtered history. Every
// link to the history (pages, the details of a transaction, clearing a filter)
// is built by `historyHref`, so the same filters always give the same address.
//
// The rules are those of the transaction list (`../transactions/filters.ts`):
// each parameter is one value, and a repeated key (an array), an empty or a
// malformed value is no filter. Dates are calendar days in Poland, inclusive;
// `from` after `to` is kept as given and matches nothing. Imports only packages
// and relative `.ts` paths.

import { z } from "zod";

import { historyEntryKind } from "../db/schema.ts";
import { type TransactionId, TransactionIdSchema } from "../ids.ts";
import {
  DateParamSchema,
  parseTransactionsPage,
  type SearchParamValues,
} from "../transactions/filters.ts";
import type { HistoryEntryKind } from "./entries.ts";

export type HistoryFilters = {
  /** Only the entries about this transaction. */
  transactionId?: TransactionId;
  kind?: HistoryEntryKind;
  /** Recorded on this day in Poland or later, as `YYYY-MM-DD`. */
  from?: string;
  /** Recorded on this day in Poland or earlier, as `YYYY-MM-DD`. */
  to?: string;
};

/** A value that fails its schema, an array or a missing value is no filter. */
function optional<T extends z.ZodType>(schema: T) {
  return schema.optional().catch(undefined);
}

// Keys are the URL parameters, in the order of the canonical address.
const ParamsSchema = z.object({
  transaction: optional(TransactionIdSchema),
  kind: optional(z.enum(historyEntryKind.enumValues)),
  from: optional(DateParamSchema),
  to: optional(DateParamSchema),
});

/** The filters in the query string; anything not understood is left out. */
export function parseHistoryFilters(params: SearchParamValues): HistoryFilters {
  const parsed = ParamsSchema.parse({
    transaction: params.transaction,
    kind: params.kind,
    from: params.from,
    to: params.to,
  });
  const filters: HistoryFilters = {
    transactionId: parsed.transaction,
    kind: parsed.kind,
    from: parsed.from,
    to: parsed.to,
  };
  // Only the filters that are set, so equal filters compare equal.
  return Object.fromEntries(
    Object.entries(filters).filter(([, value]) => value !== undefined),
  ) as HistoryFilters;
}

/**
 * The page of the history in the query string, by the rule of the transaction
 * list: a whole number from 1, page 1 for anything else. A page beyond the
 * last one is clamped by the query.
 */
export function parseHistoryPage(params: SearchParamValues): number {
  return parseTransactionsPage(params);
}

/** Whether any filter is set. */
export function hasHistoryFilters(filters: HistoryFilters): boolean {
  return Object.values(filters).some((value) => value !== undefined);
}

/**
 * The address of the history with these filters and page: only the filters
 * that are set, always in the order `transaction`, `kind`, `from`, `to`, and
 * `page` only beyond the first page.
 */
export function historyHref(filters: HistoryFilters, page?: number): string {
  const entries: [string, string | undefined][] = [
    ["transaction", filters.transactionId],
    ["kind", filters.kind],
    ["from", filters.from],
    ["to", filters.to],
    ["page", page !== undefined && Number.isInteger(page) && page > 1 ? String(page) : undefined],
  ];
  const params = new URLSearchParams();
  for (const [name, value] of entries) {
    if (value !== undefined && value !== "") {
      params.append(name, value);
    }
  }
  const query = params.toString();
  return query === "" ? "/history" : `/history?${query}`;
}
