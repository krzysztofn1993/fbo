// The reporting views a report counts in: `all` is `personal` together with
// `business`, and `excluded` belongs to none (`view-sql.ts`). Apart from the
// month totals query, so that a module read in the browser (the events of the
// chat) can name the views without the SQL of the reports.
//
// Imports nothing, so plain `node` scripts and the browser load it alike.

export const REPORTING_VIEWS = ["all", "personal", "business"] as const;
export type ReportingView = (typeof REPORTING_VIEWS)[number];
