// The tools the model may call while it answers a question:
// - `run_sql` runs one read-only query on the views of the schema `chat`
//   through the guarded runner (`sql-runner.ts`) and the chat role;
// - `month_totals` gives the totals of the reports for a month or a range,
//   counted by the one month totals query of the reports (`monthTotals`), so
//   the numbers equal the month overview and the annual report;
// - `propose_classification` stores a proposal of one category (with a label
//   in a labeled category) and a reporting class per transaction for the
//   transactions a query of the model returns (`createProposal`): the model's
//   only way to suggest a change, which the user approves or rejects on the
//   proposals page. It has no field for the model's reasoning (P4).
//
// Every input is parsed with the tool's Zod schema, which is also the JSON
// schema the model is given; a refused input goes back to the model as an
// error it can correct. The descriptions and results are English, for the
// model, with every amount already written in the main unit of its currency
// (`amounts.ts`); the events carry the evidence the page shows, with amounts
// in minor units.
//
// Takes its pools and handles as parameters and imports only packages and
// relative `.ts` paths, so tests and scripts load it directly.

import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type pg from "pg";
import { z } from "zod";

import { CategoryIdSchema } from "../ids.ts";
import type { ModelTool } from "../model/client.ts";
import { MonthSchema } from "../reporting/month.ts";
import { type MonthTotals, monthTotals, REPORTING_VIEWS } from "../reporting/month-totals.ts";
import {
  modelAmountText,
  modelResultColumns,
  modelResultRows,
  TOTALS_AMOUNT_FIELDS,
  totalsRangeSums,
  unconvertibleAmountColumns,
} from "./amounts.ts";
import type { ChatEvent, ChatStepKind, ChatTotalsRow } from "./events.ts";
import { CHAT_QUERY_MAX_LENGTH } from "./limits.ts";
import { proposalTarget } from "./proposal-queries.ts";
import { createProposal } from "./proposal-write.ts";
import { type ChatQueryOutcome, limitForModel, runChatQuery } from "./sql-runner.ts";

/**
 * The database of the app as its owner, with its pool: `month_totals` reads
 * through it, and the runner cancels a chat query through the pool.
 */
export type OwnerDb = NodePgDatabase & { $client: pg.Pool };

