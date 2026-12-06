// The areas of the app that write history entries. Every kind of entry belongs
// to one area (the registry in `kinds.ts`), so the history can be narrowed to
// the decisions of one area. The list holds every area, also those that have
// no kind yet; the history shows only areas with at least one kind.
//
// Loaded by plain `node` scripts, so it imports only packages and relative
// `.ts` paths.

/** The areas in the order the history lists them. */
export const HISTORY_AREAS = [
  "classification",
  "catalog",
  "transactions",
  "rules",
  "bank",
  "balances",
  "planning",
  "chat",
  "migration",
] as const;

export type HistoryArea = (typeof HISTORY_AREAS)[number];
