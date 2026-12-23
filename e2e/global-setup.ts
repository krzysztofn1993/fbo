// Playwright global setup: recreates the `_e2e` database, applies the
// migrations (which give it the starter person and the built-in refunds
// category), lets the made-up chat role read its `chat` views and writes the made-up people, accounts, categories,
// transactions, tags, opening balances, budgets, fixed items, connection to a bank and history
// entries the pages show. It also writes the made-up key of the application at the
// fake bank intermediary (`e2e/e2e-env.ts`), after Playwright has emptied
// `test-results/`. The control questions of the chat (`npm run chat:check`)
// seed their own database with the same data (`seedFixtureDatabase`).
//
// Playwright loads this file as CommonJS, so it imports only packages and
// relative `.ts` paths and never uses `import.meta`.

import { isNull, sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";

import { computedOpeningBalance } from "../src/lib/balances/opening-balances.ts";
import { entryHash } from "../src/lib/banking/entries.ts";
import { applyCategorySuggestions } from "../src/lib/category-suggestions/apply-write.ts";
import {
  bankConnectionAccounts,
  bankConnections,
  budgetItems,
  budgets,
  categories,
  classificationRules,
  fixedPlanItems,
  fixedPlanItemTerms,
  fixedPlanMatches,
  fixedPlanOccurrences,
  legacyTransactionSources,
  openingBalances,
  possibleDuplicates,
  transactionParts,
  transactions,
  transactionTags,
} from "../src/lib/db/schema.ts";
import {
  chatRoleUrlOn,
  prepareChatRole,
  prepareTestDatabase,
} from "../src/lib/db/test-database.ts";
import {
  insertAccount,
  insertPerson,
  insertRootCategory,
  insertSubcategory,
  insertTag,
} from "../src/lib/db/test-rows.ts";
import { type Env, nonBlankOr } from "../src/lib/env.ts";
import type { NewHistoryEntry, PartSnapshot } from "../src/lib/history/entries.ts";
import { insertFixtureHistoryEntry } from "../src/lib/history/fixture-insert.ts";
import type { HistorySubject } from "../src/lib/history/kinds.ts";
import {
  type AccountId,
  type CategoryId,
  type HistoryBatchId,
  HistoryBatchIdSchema,
  type PersonId,
  type TransactionId,
} from "../src/lib/ids.ts";
import { MonthSchema } from "../src/lib/reporting/month.ts";
import { bankKeyFile, e2ePort, writeBankKey } from "./e2e-env.ts";
import { fixtureOpeningBalances } from "./fixtures/balances.ts";
import { fixtureBankConnections } from "./fixtures/banking.ts";
import { fixtureBudgets } from "./fixtures/budget.ts";
import { fixtureFixedItems } from "./fixtures/fixed-items.ts";
import { fixtureAccounts, fixtureCategories, fixturePeople } from "./fixtures/catalog.ts";
import {
  type FixtureHistoryEntry,
  type FixtureHistorySubject,
  fixtureHistoryEntries,
  type FixturePartSnapshot,
} from "./fixtures/history.ts";
import { fixtureRules } from "./fixtures/rules.ts";
import { fixtureTags } from "./fixtures/tags.ts";
import { fixtureDuplicatePairs, fixtureTransactions } from "./fixtures/transactions.ts";

export const DEFAULT_E2E_DATABASE_URL =
  "postgres://kasa_nostra:kasa_nostra@127.0.0.1:5433/kasa_nostra_e2e";

/** Database of the browser tests: `E2E_DATABASE_URL` or the local default. */
export function e2eDatabaseUrl(env: Env = process.env): string {
  return nonBlankOr(env, "E2E_DATABASE_URL", DEFAULT_E2E_DATABASE_URL);
}

/**
 * The chat role on the database of the browser tests: the made-up local role
 * (or the user and password of `TEST_CHAT_DATABASE_URL`) on the host, port and
 * database of `e2eDatabaseUrl()`.
 */
export function e2eChatDatabaseUrl(env: Env = process.env): string {
  return chatRoleUrlOn(e2eDatabaseUrl(env), env);
}

export default async function globalSetup(): Promise<void> {
  writeBankKey(bankKeyFile(e2ePort()));
  await seedFixtureDatabase(e2eDatabaseUrl(), e2eChatDatabaseUrl());
}

/**
 * Recreates the test database of `url` with the migrations, lets the chat
 * role of `chatUrl` read its `chat` views and writes the made-up data of
 * `e2e/fixtures/`. The browser tests and the control questions of the chat
 * (`scripts/chat-check.ts`) start from it.
 */
export async function seedFixtureDatabase(url: string, chatUrl: string): Promise<void> {
  // Refuses any database whose name does not end in `_e2e` or another test suffix.
  await prepareTestDatabase(url);
  await prepareChatRole(url, chatUrl);

  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    await writeFixtureData(drizzle({ client: pool }));
  } finally {
    await pool.end();
  }
}

