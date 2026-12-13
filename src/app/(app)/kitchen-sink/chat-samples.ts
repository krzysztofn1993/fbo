// Made-up turns of the chat for the kitchen sink: a question waiting in the
// queue, one waiting for the model busy in the background, one in progress with its first query and part of its answer, an
// answer with a query table and the month totals, an answer whose table was
// cut, one whose first query failed and was corrected, one whose amount is not
// in its results (its warning from the checker itself), and one about a range
// of two months with its "Razem" row; then a question ended by each problem,
// and one after an expired session. Amounts, names and labels are made up.

import { answerAmountMismatches } from "@/lib/chat/answer-check";
import type {
  ChatEvidence,
  ChatQueryEvidence,
  ChatTotalsEvidence,
  ChatTurn,
} from "@/lib/chat/conversation";
import type { ChatTotalsRow } from "@/lib/chat/events";

const QUESTION = "Ile wydaliśmy w marcu 2026?";

const categoryQuery: ChatQueryEvidence = {
  kind: "query",
  sql: [
    "SELECT category_path, currency, sum(expense_minor) AS expense_minor",
    "FROM chat.category_month_totals",
    "WHERE view = 'all' AND month = '2026-03'",
    "GROUP BY category_path, currency",
    "ORDER BY expense_minor DESC",
  ].join("\n"),
  columns: ["category_path", "currency", "expense_minor"],
  rows: [
    ["Kategoria A / Podkategoria 1", "PLN", "184250"],
    ["Kategoria B", "PLN", "62406"],
    ["Kategoria B", "EUR", "4200"],
  ],
  rowCount: 3,
  truncated: false,
};

const totals: ChatTotalsEvidence = {
  kind: "totals",
  rows: [
    {
      view: "all",
      month: "2026-03",
      currency: "PLN",
      income: "900000",
      incomeRefunds: "0",
      expense: "246656",
      businessTax: "30000",
      savingsInvestment: "40000",
      expenseWithoutBusinessTax: "216656",
      expenseWithoutBusinessTaxAndSavings: "176656",
      net: "653344",
      pendingAmountMinor: "-12000",
      transactionCount: 14,
      approvedCount: 12,
      needsReviewCount: 1,
      unclassifiedCount: 1,
      approvedBps: 8571,
    },
  ],
};

const transactionsQuery: ChatQueryEvidence = {
  kind: "query",
  sql: [
    "SELECT booking_date, account_name, currency, amount_minor, description",
    "FROM chat.transactions",
    "WHERE month = '2026-03'",
    "ORDER BY booking_date",
  ].join("\n"),
  columns: ["booking_date", "account_name", "currency", "amount_minor", "description"],
  rows: [
    ["2026-03-02", "bank 1", "PLN", "-4550", "Zakupy spożywcze"],
    ["2026-03-05", "bank 1", "PLN", "900000", "Wynagrodzenie"],
    ["2026-03-09", "karta 2", "EUR", "-4200", null],
  ],
  rowCount: 3,
  truncated: true,
};

const failedQuery: ChatQueryEvidence = {
  kind: "query",
  sql: "SELECT sum(expense) FROM chat.category_month_totals WHERE month = '2026-03'",
  columns: [],
  rows: [],
  rowCount: 0,
  truncated: false,
  error: 'column "expense" does not exist (hint: Perhaps you meant to reference the column "category_month_totals.expense_minor".)',
};

const correctedQuery: ChatQueryEvidence = {
  kind: "query",
  sql: [
    "SELECT currency, sum(expense_minor) AS expense_minor",
    "FROM chat.category_month_totals",
    "WHERE view = 'all' AND month = '2026-03'",
    "GROUP BY currency",
  ].join("\n"),
  columns: ["currency", "expense_minor"],
  rows: [
    ["EUR", "4200"],
    ["PLN", "246656"],
  ],
  rowCount: 2,
  truncated: false,
};

const ANSWER =
  "W marcu 2026 (ujęcie łączne) wydatki wyniosły 2 466,56 zł oraz 42,00 €.\nNajwięcej poszło na Kategorię A / Podkategorię 1: 1 842,50 zł.\n\nW tym miesiącu 2 z 14 transakcji nie są zatwierdzone, więc suma może się zmienić.";

/** A question waiting for the model behind another one. */
export const sampleChatQueued: ChatTurn[] = [
  {
    id: 1,
    question: QUESTION,
    status: "pending",
    progress: { kind: "queued", position: 2 },
    answer: "",
    evidence: [],
    proposals: [],
    knownAmounts: [],
    amountMismatches: [],
  },
];

/** A question whose turn has come while the model works for the bank scheduler. */
export const sampleChatBusy: ChatTurn[] = [
  {
    id: 1,
    question: QUESTION,
    status: "pending",
    progress: { kind: "busy" },
    answer: "",
    evidence: [],
    proposals: [],
    knownAmounts: [],
    amountMismatches: [],
  },
];