export type ChatToolContext = {
  chatPool: pg.Pool;
  ownerDb: OwnerDb;
  /** The name of the configured model, stored with a proposal. */
  modelName: string;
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

const ProposeClassificationInputSchema = z.object({
  transactions_query: z
    .string()
    .min(1)
    .max(CHAT_QUERY_MAX_LENGTH)
    .describe(
      "One PostgreSQL SELECT on the views of the schema chat that returns one row per transaction to classify, with the transaction ID in a column id and the suggested class in a column reporting_class (standard, business_tax, business_expense or savings_investment).",
    ),
  category_id: CategoryIdSchema.describe(
    "ID of the proposed category, from categories, with selectable = true.",
  ),
  label: z
    .string()
    .min(1)
    .nullish()
    .describe("The label: required for a category of type labeled, left out for a standard one."),
});

/** The JSON schema of a tool's input, from its Zod schema. */
function inputSchema(schema: z.ZodType): ModelTool["input_schema"] {
  const json: Record<string, unknown> = { ...z.toJSONSchema(schema, { io: "input" }) };
  delete json.$schema;
  return { ...json, type: "object" };
}

const RUN_SQL = "run_sql";
const MONTH_TOTALS = "month_totals";
const PROPOSE_CLASSIFICATION = "propose_classification";

/** The tools of the chat, as the model is given them. */
export const CHAT_TOOLS: ModelTool[] = [
  {
    name: RUN_SQL,
    description:
      "Runs one read-only PostgreSQL SELECT on the views of the schema chat and returns its columns and at most 200 rows. Amounts of columns ending in _minor arrive as text in the main unit of the currency of their row, such as 1 234,56 zł; every query that selects such a column must also select currency, and an amount must be a whole number of minor units. Errors come back as text; fix the query and try again.",
    input_schema: inputSchema(RunSqlInputSchema),
  },
  {
    name: MONTH_TOTALS,
    description:
      "Returns the totals of the reports for one month or a range of months: one row per month and currency with transactions, with income (and its refunds share), expense (and its business tax and savings/investment shares), net, and how many transactions are approved, need review or are unclassified. Amounts arrive as text in the main unit of the currency, such as 1 234,56 zł. For a range of more than one month, rangeTotals gives the sum of every amount and count per view and currency over the range.",
    input_schema: inputSchema(MonthTotalsInputSchema),
  },
  {
    name: PROPOSE_CLASSIFICATION,
    description:
      "Stores a proposal to classify a group of transactions into one category (with a label in a labeled category), with a reporting class per transaction. It changes no data: the user approves or rejects the whole proposal on the Proposals page. Transactions split into several parts and transactions already approved in that category, label and class are left out. Refusals come back as text; fix the query or the choice and try again.",
    input_schema: inputSchema(ProposeClassificationInputSchema),
  },
];

/**
 * The tools of a rewrite the check of an answer asks for (`loop.ts`): the
 * reads only, so a rewrite never stores a proposal a second time.
 */
export const CHAT_READ_TOOLS: ModelTool[] = CHAT_TOOLS.filter(
  (tool) => tool.name !== PROPOSE_CLASSIFICATION,
);

/** The step the page shows while a tool runs. */
export function toolStep(name: string): ChatStepKind | undefined {
  if (name === RUN_SQL || name === PROPOSE_CLASSIFICATION) {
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

/** A totals row or range sum with every amount as the model reads it. */
function forModelAmounts<
  T extends Record<(typeof TOTALS_AMOUNT_FIELDS)[number], string> & { currency: string },
>(row: T): T {
  const converted: T = { ...row };
  for (const field of TOTALS_AMOUNT_FIELDS) {
    converted[field] = modelAmountText(BigInt(row[field]), row.currency) as T[typeof field];
  }
  return converted;
}

/** The `query` event of a query of the model, with its result or its error. */
function queryEvent(sql: string, outcome: ChatQueryOutcome): ChatEvent {
  return "error" in outcome
    ? { type: "query", sql, columns: [], rows: [], rowCount: 0, truncated: false, error: outcome.error }
    : { type: "query", sql, ...outcome };
}

async function runSql(
  input: z.infer<typeof RunSqlInputSchema>,
  { chatPool, ownerDb, signal }: ChatToolContext,
): Promise<ChatToolOutcome> {
  const outcome = await runChatQuery(chatPool, ownerDb.$client, input.query, { signal });
  if ("error" in outcome) {
    return {
      events: [queryEvent(input.query, outcome)],
      content: `The query failed: ${outcome.error}`,
      isError: true,
    };
  }
  const unconvertible = unconvertibleAmountColumns(outcome.columns, outcome.rows);
  if (unconvertible.length > 0) {
    const error = `The columns ${unconvertible.join(", ")} end in _minor but hold values that are not amounts: select the column currency next to the amounts, and round every amount to whole minor units in SQL (for example round(avg(expense_minor))::bigint).`;
    return {
      events: [queryEvent(input.query, { error })],
      content: `The query cannot be used: ${error}`,
      isError: true,
    };
  }
  // Converted before the cut, which counts the characters the model gets.
  const forModel = limitForModel({
    ...outcome,
    columns: modelResultColumns(outcome.columns),
    rows: modelResultRows(outcome.columns, outcome.rows),
  });
  const note = forModel.truncated
    ? " More rows exist than are shown; aggregate or filter in SQL to see everything."
    : "";
  return {
    events: [queryEvent(input.query, outcome)],
    content: `${JSON.stringify(forModel)}${note}`,
    isError: false,
  };
}

/** "1 transaction", "2 transactions". */
function transactionsText(count: number): string {
  return count === 1 ? "1 transaction" : `${count} transactions`;
}

async function runProposeClassification(
  input: z.infer<typeof ProposeClassificationInputSchema>,
  { chatPool, ownerDb, modelName, signal }: ChatToolContext,
): Promise<ChatToolOutcome> {
  const events: ChatEvent[] = [];
  const result = await createProposal(
    ownerDb,
    chatPool,
    {
      transactionsQuery: input.transactions_query,
      categoryId: input.category_id,
      label: input.label ?? null,
      modelName,
    },
    { signal, onQuery: (outcome) => events.push(queryEvent(input.transactions_query, outcome)) },
  );
  if (!result.ok) {
    return {
      events,
      content: `No proposal was stored (${result.reason}). ${result.message}`,
      isError: true,
    };
  }
  const target = await proposalTarget(ownerDb, result.id);
  if (target === null) {
    throw new Error("The proposal just stored is not there.");
  }
  events.push({
    type: "proposal",
    id: result.id,
    categoryPath: target.categoryPath,
    label: target.label,
    itemCount: result.itemCount,
    approvedCount: result.approvedCount,
    skippedSplit: result.skippedSplit,
    skippedUnchanged: result.skippedUnchanged,
  });
  const label = target.label === null ? "" : ` with the label ${JSON.stringify(target.label)}`;
  return {
    events,
    content: [
      `Stored a proposal of the category ${JSON.stringify(target.categoryPath)}${label} for ${transactionsText(result.itemCount)}, ${result.approvedCount} of them approved already.`,
      `Left out: ${transactionsText(result.skippedSplit)} split into several parts, and ${transactionsText(result.skippedUnchanged)} approved in this category, label and class already.`,
      `Nothing has changed yet: the user approves or rejects the whole proposal on the Proposals page, at /proposals/${result.id}. Tell the user so.`,
    ].join(" "),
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
  const rangeTotals = totalsRangeSums(rows).map(forModelAmounts);
  return {
    events: [{ type: "totals", rows }],
    content:
      rows.length === 0
        ? "No transactions in this period, view and currency."
        : JSON.stringify({
            rows: rows.map(forModelAmounts),
            ...(rangeTotals.length === 0 ? {} : { rangeTotals }),
          }),
    isError: false,
  };
}

/**
 * Runs the tool `name` with `input` from the model. An unknown tool or a
 * refused input gives an error result and no event; a query error gives a
 * `query` event with the error; a stored proposal gives the `query` event of
 * its query and a `proposal` event, and a refused one the `query` event (once
 * its query ran) and its English reason as an error result. A failure to
 * reach the database is thrown.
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
  if (name === PROPOSE_CLASSIFICATION) {
    const parsed = ProposeClassificationInputSchema.safeParse(input);
    return parsed.success
      ? runProposeClassification(parsed.data, context)
      : { events: [], content: describeIssues(name, parsed.error), isError: true };
  }
  return {
    events: [],
    content: `There is no tool ${name}; use ${RUN_SQL}, ${MONTH_TOTALS} or ${PROPOSE_CLASSIFICATION}.`,
    isError: true,
  };
}
