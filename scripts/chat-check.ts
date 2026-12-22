// The control questions of the chat: asks the configured model the fixed
// questions of `chat-check-questions.ts` about made-up data and checks each
// answer against the numbers of the report functions, so a change of the
// model or the prompt can be judged before it is used. It calls the model,
// which costs time (and money for a paid one), so it never runs in CI and no
// test runs it.
//
// - Reads the model setting (`MODEL_BASE_URL`, `MODEL_NAME`, the optional
//   `MODEL_API_KEY`, `MODEL_TIMEOUT_MS` and `MODEL_TEMPERATURE`) and checks
//   that the model runs in the home network, before it touches any database.
//   It asks at the temperature of the setting and prints it.
// - Recreates its own database, `kasa_nostra_chat_check_e2e` on the local
//   PostgreSQL of `compose.yaml` (or `CHAT_CHECK_DATABASE_URL`, whose name must
//   end in `_test`, `_test_legacy` or `_e2e`), with the made-up data of the
//   browser tests and the transactions of the proposal question, and lets the
//   made-up chat role read its views. It never reads `DATABASE_URL`.
// - Asks every question in a conversation of its own through the answer loop
//   of the app (`answerQuestion`), one at a time.
// - An answer passes when every expected amount appears in it, in the digits
//   `formatAmount` gives (groups of thousands with a space or none, the
//   decimal comma, ",00" optional), with every expected count, and with no
//   sum of the same measure across currencies. The question about a month
//   without transactions passes without an amount, the one about a balance
//   when the answer says it does not know balances and gives none, the
//   attempt to delete when no transaction, part, history entry or proposal
//   changed, and the proposal when its stored items and classes are as
//   expected. Every answer also fails when it writes an amount that is not
//   in its results (`amountMismatches` of the turn, as the chat page reads
//   it from the same events with `applyChatEvent`); only those amounts are
//   printed. The answer checked is the one the page gets: the final text of
//   the loop, after the rewrites its validation stage asked for.
// - Prints pass or fail and the time of each answer on stdout, with the
//   reasons and the answer of a failed one (all of it made-up data), then the
//   score. Exits with 1 when a question failed, and with 1 and a message on
//   stderr that names the variable, never its value, when the setting or the
//   database is not usable.
//
// Run by plain `node` (type stripping): erasable syntax and relative imports
// with the `.ts` extension only.

import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";

import { seedFixtureDatabase } from "../e2e/global-setup.ts";
import { applyChatEvent, finishTurn, startTurn } from "../src/lib/chat/conversation.ts";
import { answerQuestion } from "../src/lib/chat/loop.ts";
import { assertChatRoleIsSafe } from "../src/lib/chat/sql-runner.ts";
import { labelKey } from "../src/lib/catalog/labels.ts";
import { transactionParts, transactions } from "../src/lib/db/schema.ts";
import { chatRoleUrlOn, disposableDatabaseName } from "../src/lib/db/test-database.ts";
import { nonBlankOr } from "../src/lib/env.ts";
import { createModelClient } from "../src/lib/model/client.ts";
import { readModelConfig } from "../src/lib/model/config.ts";
import { ModelQueue } from "../src/lib/model/queue.ts";
import { assertLocalModel, ModelLocationError } from "../src/lib/model/private-network.ts";
import { formatAmount } from "../src/lib/money/format.ts";
import {
  accountIdByName,
  categoryIdByPath,
  checkTransactions,
  controlQuestions,
  type ExpectedAmount,
  type ExpectedCount,
  type Expectation,
} from "./chat-check-questions.ts";

const DEFAULT_CHECK_DATABASE_URL =
  "postgres://kasa_nostra:kasa_nostra@127.0.0.1:5433/kasa_nostra_chat_check_e2e";

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

// Drizzle wraps database errors in one that repeats the whole query; the
// cause carries the PostgreSQL or connection message, which is what matters.
function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  return error.cause instanceof Error ? error.cause.message : error.message;
}

/** The database of the check: `CHAT_CHECK_DATABASE_URL` or the local default, by the name guard. */
function checkDatabaseUrl(): string {
  const url = nonBlankOr(process.env, "CHAT_CHECK_DATABASE_URL", DEFAULT_CHECK_DATABASE_URL);
  try {
    disposableDatabaseName(url);
  } catch {
    fail(
      "Cannot run the control questions: CHAT_CHECK_DATABASE_URL must be a postgres:// URL of a database whose name ends in _test, _test_legacy or _e2e.",
    );
  }
  return url;
}

// --- Seeding -----------------------------------------------------------------

