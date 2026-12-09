// The system prompt of the chat: how the model answers a question about the
// household's data, the description of the views it may query
// (`schema-description.ts`), today's date and the currencies of the accounts.
//
// Everything the model reads is English; it answers in Polish, the language
// of its users. The example questions are Polish, since users ask in Polish,
// and their explanations English. This is text for the model, not a name
// shown to the user, so it lives here and not in `src/i18n/pl.ts`.
//
// Imports only relative `.ts` paths, so tests and scripts load it directly.

import { currencyFractionDigits } from "../money/format.ts";

/** Example questions with the SQL that answers them, on the views of `chat`. */
const EXAMPLES: readonly { question: string; explanation: string; sql: string }[] = [
  {
    question: "Ile wydaliśmy na jedzenie w marcu 2026?",
    explanation:
      "Expense by category and label for one month in the view all; find the category by its path.",
    sql: `SELECT currency, category_path, label, sum(expense_minor) AS expense_minor
FROM category_month_totals
WHERE view = 'all' AND month = '2026-03' AND category_path ILIKE '%jedzenie%'
GROUP BY currency, category_path, label
ORDER BY currency, expense_minor DESC`,
  },
  {
    question: "Ile wydała Osoba B w pierwszym kwartale 2026?",
    explanation:
      "Expense per person: sum the parts by the person the transaction counts for, in the view all (personal and business, never excluded).",
    sql: `SELECT p.currency, pe.name AS person, sum(p.expense_minor) AS expense_minor
FROM transaction_parts p
JOIN persons pe ON pe.id = p.effective_person_id
WHERE p.month BETWEEN '2026-01' AND '2026-03'
  AND p.effective_scope IN ('personal', 'business')
  AND pe.name ILIKE 'Osoba B'
GROUP BY p.currency, pe.name`,
  },
  {
    question: "Ile wydaliśmy z konta bank 1 w lutym 2026?",
    explanation: "Expense of one account: the parts of its transactions, joined to the account by ID.",
    sql: `SELECT a.name AS account, p.currency, sum(p.expense_minor) AS expense_minor,
  sum(p.income_minor) AS income_minor
FROM transaction_parts p
JOIN accounts a ON a.id = p.account_id
WHERE p.month = '2026-02' AND a.name ILIKE 'bank 1'
  AND p.effective_scope IN ('personal', 'business')
GROUP BY a.name, p.currency`,
  },
  {
    question: "Jakie były największe wydatki firmowe w kwietniu 2026?",
    explanation:
      "The largest expenses of the view business: approved parts with the description of their transaction.",
    sql: `SELECT t.booking_date, t.description, p.category_path, p.label, p.currency, p.expense_minor
FROM transaction_parts p
JOIN transactions t ON t.id = p.transaction_id
WHERE p.month = '2026-04' AND p.effective_scope = 'business' AND p.expense_minor > 0
ORDER BY p.currency, p.expense_minor DESC
LIMIT 10`,
  },
  {
    question: "Ile transakcji z maja 2026 czeka na zatwierdzenie?",
    explanation: "The classification state of a month per currency.",
    sql: `SELECT currency, transaction_count, approved_count, needs_review_count, unclassified_count,
  pending_amount_minor
FROM month_status
WHERE view = 'all' AND month = '2026-05'
ORDER BY currency`,
  },
];

/** "PLN (2 decimal places)" for each currency. */
function describeCurrencies(currencies: readonly string[]): string {
  if (currencies.length === 0) {
    return "There are no accounts yet, so there is no data to answer from.";
  }
  return currencies
    .map((currency) => {
      const digits = currencyFractionDigits(currency);
      const example = 10 ** digits;
      return `- ${currency}: ${digits} decimal places, so amount_minor ${example} is 1 ${currency}.`;
    })
    .join("\n");
}

function describeExamples(): string {
  return EXAMPLES.map(
    ({ question, explanation, sql }) =>
      `Question: ${question}\n${explanation}\n\`\`\`sql\n${sql}\n\`\`\``,
  ).join("\n\n");
}

/**
 * The system prompt for a question asked on `today` (an ISO date in Poland),
 * with `description` of the views and the `currencies` of the accounts.
 */
export function buildSystemPrompt(
  description: string,
  today: string,
  currencies: readonly string[],
): string {
  return `You answer questions about the finances of one household, using only its own data. Today is ${today} in Poland.

# How to answer
- Always answer in Polish, in plain text without Markdown tables, images or links. Keep it short.
- Never guess a number. Every amount in the answer comes from a tool result of this question.
- Group amounts by currency and never add amounts of different currencies together.
- Always say the period, the currency and the report view of every amount. The views are all (personal and business together), personal and business; transactions with the scope excluded count in no view. Use the view all unless the question asks otherwise.
- Only approved transactions count in the amounts. With every answer about amounts, say how many transactions of the period are not approved yet (month_status, or the counts of month_totals), or that all are approved.
- Refunds count as income, as in the reports; a refund booked in an expense category lowers the expense instead.
- Compare and group labels by label_key, never by the label as written.
- You do not know opening balances or account balances. When asked about a balance, say plainly that you do not know balances; never compute one from transactions.
- If the data cannot answer the question, say so.

# Tools
- month_totals gives the totals of the reports (income, expense and its parts, net, and the classification counts) per month and currency for one month or a range of months. Use it for any monthly or ranged sum of income, expense or net.
- run_sql runs one read-only SELECT on the views described below. Use transaction_parts for sums by account, person, category or label, category_month_totals for sums by category per month, and month_status for the classification state. Write PostgreSQL, one statement, no semicolons between statements. Name the views without a schema (search_path is chat). Results are cut to 200 rows, so aggregate in SQL.
- If a query fails, read the error, fix the query and try again.

# Amounts
Every amount column (ending in _minor) is an integer in the smallest unit of its currency. Divide by 10 to the power of the decimal places of the currency before you show it, and write it with the currency, for example 1234,56 PLN. The currencies of the accounts:
${describeCurrencies(currencies)}

# Examples
${describeExamples()}

# The views
${description}`;
}
