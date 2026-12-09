// The tools the model may call while it answers a question:
// - `run_sql` runs one read-only query on the views of the schema `chat`
//   through the guarded runner (`sql-runner.ts`) and the chat role;
// - `month_totals` gives the totals of the reports for a month or a range,
//   counted by the one month totals query of the reports (`monthTotals`), so
//   the numbers equal the month overview and the annual report.
//
// Every input is parsed with the tool's Zod schema, which is also the JSON
// schema the model is given; a refused input goes back to the model as an
// error it can correct. The descriptions and results are English, for the
// model; the events carry the evidence the page shows.
//
// Takes its pools and handles as parameters and imports only packages and
// relative `.ts` paths, so tests and scripts load it directly.

import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type pg from "pg";
import { z } from "zod";

import type { ModelTool } from "../model/client.ts";
import { MonthSchema } from "../reporting/month.ts";
import { type MonthTotals, monthTotals, REPORTING_VIEWS } from "../reporting/month-totals.ts";
import type { ChatEvent, ChatStepKind, ChatTotalsRow } from "./events.ts";
import { CHAT_QUERY_MAX_LENGTH } from "./limits.ts";
import { limitForModel, runChatQuery } from "./sql-runner.ts";

/**
 * The database of the app as its owner, with its pool: `month_totals` reads
 * through it, and the runner cancels a chat query through the pool.
 */
export type OwnerDb = NodePgDatabase & { $client: pg.Pool };

export type ChatToolContext = {
  chatPool: pg.Pool;
  ownerDb: OwnerDb;
  signal?: AbortSignal;
};

/** What a tool call gave: the events for the page and the result for the model. */
export type ChatToolOutcome = {
  events: ChatEvent[];
  /** The tool result the model reads, as text. */
  content: string;
  isError: boolean;
};

const RunSqlInputSchema = z.object({
  query: z
    .string()
    .min(1)
    .max(CHAT_QUERY_MAX_LENGTH)
    .describe("One PostgreSQL SELECT statement on the views of the schema chat."),
});

const MonthTotalsInputSchema = z
  .object({
    from_month: MonthSchema.describe("The first month, as YYYY-MM."),
    to_month: MonthSchema.nullish().describe(
      "The last month, as YYYY-MM, inclusive; leave it out for one month.",
    ),
    view: z
      .enum(REPORTING_VIEWS)
      .describe("Report view: all (personal and business together), personal or business."),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .nullish()
      .describe("ISO 4217 code of one currency, such as PLN; leave it out for every currency."),
  })
  .refine((input) => input.to_month == null || input.to_month >= input.from_month, {
    path: ["to_month"],
    error: "to_month must not be before from_month.",
  });

/** The JSON schema of a tool's input, from its Zod schema. */
function inputSchema(schema: z.ZodType): ModelTool["input_schema"] {
  const json: Record<string, unknown> = { ...z.toJSONSchema(schema, { io: "input" }) };
  delete json.$schema;
  return { ...json, type: "object" };
}

const RUN_SQL = "run_sql";
const MONTH_TOTALS = "month_totals";

/** The tools of the chat, as the model is given them. */
export const CHAT_TOOLS: ModelTool[] = [
  {
    name: RUN_SQL,
    description:
      "Runs one read-only PostgreSQL SELECT on the views of the schema chat and returns its columns and at most 200 rows. Errors come back as text; fix the query and try again.",
    input_schema: inputSchema(RunSqlInputSchema),
  },
  {
    name: MONTH_TOTALS,
    description:
      "Returns the totals of the reports for one month or a range of months: one row per month and currency with transactions, with income (and its refunds share), expense (and its business tax and savings/investment shares), net, and how many transactions are approved, need review or are unclassified. Amounts are integers in minor units, as text.",
    input_schema: inputSchema(MonthTotalsInputSchema),
  },
];

/** The step the page shows while a tool runs. */
export function toolStep(name: string): ChatStepKind | undefined {
  if (name === RUN_SQL) {
    return "query";
  }
  return name === MONTH_TOTALS ? "totals" : undefined;
}