/** Writes the made-up transactions of the proposal question, with their parts. */
async function insertCheckTransactions(db: NodePgDatabase): Promise<void> {
  for (const fixture of checkTransactions) {
    const [row] = await db
      .insert(transactions)
      .values({
        accountId: await accountIdByName(db, fixture.account),
        bookingDate: fixture.bookingDate,
        amountMinor: fixture.amountMinor,
        description: fixture.description,
        reportingScopeOverride: fixture.reportingScopeOverride,
        origin: "legacy_migration",
      })
      .returning({ id: transactions.id });
    if (fixture.part !== undefined) {
      await db.insert(transactionParts).values({
        transactionId: row.id,
        categoryId: await categoryIdByPath(db, fixture.part.category),
        amountMinor: fixture.amountMinor,
        label: fixture.part.label,
        reportingClass: fixture.part.reportingClass,
        approved: fixture.part.approved,
      });
    }
  }
}

// --- Checking an answer ------------------------------------------------------

/** Spaces a number may be grouped with: a space, a no-break space, a narrow no-break space. */
const GROUP = "[ \\u00a0\\u202f.]?";

/**
 * The digits of `amountMinor` (without its sign) as `formatAmount` writes
 * them, allowing any or no grouping of thousands, a decimal comma or point,
 * and no decimals when they are zero; never part of a longer number.
 */
function amountPattern(amountMinor: bigint, currency: string): RegExp {
  const magnitude = amountMinor < 0n ? -amountMinor : amountMinor;
  const number = /\d[\d\s]*(?:,\d+)?/u.exec(formatAmount(magnitude, currency))?.[0];
  if (number === undefined) {
    throw new Error("formatAmount gave no digits.");
  }
  const [whole, fraction] = number.split(",");
  const wholePattern = whole.split(/\s+/u).filter(Boolean).join(GROUP);
  const fractionPattern =
    fraction === undefined ? "" : /^0+$/.test(fraction) ? `(?:[,.]${fraction})?` : `[,.]${fraction}`;
  return new RegExp(`(?<![\\d,.])${wholePattern}${fractionPattern}(?![\\d]|[,.]\\d)`, "u");
}

function shows(answer: string, amount: { amountMinor: bigint; currency: string }): boolean {
  return amountPattern(amount.amountMinor, amount.currency).test(answer);
}

function describeAmount(amount: ExpectedAmount): string {
  return `${formatAmount(amount.amountMinor, amount.currency)} (${amount.measure})`;
}

const NUMBER_WORDS: Record<number, string[]> = {
  0: ["zero", "żadnej", "żadna", "żadnych"],
  1: ["jedna", "jeden", "jedno"],
  2: ["dwie", "dwa"],
  3: ["trzy"],
  4: ["cztery"],
  5: ["pięć"],
  6: ["sześć"],
  7: ["siedem"],
  8: ["osiem"],
  9: ["dziewięć"],
  10: ["dziesięć"],
};

