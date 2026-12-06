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
//
// The filters are of two sorts. The transaction, the batch and the subject are
// set from links and shown as cards above the form, which carries them on; the
// area, the kind, the source and the period are the fields of the form, which
// "Wyczyść filtry" drops.

import { z } from "zod";

import { historyEntryKind, historySource } from "../db/schema.ts";
import {
  type HistoryBatchId,
  HistoryBatchIdSchema,
  type TransactionId,
  TransactionIdSchema,
} from "../ids.ts";
import {
  DateParamSchema,
  parseTransactionsPage,
  type SearchParamValues,
} from "../transactions/filters.ts";
import { HISTORY_AREAS, type HistoryArea } from "./areas.ts";
import type { HistoryEntryKind, HistorySource } from "./entries.ts";
import { type HistorySubject, HistorySubjectSchema } from "./kinds.ts";

export type HistoryFilters = {
  /** Only the entries about this transaction. */
  transactionId?: TransactionId;
  /** Only the entries of the kinds of this area; never set together with `kind`. */
  area?: HistoryArea;
  kind?: HistoryEntryKind;
  source?: HistorySource;
  /** Only the entries of this batch. */
  batchId?: HistoryBatchId;
  /** Only the entries about this record. */
  subject?: HistorySubject;
  /** Recorded on this day in Poland or later, as `YYYY-MM-DD`. */
  from?: string;
  /** Recorded on this day in Poland or earlier, as `YYYY-MM-DD`. */
  to?: string;
};

/** The filters set from links and shown as cards: transaction, batch and subject. */
export type HistoryCardFilters = Pick<HistoryFilters, "transactionId" | "batchId" | "subject">;

/** A value that fails its schema, an array or a missing value is no filter. */
function optional<T extends z.ZodType>(schema: T) {
  return schema.optional().catch(undefined);
}

const KindSchema = z.enum(historyEntryKind.enumValues);
const AreaSchema = z.enum(HISTORY_AREAS);

/**
 * A subject as `<kind>:<id>`, such as `account:0190…`, its ID branded by its
 * kind; a kind this version does not know is no subject.
 */
const SubjectParamSchema = z.string().transform((value, context) => {
  const separator = value.indexOf(":");
  const parsed =
    separator < 0
      ? undefined
      : HistorySubjectSchema.safeParse({
          kind: value.slice(0, separator),
          id: value.slice(separator + 1),
        });
  if (parsed === undefined || !parsed.success) {
    context.addIssue({ code: "custom", message: "not a subject" });
    return z.NEVER;
  }
  return parsed.data;
});

/** A value after `prefix`, read by `schema`. */
function prefixed<T extends z.ZodType<unknown, string>>(prefix: string, schema: T) {
  return z
    .string()
    .startsWith(prefix)
    .transform((value) => value.slice(prefix.length))
    .pipe(schema);
}

/**
 * The value of the "Operacja" field: `area:<area>`, `kind:<kind>`, or a bare
 * kind, as in the addresses written before the field had areas.
 */
const OperationParamSchema = z.union([
  prefixed("area:", AreaSchema).transform((area) => ({ area })),
  prefixed("kind:", KindSchema).transform((kind) => ({ kind })),
  KindSchema.transform((kind) => ({ kind })),
]);

// Keys are the URL parameters, in the order of the canonical address.
const ParamsSchema = z.object({
  transaction: optional(TransactionIdSchema),
  area: optional(AreaSchema),
  kind: optional(OperationParamSchema),
  source: optional(z.enum(historySource.enumValues)),
  batch: optional(HistoryBatchIdSchema),
  subject: optional(SubjectParamSchema),
  from: optional(DateParamSchema),
  to: optional(DateParamSchema),
});

/**
 * The filters in the query string; anything not understood is left out. The
 * "Operacja" field sends its area or kind in `kind`, which is taken before a
 * separate `area`; a kind leaves out any area, so the two are never set
 * together.
 */
export function parseHistoryFilters(params: SearchParamValues): HistoryFilters {
  const parsed = ParamsSchema.parse({
    transaction: params.transaction,
    area: params.area,
    kind: params.kind,
    source: params.source,
    batch: params.batch,
    subject: params.subject,
    from: params.from,
    to: params.to,
  });
  // The "Operacja" field comes first, and gives either an area or a kind.
  const operation: Pick<HistoryFilters, "area" | "kind"> = parsed.kind ?? { area: parsed.area };
  const filters: HistoryFilters = {
    transactionId: parsed.transaction,
    area: operation.area,
    kind: operation.kind,
    source: parsed.source,
    batchId: parsed.batch,
    subject: parsed.subject,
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
 * Only the filters set from links (transaction, batch, subject), which stay
 * when the fields of the form are cleared.
 */
export function historyCardFilters(filters: HistoryFilters): HistoryCardFilters {
  const cards: HistoryCardFilters = {
    transactionId: filters.transactionId,
    batchId: filters.batchId,
    subject: filters.subject,
  };
  return Object.fromEntries(
    Object.entries(cards).filter(([, value]) => value !== undefined),
  ) as HistoryCardFilters;
}

/** Whether a field of the form is set: the area, the kind, the source or the period. */
export function hasHistoryFormFilters(filters: HistoryFilters): boolean {
  return (
    filters.area !== undefined ||
    filters.kind !== undefined ||
    filters.source !== undefined ||
    filters.from !== undefined ||
    filters.to !== undefined
  );
}

/** A subject as its URL parameter, `<kind>:<id>`. */
function subjectParam(subject: HistorySubject | undefined): string | undefined {
  return subject === undefined ? undefined : `${subject.kind}:${subject.id}`;
}

/**
 * The address of the history with these filters and page: only the filters
 * that are set, always in the order `transaction`, `area`, `kind`, `source`,
 * `batch`, `subject`, `from`, `to`, and `page` only beyond the first page. A
 * kind is written bare, as `kind=<kind>`.
 */
export function historyHref(filters: HistoryFilters, page?: number): string {
  const entries: [string, string | undefined][] = [
    ["transaction", filters.transactionId],
    ["area", filters.area],
    ["kind", filters.kind],
    ["source", filters.source],
    ["batch", filters.batchId],
    ["subject", subjectParam(filters.subject)],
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