/**
 * Writes the made-up rows of `e2e/fixtures/` (people, accounts, categories,
 * classification rules, transactions with their parts and tags, opening balances,
 * budgets, fixed items, connections to a bank and history entries, then
 * checks that they give no suggestion of a category) into a migrated database whose
 * starter rows are in place and which holds no other data. The one writer of
 * the fixture rows: `seedFixtureDatabase` calls it after the preparation, and
 * the database test of the control questions after `truncateTables()`.
 */
export async function writeFixtureData(db: NodePgDatabase): Promise<void> {
  const personIds = new Map<string, PersonId>();
  for (const name of fixturePeople) {
    personIds.set(name, await insertPerson(db, name));
  }
  const accountIds = new Map<string, AccountId>();
  for (const { person, ...account } of fixtureAccounts) {
    const personId = person === undefined ? undefined : lookUp(personIds, person);
    accountIds.set(account.name, await insertAccount(db, { ...account, personId }));
  }

  // Keyed "Root" or "Root / Subcategory", as the transaction fixtures name
  // them. The migrations give the built-in roots (refunds) first; the
  // fixture roots follow them in their own order.
  const categoryIds = new Map<string, CategoryId>();
  const builtinRoots = await db
    .select({ id: categories.id, name: categories.name })
    .from(categories)
    .where(isNull(categories.parentId));
  for (const builtin of builtinRoots) {
    categoryIds.set(builtin.name, builtin.id);
  }
  const roots = [...fixtureCategories].sort((a, b) => a.name.localeCompare(b.name));
  for (const root of roots) {
    const rootId = await insertRootCategory(db, {
      name: root.name,
      kind: root.kind,
      type: root.type,
      position: builtinRoots.length + root.position,
    });
    categoryIds.set(root.name, rootId);
    for (const child of root.children ?? []) {
      categoryIds.set(`${root.name} / ${child.name}`, await insertSubcategory(db, rootId, child));
    }
  }

  // Plain rows written by hand, with no history entries, as rules added on
  // the rules page would be.
  for (const { category, account, ...rule } of fixtureRules) {
    await db.insert(classificationRules).values({
      ...rule,
      kind: "description_pattern",
      origin: "manual",
      categoryId: lookUp(categoryIds, category),
      accountId: account === undefined ? null : lookUp(accountIds, account),
    });
  }

  // One by one on the single connection, so the UUIDv7 IDs follow the
  // order of the fixtures.
  const transactionIds = new Map<string, TransactionId>();
  for (const fixture of fixtureTransactions) {
    const [row] = await db
      .insert(transactions)
      .values({
        accountId: lookUp(accountIds, fixture.account),
        bookingDate: fixture.bookingDate,
        operationDate: fixture.operationDate,
        amountMinor: fixture.amountMinor,
        description: fixture.description,
        reportingScopeOverride: fixture.reportingScopeOverride,
        personOverrideId:
          fixture.person === undefined ? undefined : lookUp(personIds, fixture.person),
        comment: fixture.comment,
        origin: "legacy_migration",
      })
      .returning({ id: transactions.id });
    if (fixture.description !== null) {
      transactionIds.set(fixture.description, row.id);
    }
    for (const part of fixture.parts) {
      await db.insert(transactionParts).values({
        transactionId: row.id,
        categoryId: lookUp(categoryIds, part.category),
        amountMinor: part.amountMinor,
        label: part.label,
        reportingClass: part.reportingClass,
        approved: part.approved,
      });
    }
    if (fixture.sourceKind !== undefined) {
      const source = fixture.source ?? {};
      await db.insert(legacyTransactionSources).values({
        transactionId: row.id,
        sourceKind: fixture.sourceKind,
        sourceFileName: source.fileName,
        sourceSheet: source.sheet,
        sourceCell: source.cell,
        sourceRecordIndex: source.recordIndex,
        rawSourceValue: source.rawValue,
        importerType: source.importerType,
        importerVersion: source.importerVersion,
        bankName: source.bankName,
        bankProvider: source.bankProvider,
        bankCountry: source.bankCountry,
        bankRecordIdHash:
          source.bankEntryReference === undefined
            ? undefined
            : entryHash(source.bankEntryReference),
        bankSyncStartedAt:
          source.syncStartedAt === undefined ? undefined : new Date(source.syncStartedAt),
      });
    } else if (fixture.source !== undefined) {
      throw new Error(`A fixture with a source trace needs a source kind: ${fixture.description}`);
    }
  }

  for (const fixture of fixtureTags) {
    const tagId = await insertTag(db, fixture.name, fixture.color);
    for (const transaction of fixture.transactions) {
      await db
        .insert(transactionTags)
        .values({ transactionId: lookUp(transactionIds, transaction), tagId });
    }
  }

  for (const pair of fixtureDuplicatePairs) {
    await db.insert(possibleDuplicates).values({
      firstTransactionId: lookUp(transactionIds, pair.first),
      secondTransactionId: lookUp(transactionIds, pair.second),
      dayDifference: pair.dayDifference,
    });
  }

  // In the order of the fixtures, so a balance kept at its computed balance
  // is computed from the balances before it, as the migration does.
  for (const fixture of fixtureOpeningBalances) {
    const accountId = lookUp(accountIds, fixture.account);
    const month = MonthSchema.parse(fixture.month);
    const keptComputedMinor =
      fixture.keptComputed === "computed"
        ? ((await computedOpeningBalance(db, accountId, month))?.amountMinor ?? null)
        : fixture.keptComputed;
    await db.insert(openingBalances).values({
      accountId,
      monthStart: `${month}-01`,
      amountMinor: fixture.amountMinor,
      source: fixture.source,
      keptComputedMinor,
    });
  }

  // Plain rows, as the migration from the old version leaves them, with no history entries.
  for (const fixture of fixtureBudgets) {
    const month = MonthSchema.parse(fixture.month);
    const [budget] = await db
      .insert(budgets)
      .values({ month: `${month}-01`, currency: fixture.currency })
      .returning({ id: budgets.id });
    for (const { category, ...item } of fixture.items) {
      await db.insert(budgetItems).values({
        ...item,
        budgetId: budget.id,
        categoryId: lookUp(categoryIds, category),
      });
    }
  }

  // Plain rows too, ended in the past with every occurrence decided.
  for (const { terms, skipped, matched, ...fixture } of fixtureFixedItems) {
    const [item] = await db
      .insert(fixedPlanItems)
      .values(fixture)
      .returning({ id: fixedPlanItems.id });
    for (const { category, account, ...term } of terms) {
      await db.insert(fixedPlanItemTerms).values({
        ...term,
        itemId: item.id,
        categoryId: lookUp(categoryIds, category),
        accountId: account === undefined ? null : lookUp(accountIds, account),
      });
    }
    for (const dueDate of skipped) {
      await db.insert(fixedPlanOccurrences).values({ itemId: item.id, dueDate, skipped: true });
    }
    for (const { dueDate, transaction } of matched) {
      const term = [...terms].reverse().find((each) => each.effectiveFrom <= dueDate);
      if (term === undefined) {
        throw new Error(`No terms of ${fixture.name} on ${dueDate}.`);
      }
      await db.insert(fixedPlanOccurrences).values({ itemId: item.id, dueDate });
      await db.insert(fixedPlanMatches).values({
        itemId: item.id,
        dueDate,
        transactionId: lookUp(transactionIds, transaction),
        resolvedAmountMinor: term.amountMinor,
        resolvedCategoryId: lookUp(categoryIds, term.category),
        resolvedLabel: term.label ?? null,
        resolvedReportingClass: term.reportingClass ?? "standard",
      });
    }
  }

  // The consent counted from now, as a sign-in now would give it.
  const setupTime = new Date();
  for (const fixture of fixtureBankConnections) {
    const [connection] = await db
      .insert(bankConnections)
      .values({
        provider: "enable_banking",
        aspspName: fixture.bank,
        aspspCountry: fixture.country,
        psuType: "personal",
        requiredPsuHeaders: fixture.requiredPsuHeaders,
        sessionId: fixture.sessionId,
        status: "active",
        consentValidUntil: new Date(setupTime.getTime() + fixture.consentDays * 24 * 3600 * 1000),
        authorizedAt: setupTime,
      })
      .returning({ id: bankConnections.id });
    for (const { account, ...bankAccount } of fixture.accounts) {
      await db.insert(bankConnectionAccounts).values({
        ...bankAccount,
        connectionId: connection.id,
        mapping:
          account !== undefined ? "assigned" : bankAccount.usage === "business" ? "ignored" : "unassigned",
        accountId: account === undefined ? null : lookUp(accountIds, account),
      });
    }
  }

  // Through the same strict schema and serialization as the application,
  // with the fixed time of the fixture, which the application never gives,
  // and the subjects of the fixture rather than those its kind derives.
  const batchIds = new Map<string, HistoryBatchId>();
  for (const fixture of fixtureHistoryEntries) {
    const batchId =
      fixture.batch === undefined ? null : await batchIdOf(db, batchIds, fixture.batch);
    await insertFixtureHistoryEntry(db, {
      entry: { ...historyEntry(fixture, transactionIds, categoryIds), batchId },
      recordedAt: new Date(fixture.recordedAt),
      subjects: (fixture.subjects ?? []).map((subject) =>
        historySubject(subject, accountIds, categoryIds),
      ),
    });
  }

  // The rules of the fixtures match no transaction of the fixtures, and no
  // transaction without parts has a description the same as or similar to
  // that of an approved one, so the specs and the screenshots see no
  // suggestion they did not make. A run of the suggestions on the data, the
  // rules and the history, must leave none.
  const suggestions = await applyCategorySuggestions(db, { scope: "all", trigger: "manual" });
  if (suggestions.created > 0 || suggestions.conflicts > 0) {
    throw new Error(
      `The E2E fixtures give suggestions of categories: ${suggestions.created} created, ${suggestions.conflicts} conflicts. Change the rules or the descriptions of the fixtures.`,
    );
  }
}