/**
 * A question whose first query ran and whose answer is being written: the
 * text is kept back until the check of its amounts passes.
 */
export const sampleChatInProgress: ChatTurn[] = [
  {
    id: 1,
    question: QUESTION,
    status: "pending",
    progress: { kind: "answer" },
    answer: "",
    evidence: [categoryQuery],
    proposals: [],
    knownAmounts: [],
    amountMismatches: [],
  },
];

/** A question whose answer the check sent back: the model rewrites it. */
export const sampleChatChecking: ChatTurn[] = [
  {
    id: 1,
    question: QUESTION,
    status: "pending",
    progress: { kind: "check" },
    answer: "",
    evidence: [categoryQuery],
    proposals: [],
    knownAmounts: [],
    amountMismatches: [],
  },
];

/** An answer with its query and the month totals. */
export const sampleChatAnswered: ChatTurn[] = [
  {
    id: 1,
    question: QUESTION,
    status: "done",
    progress: { kind: "answer" },
    answer: ANSWER,
    evidence: [categoryQuery, totals],
    proposals: [],
    knownAmounts: [],
    amountMismatches: [],
  },
];

/** An answer whose table has more rows than were kept. */
export const sampleChatTruncated: ChatTurn[] = [
  {
    id: 1,
    question: "Pokaż transakcje z marca 2026.",
    status: "done",
    progress: { kind: "answer" },
    answer: "Oto transakcje z marca 2026. Jest ich więcej, niż mieści tabela.",
    evidence: [transactionsQuery],
    proposals: [],
    knownAmounts: [],
    amountMismatches: [],
  },
];

/** An answer whose first query failed and was corrected by the model. */
export const sampleChatCorrected: ChatTurn[] = [
  {
    id: 1,
    question: QUESTION,
    status: "done",
    progress: { kind: "answer" },
    answer: "W marcu 2026 (ujęcie łączne) wydatki wyniosły 2 466,56 zł oraz 42,00 €.",
    evidence: [failedQuery, correctedQuery],
    proposals: [],
    knownAmounts: [],
    amountMismatches: [],
  },
];

/** A done turn with the warning the checker gives for its answer. */
function checkedTurn(question: string, answer: string, evidence: ChatEvidence[]): ChatTurn {
  return {
    id: 1,
    question,
    status: "done",
    progress: { kind: "answer" },
    answer,
    evidence,
    proposals: [],
    knownAmounts: [],
    amountMismatches: answerAmountMismatches(answer, evidence),
  };
}

/** An answer with an amount 100 times its result, so it gets the warning. */
export const sampleChatAmountMismatch: ChatTurn[] = [
  checkedTurn(
    QUESTION,
    "W marcu 2026 (ujęcie Łącznie) wydatki wyniosły 246 656,00 zł oraz 42,00 €.",
    [correctedQuery],
  ),
];

function monthTotals(month: string, income: string, expense: string, net: string): ChatTotalsRow {
  return {
    ...totals.rows[0],
    month,
    income,
    expense,
    expenseWithoutBusinessTax: expense,
    expenseWithoutBusinessTaxAndSavings: expense,
    businessTax: "0",
    savingsInvestment: "0",
    net,
    pendingAmountMinor: "0",
    transactionCount: 10,
    approvedCount: 10,
    needsReviewCount: 0,
    unclassifiedCount: 0,
    approvedBps: 10000,
  };
}

/** An answer about two months, with the "Razem" row of their totals. */
export const sampleChatRange: ChatTurn[] = [
  checkedTurn(
    "Ile wydaliśmy w lutym i marcu 2026?",
    "W lutym i marcu 2026 (ujęcie Łącznie) wydatki wyniosły razem 4 312,06 zł: 1 845,50 zł w lutym i 2 466,56 zł w marcu. Wszystkie transakcje są zatwierdzone.",
    [
      {
        kind: "totals",
        rows: [
          monthTotals("2026-02", "850000", "184550", "665450"),
          monthTotals("2026-03", "900000", "246656", "653344"),
        ],
      },
    ],
  ),
];

/** A question cut by the time limit after its query, before its answer was checked. */
export const sampleChatFailed: ChatTurn[] = [
  {
    id: 1,
    question: QUESTION,
    status: "failed",
    progress: { kind: "answer" },
    answer: "",
    evidence: [categoryQuery],
    proposals: [],
    knownAmounts: [],
    amountMismatches: [],
    problem: "time-limit",
  },
];

/** A question sent after the session expired. */
export const sampleChatSessionExpired: ChatTurn[] = [
  {
    id: 1,
    question: QUESTION,
    status: "failed",
    progress: { kind: "sending" },
    answer: "",
    evidence: [],
    proposals: [],
    knownAmounts: [],
    amountMismatches: [],
    problem: "session-expired",
  },
];