/** The problems of a refused input, by field; Zod messages hold no input values. */
function describeIssues(name: string, error: z.ZodError): string {
  const issues = error.issues.map(
    (issue) => `${issue.path.length > 0 ? issue.path.join(".") : "input"}: ${issue.message}`,
  );
  return `The input of ${name} is not valid: ${issues.join("; ")}.`;
}

/** A row of `MonthTotals` with its amounts as digit text. */
export function totalsRow(totals: MonthTotals): ChatTotalsRow {
  return {
    view: totals.view,
    month: totals.month,
    currency: totals.currency,
    income: totals.income.toString(),
    incomeRefunds: totals.incomeRefunds.toString(),
    expense: totals.expense.toString(),
    businessTax: totals.businessTax.toString(),
    savingsInvestment: totals.savingsInvestment.toString(),
    expenseWithoutBusinessTax: totals.expenseWithoutBusinessTax.toString(),
    expenseWithoutBusinessTaxAndSavings: totals.expenseWithoutBusinessTaxAndSavings.toString(),
    net: totals.net.toString(),
    pendingAmountMinor: totals.pendingAmountMinor.toString(),
    transactionCount: totals.transactionCount,
    approvedCount: totals.approvedCount,
    needsReviewCount: totals.needsReviewCount,
    unclassifiedCount: totals.unclassifiedCount,
    approvedBps: totals.approvedBps,
  };
}

async function runSql(
  input: z.infer<typeof RunSqlInputSchema>,
  { chatPool, ownerDb, signal }: ChatToolContext,
): Promise<ChatToolOutcome> {
  const outcome = await runChatQuery(chatPool, ownerDb.$client, input.query, { signal });
  if ("error" in outcome) {
    return {
      events: [
        {
          type: "query",
          sql: input.query,
          columns: [],
          rows: [],
          rowCount: 0,
          truncated: false,
          error: outcome.error,
        },
      ],
      content: `The query failed: ${outcome.error}`,
      isError: true,
    };
  }
  const forModel = limitForModel(outcome);
  const note = forModel.truncated
    ? " More rows exist than are shown; aggregate or filter in SQL to see everything."
    : "";
  return {
    events: [{ type: "query", sql: input.query, ...outcome }],
    content: `${JSON.stringify(forModel)}${note}`,
    isError: false,
  };
}

async function runMonthTotals(
  input: z.infer<typeof MonthTotalsInputSchema>,
  { ownerDb }: ChatToolContext,
): Promise<ChatToolOutcome> {
  const totals = await monthTotals(ownerDb, {
    fromMonth: input.from_month,
    toMonth: input.to_month ?? input.from_month,
    view: input.view,
    ...(input.currency == null ? {} : { currency: input.currency }),
  });
  const rows = totals.map(totalsRow);
  return {
    events: [{ type: "totals", rows }],
    content:
      rows.length === 0
        ? "No transactions in this period, view and currency."
        : JSON.stringify({ rows }),
    isError: false,
  };
}

/**
 * Runs the tool `name` with `input` from the model. An unknown tool or a
 * refused input gives an error result and no event; a query error gives a
 * `query` event with the error. A failure to reach the database is thrown.
 */
export async function runChatTool(
  name: string,
  input: unknown,
  context: ChatToolContext,
): Promise<ChatToolOutcome> {
  if (name === RUN_SQL) {
    const parsed = RunSqlInputSchema.safeParse(input);
    return parsed.success
      ? runSql(parsed.data, context)
      : { events: [], content: describeIssues(name, parsed.error), isError: true };
  }
  if (name === MONTH_TOTALS) {
    const parsed = MonthTotalsInputSchema.safeParse(input);
    return parsed.success
      ? runMonthTotals(parsed.data, context)
      : { events: [], content: describeIssues(name, parsed.error), isError: true };
  }
  return {
    events: [],
    content: `There is no tool ${name}; use ${RUN_SQL} or ${MONTH_TOTALS}.`,
    isError: true,
  };
}