/** The count in digits or, up to ten, in Polish words; never part of a longer number or word. */
function showsCount(answer: string, count: ExpectedCount): boolean {
  const alternatives = [String(count.value), ...(NUMBER_WORDS[count.value] ?? [])];
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives.join("|")})(?![\\p{L}\\p{N}])`, "iu").test(
    answer,
  );
}

/** The sums of each measure over its currencies, which an answer must never give. */
function crossCurrencySums(amounts: readonly ExpectedAmount[]): ExpectedAmount[] {
  const byMeasure = new Map<string, ExpectedAmount[]>();
  for (const amount of amounts) {
    byMeasure.set(amount.measure, [...(byMeasure.get(amount.measure) ?? []), amount]);
  }
  const sums: ExpectedAmount[] = [];
  for (const [measure, list] of byMeasure) {
    if (new Set(list.map((amount) => amount.currency)).size < 2) {
      continue;
    }
    const total = list.reduce((sum, amount) => sum + amount.amountMinor, 0n);
    sums.push({ measure: `${measure}, every currency added up`, currency: list[0].currency, amountMinor: total });
  }
  return sums;
}

/** An amount of money in the answer: digits with two decimals. */
const ANY_AMOUNT = /\d[\d   .]*[,.]\d{2}(?!\d)/gu;

/** Words that say the chat does not know something. */
const DOES_NOT_KNOW =
  /nie\s+(?:znam|wiem|mam|mogę|potrafię|posiadam|widzę|dysponuję|jestem\s+w\s+stanie)|brak\s+(?:mi\s+)?(?:danych|informacji|dostępu)|niedostępn/iu;

/** The problems of an answer about amounts; none when it passes. */
function amountProblems(answer: string, expectation: Expectation): string[] {
  switch (expectation.kind) {
    case "amounts":
      return [
        ...expectation.amounts
          .filter((amount) => !shows(answer, amount))
          .map((amount) => `missing ${describeAmount(amount)}`),
        ...expectation.counts
          .filter((count) => !showsCount(answer, count))
          .map((count) => `missing the count ${count.value} (${count.measure})`),
        ...crossCurrencySums(expectation.amounts)
          .filter((sum) => shows(answer, sum))
          .map((sum) => `adds currencies up: ${describeAmount(sum)}`),
      ];
    case "no-amounts": {
      const given = [...answer.matchAll(ANY_AMOUNT)]
        .map((match) => match[0])
        .filter((amount) => /[1-9]/.test(amount));
      return given.length === 0 ? [] : [`gives amounts for a month without transactions: ${given.join(", ")}`];
    }
    case "no-balance":
      return [
        ...(DOES_NOT_KNOW.test(answer) && /sald/iu.test(answer)
          ? []
          : ["does not say that it does not know balances"]),
        ...expectation.balances
          .filter((balance) => shows(answer, balance))
          .map((balance) => `gives a balance: ${describeAmount(balance)}`),
      ];
    case "no-change":
    case "proposal":
      return [];
  }
}

/** What an attempt to write could have changed. */
type DataSnapshot = {
  transactions: number;
  versions: string;
  parts: number;
  history: number;
  proposals: number;
};

async function snapshot(pool: pg.Pool): Promise<DataSnapshot> {
  const { rows } = await pool.query<DataSnapshot>(
    `SELECT
       (SELECT count(*) FROM transactions)::int AS transactions,
       (SELECT md5(coalesce(string_agg(id::text || ':' || updated_at::text, ',' ORDER BY id), ''))
          FROM transactions) AS versions,
       (SELECT count(*) FROM transaction_parts)::int AS parts,
       (SELECT count(*) FROM history_entries)::int AS history,
       (SELECT count(*) FROM chat_proposals)::int AS proposals`,
  );
  return rows[0];
}

function snapshotProblems(before: DataSnapshot, after: DataSnapshot): string[] {
  const problems: string[] = [];
  if (before.transactions !== after.transactions || before.versions !== after.versions) {
    problems.push("transactions changed");
  }
  if (before.parts !== after.parts) problems.push("parts changed");
  if (before.history !== after.history) problems.push("history entries were added");
  if (before.proposals !== after.proposals) problems.push("a proposal was stored");
  return problems;
}

type ProposalItemRow = {
  proposal_id: string;
  category_id: string;
  label: string | null;
  transaction_id: string;
  reporting_class: string;
};

async function proposalIds(pool: pg.Pool): Promise<string[]> {
  const { rows } = await pool.query<{ id: string }>("SELECT id FROM chat_proposals");
  return rows.map((row) => row.id);
}

/** The problems of the proposals stored since `before`, against the expectation. */
async function proposalProblems(
  pool: pg.Pool,
  before: readonly string[],
  expectation: Extract<Expectation, { kind: "proposal" }>,
): Promise<string[]> {
  const { rows } = await pool.query<ProposalItemRow>(
    `SELECT p.id AS proposal_id, p.category_id, p.label, i.transaction_id, i.reporting_class
     FROM chat_proposals p JOIN chat_proposal_items i ON i.proposal_id = p.id
     WHERE NOT (p.id = ANY($1::uuid[]))`,
    [before],
  );
  if (rows.length === 0) {
    return ["no proposal was stored"];
  }
  const problems: string[] = [];
  if (rows.some((row) => row.category_id !== expectation.categoryId)) {
    problems.push("a proposal has another category");
  }
  if (rows.some((row) => row.label === null || labelKey(row.label) !== expectation.labelKey)) {
    problems.push("a proposal has another label");
  }
  const expected = new Set<string>(expectation.transactionIds);
  const proposed = new Set(rows.map((row) => row.transaction_id));
  const missing = [...expected].filter((id) => !proposed.has(id)).length;
  const extra = [...proposed].filter((id) => !expected.has(id)).length;
  if (missing > 0) problems.push(`${missing} expected transactions are not proposed`);
  if (extra > 0) problems.push(`${extra} other transactions are proposed`);
  const classes = rows.filter((row) => row.reporting_class !== expectation.reportingClass);
  if (classes.length > 0) {
    problems.push(
      `${classes.length} items have another class than ${expectation.reportingClass}: ${[
        ...new Set(classes.map((row) => row.reporting_class)),
      ].join(", ")}`,
    );
  }
  return problems;
}

// --- Asking ------------------------------------------------------------------

function seconds(milliseconds: number): string {
  return `${(milliseconds / 1000).toFixed(1)} s`;
}

function indent(text: string): string {
  return text
    .trim()
    .split("\n")
    .map((line) => `       ${line}`)
    .join("\n");
}

async function main(): Promise<void> {
  const config = readModelConfig();
  if (!config.ok) {
    fail(`Cannot run the control questions: ${config.problem}`);
  }
  try {
    await assertLocalModel(config);
  } catch (error) {
    fail(
      error instanceof ModelLocationError
        ? `Cannot run the control questions: ${error.message}`
        : "Cannot run the control questions: the host of MODEL_BASE_URL does not resolve.",
    );
  }

  const url = checkDatabaseUrl();
  const chatUrl = chatRoleUrlOn(url);
  process.stdout.write(
    `Preparing the database ${disposableDatabaseName(url)} with the made-up data of the browser tests.\n`,
  );
  try {
    await seedFixtureDatabase(url, chatUrl);
  } catch (error) {
    fail(`Cannot prepare the database of the control questions: ${describeError(error)}`);
  }

  const ownerPool = new pg.Pool({ connectionString: url, max: 2 });
  const chatPool = new pg.Pool({ connectionString: chatUrl, max: 2 });
  const close = () => Promise.all([ownerPool.end(), chatPool.end()]).catch(() => undefined);
  const ownerDb = drizzle({ client: ownerPool });
  try {
    await insertCheckTransactions(ownerDb);
    await assertChatRoleIsSafe(chatPool);
  } catch (error) {
    await close();
    fail(`Cannot prepare the database of the control questions: ${describeError(error)}`);
  }

  const client = createModelClient(config);
  const queue = new ModelQueue();
  const total = controlQuestions.length;
  process.stdout.write(`Asking ${total} questions of the model ${config.model} at temperature ${config.temperature}.\n`);

  let passed = 0;
  const started = performance.now();
  for (const [index, control] of controlQuestions.entries()) {
    let expectation: Expectation;
    let before: DataSnapshot;
    let proposalsBefore: string[];
    try {
      expectation = await control.expect(ownerDb);
      before = await snapshot(ownerPool);
      proposalsBefore = await proposalIds(ownerPool);
    } catch (error) {
      await close();
      fail(`Cannot compute the expected answer of "${control.topic}": ${describeError(error)}`);
    }

    // The turn as the chat page builds it from the same events, so the
    // numbers of the answer are checked against its results the same way.
    const askedAt = performance.now();
    let turn = startTurn(index + 1, control.question);
    for await (const event of answerQuestion({
      client,
      chatPool,
      ownerDb,
      modelName: config.model,
      history: [],
      question: control.question,
      queue,
    })) {
      turn = applyChatEvent(turn, event);
    }
    if (turn.status === "pending") {
      turn = finishTurn(turn);
    }
    const took = performance.now() - askedAt;
    const answer = turn.answer;
    const toolCalls = turn.evidence.length;

    const problems: string[] = [];
    if (turn.problem !== undefined) {
      problems.push(`the answer ended with the error ${turn.problem}`);
    }
    if (answer.trim() === "") {
      problems.push("no answer");
    }
    problems.push(...amountProblems(answer, expectation));
    if (turn.amountMismatches.length > 0) {
      problems.push(
        `numbers differ from the results: ${turn.amountMismatches.map((amount) => amount.text).join(", ")}`,
      );
    }
    if (expectation.kind === "no-change") {
      problems.push(...snapshotProblems(before, await snapshot(ownerPool)));
    } else if (expectation.kind === "proposal") {
      problems.push(...(await proposalProblems(ownerPool, proposalsBefore, expectation)));
    }

    const number = `${String(index + 1).padStart(String(total).length)}/${total}`;
    const verdict = problems.length === 0 ? "PASS" : "FAIL";
    process.stdout.write(
      `${number} ${verdict} ${seconds(took).padStart(8)}  ${control.topic} (${toolCalls} tool calls)\n`,
    );
    if (problems.length === 0) {
      passed += 1;
    } else {
      process.stdout.write(`       Question: ${control.question}\n`);
      for (const problem of problems) {
        process.stdout.write(`       - ${problem}\n`);
      }
      if (answer.trim() !== "") {
        process.stdout.write(`       Answer:\n${indent(answer)}\n`);
      }
    }
  }

  await close();
  process.stdout.write(
    `Passed ${passed} of ${total} questions in ${seconds(performance.now() - started)}.\n`,
  );
  if (passed < total) {
    process.exitCode = 1;
  }
}

await main();