/** The ID for a fixture name; a fixture that names a missing record fails the setup. */
function lookUp<T>(ids: ReadonlyMap<string, T>, name: string): T {
  const id = ids.get(name);
  if (id === undefined) {
    throw new Error(`The E2E fixtures refer to an unknown record: ${name}`);
  }
  return id;
}

/**
 * The ID of the batch named `name`: a new UUIDv7 from the database for the
 * first entry of the batch, the same one for the others.
 */
async function batchIdOf(
  db: NodePgDatabase,
  batchIds: Map<string, HistoryBatchId>,
  name: string,
): Promise<HistoryBatchId> {
  const known = batchIds.get(name);
  if (known !== undefined) {
    return known;
  }
  const { rows } = await db.execute<{ id: string }>(sql`select uuidv7() as id`);
  const id = HistoryBatchIdSchema.parse(rows[0]?.id);
  batchIds.set(name, id);
  return id;
}

/** The subject a fixture names, with the ID of its record. */
function historySubject(
  subject: FixtureHistorySubject,
  accountIds: ReadonlyMap<string, AccountId>,
  categoryIds: ReadonlyMap<string, CategoryId>,
): HistorySubject {
  switch (subject.kind) {
    case "account":
      return { kind: "account", id: lookUp(accountIds, subject.account) };
    case "category":
      return { kind: "category", id: lookUp(categoryIds, subject.category) };
  }
}

/** The entry a history fixture stands for, with the IDs of the records it names. */
function historyEntry(
  fixture: FixtureHistoryEntry,
  transactionIds: ReadonlyMap<string, TransactionId>,
  categoryIds: ReadonlyMap<string, CategoryId>,
): NewHistoryEntry {
  if (fixture.kind === "legacy_data_migrated") {
    return {
      kind: fixture.kind,
      source: fixture.source,
      transactionId: null,
      details: fixture.details,
    };
  }
  const snapshot = (part: FixturePartSnapshot): PartSnapshot => ({
    categoryId: lookUp(categoryIds, part.category),
    amountMinor: part.amountMinor,
    label: part.label ?? null,
    reportingClass: part.reportingClass ?? "standard",
    approved: part.approved,
  });
  return {
    kind: fixture.kind,
    source: fixture.source,
    transactionId:
      fixture.transaction === null ? null : lookUp(transactionIds, fixture.transaction),
    details: { before: fixture.before.map(snapshot), after: fixture.after.map(snapshot) },
  };
}
