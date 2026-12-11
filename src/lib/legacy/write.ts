// Writes a translated migration plan to the new database in one transaction.
//
// The transaction first locks every table the migration writes in EXCLUSIVE
// mode, so nothing else can write to them until it ends, and only then checks
// that they are all empty: the migration runs once, into empty tables. IDs
// come from the database, so roots are inserted before their subcategories,
// the legacy maps after the records they point at, and the transactions one by
// one in the order of the plan, so their UUIDv7 IDs follow it. The rows that
// hang off the transactions, the pairs of possible duplicates last, go in
// batches, since PostgreSQL takes at most 65 535 parameters per statement.
// The opening balances of the accounts go in after the transactions, with the
// old snapshots they were made from as their source trace, all moved over as
// kept: one update then remembers with each the balance computed for its
// month at this moment, from the balance of the account before it and the
// transactions in between (`storedOpeningBalanceChain`, the rule of the
// computed balances), so a difference between the two needs attention only
// once the computed balance changes; the first balance of an account has no
// computed one. No entry per balance: their number goes to the entry of the
// migration.
//
// The budgets of the old version go in after the parts of the transactions
// and after the labels got one spelling, so each label of an item takes the
// spelling its category uses (`canonicalLabel`), the one of the parts or of an
// item written before it. Each budget maps its old ID, and each item keeps
// its old ID, spreadsheet cell and whether it is a planned refund; a planned
// refund lands on the built-in refunds, whose ID the plan knows only when the
// layout file places them. No entry per budget: their numbers go to the entry
// of the migration.
//
// The recurring series go in after the budgets, as fixed items with their
// terms from the month of their start, the label of a term spelled as its
// category spells it, and the map of their old IDs. The occurrences the old
// version stored are not written: the occurrences of a fixed item are worked
// out from it, so only their number goes to the entry of the migration.
//
// The classification rules go in after the fixed items, in the order of the
// plan (of their creation), with their counters and dates, those that were not
// active or approved as deleted, the label of a rule spelled as its category
// spells it, and the map of their old IDs. A transaction gets the name of its
// other party, the name of its old merchant, in its own insert. No entry per
// rule: their numbers go to the entry of the migration. The suggestions of
// categories are locked and checked with the rest, so the first run of the
// suggestions after the migration starts from none.
//
// The history of decisions starts with the migration: its entry, with the
// counts of the accounts, categories, transactions and opening balances
// moved, is the last insert of the same transaction, so it never exists
// without the data. The tables of the history, its entries and their
// subjects, are locked and checked with the others, so any trace of history
// alone also refuses a second run.
//
// The built-in categories (refunds) that a fresh database has are the one
// exception to empty tables: they stay, and under the lock they move to the
// place the layout file gives them among the roots of the plan, or after
// those roots, which take the other positions from 0 (two updates, the first
// out of the way of the second, as the positions of siblings are unique at
// every row); the layout file may rename them too. The old subcategories the
// file gathers into one map to it with their label, and the parts and old
// results the plan gives it point at it. A root of the plan named as a
// built-in category (by its new name when the file renames it), in any case,
// is a problem that ends the transaction before any write: the name is to be
// changed in the layout file. So is a built-in category the plan places that
// the database lacks.
//
// The labels of the parts come with a capital first letter from the
// translation; after the parts and the old classification results are in, the
// labels a category spells in several ways get one spelling
// (`unifyLabelSpellings`) without entries of their own: their number goes to
// the entry of the migration.
//
// The people are locked with them but not checked: a fresh database has the
// starter person. Under the lock the people of the layout file are resolved
// against those the database has (`resolveLayoutPeople`); a person the
// database has is not created again, an account without a person in the file
// gets the oldest person of the database, and a problem ends the transaction
// before any write. The new people go in before the accounts.
//
// Loaded by the `legacy:migrate` script under plain `node`, so it imports only
// packages and relative `.ts` paths and uses only erasable syntax.

import { asc, eq, isNotNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  accounts,
  budgetItems,
  budgets,
  categories,
  categorySuggestionRules,
  categorySuggestions,
  classificationRules,
  fixedPlanItems,
  fixedPlanDismissedCandidates,
  fixedPlanItemTerms,
  fixedPlanMatches,
  fixedPlanOccurrences,
  historyEntries,
  historyEntrySubjects,
  legacyAccountMap,
  legacyBudgetItems,
  legacyBudgetMap,
  legacyCategoryMap,
  legacyClassificationResults,
  legacyClassificationRuleMap,
  legacyFixedPlanItemMap,
  legacyOpeningBalanceSources,
  legacyTransactionMap,
  legacyTransactionSources,
  openingBalances,
  persons,
  possibleDuplicates,
  transactionParts,
  transactions,
} from "../db/schema.ts";
import { storedOpeningBalanceChain } from "../balances/opening-balance-chain-sql.ts";
import { canonicalLabel } from "../catalog/label-canonical.ts";
import { labelKey } from "../catalog/labels.ts";
import { unifyLabelSpellings } from "../catalog/label-write.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type {
  AccountId,
  BudgetItemId,
  CategoryId,
  ClassificationRuleId,
  FixedPlanItemId,
  LegacyAccountId,
  LegacyCategoryId,
  LegacyClassificationRuleId,
  LegacyRecurringExpenseId,
  LegacyTransactionId,
  PersonId,
  TransactionId,
} from "../ids.ts";
import type { MigrationPlan, NewCategory, PlanCategoryKey } from "./accounts-categories.ts";
import type { NewOpeningBalance } from "./balances.ts";
import type { NewBudget, NewBudgetItemSource } from "./budgets.ts";
import { type PeopleReport, resolveLayoutPeople } from "./category-layout.ts";
import type { NewDuplicatePair } from "./duplicates.ts";
import type { NewFixedItem, PastOccurrences } from "./fixed-plan.ts";
import type { NewClassificationRule } from "./rules.ts";
import type { NewTransaction } from "./transactions.ts";

/**
 * The accounts and categories of the old version with the transactions on
 * them, the pairs of possible duplicates among those transactions, the
 * opening balances of the accounts, the budgets with their items, the
 * recurring series as fixed items with the number of their old occurrences
 * checked and left out, and the classification rules with the names of the
 * other party of the transactions.
 */
export type MigrationWritePlan = MigrationPlan & {
  transactions: readonly NewTransaction[];
  duplicates: readonly NewDuplicatePair[];
  openingBalances: readonly NewOpeningBalance[];
  budgets: readonly NewBudget[];
  fixedItems: readonly NewFixedItem[];
  skippedOccurrences: number;
  /** The occurrences of the fixed items before the month of the migration, matched or skipped. */
  pastOccurrences: Omit<PastOccurrences, "report">;
  /** In the order of their creation. */
  rules: readonly NewClassificationRule[];
  /** Labels of rules dropped outside a `labeled` category, for the entry. */
  ruleLabelsDropped: number;
  /** Old transaction ID → the name of its other party, from its old merchant. */
  counterparties: ReadonlyMap<LegacyTransactionId, string>;
};

/**
 * A built-in category of the database, the position it took among the roots
 * and, when the layout file renamed it, its name before.
 */
export type BuiltinCategoryReport = { name: string; position: number; renamedFrom: string | null };

/** What the write did besides the plan, for the summary. */
export type MigrationWriteReport = {
  people: PeopleReport;
  /** The built-in categories, in the order of their positions. */
  builtinCategories: BuiltinCategoryReport[];
  /** The labels (a category and a label each) given one spelling. */
  labelSpellingsUnified: number;
};

/** Rows per multi-row insert; the widest table has about 25 columns. */
const BATCH_SIZE = 500;

/** Thrown when any of the migration tables already has rows. */
export class AlreadyMigratedError extends Error {
  constructor() {
    super(
      "Accounts, categories and transactions have already been migrated: the target tables " +
        "are not empty. To try again, start from a fresh database and run `npm run db:migrate` first.",
    );
    this.name = "AlreadyMigratedError";
  }
}

/**
 * Thrown when the people of the layout file do not fit the people of the
 * database; every problem is listed.
 */
export class LayoutPeopleError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`The people of the category layout file do not fit the database:\n${problems.join("\n")}`);
    this.name = "LayoutPeopleError";
    this.problems = problems;
  }
}

/**
 * Thrown when the built-in categories of the database do not fit the plan: a
 * root category of the plan has the name of one, or the plan places one the
 * database lacks; every problem is listed.
 */
export class BuiltinCategoryError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`The built-in categories of the database do not fit the plan:\n${problems.join("\n")}`);
    this.name = "BuiltinCategoryError";
    this.problems = problems;
  }
}

function batches<T>(rows: readonly T[]): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    result.push(rows.slice(start, start + BATCH_SIZE));
  }
  return result;
}

function lookup<K, V>(map: ReadonlyMap<K, V>, key: K, what: string): V {
  const value = map.get(key);
  if (value === undefined) {
    throw new Error(`The plan refers to an unknown ${what} ${String(key)}.`);
  }
  return value;
}

/**
 * Writes the plan; gives what was done about people, the built-in categories
 * and the spellings of labels, for the summary.
 */
export async function writeMigrationPlan(
  db: NodePgDatabase,
  plan: MigrationWritePlan,
): Promise<MigrationWriteReport> {
  return db.transaction(async (tx) => {
    const tables = [
      accounts,
      categories,
      legacyAccountMap,
      legacyCategoryMap,
      transactions,
      transactionParts,
      legacyTransactionMap,
      legacyTransactionSources,
      legacyClassificationResults,
      possibleDuplicates,
      openingBalances,
      legacyOpeningBalanceSources,
      budgets,
      budgetItems,
      legacyBudgetMap,
      legacyBudgetItems,
      fixedPlanItems,
      fixedPlanItemTerms,
      fixedPlanOccurrences,
      fixedPlanMatches,
      fixedPlanDismissedCandidates,
      legacyFixedPlanItemMap,
      classificationRules,
      legacyClassificationRuleMap,
      categorySuggestions,
      categorySuggestionRules,
      historyEntries,
      historyEntrySubjects,
    ];
    await tx.execute(
      sql`LOCK TABLE ${sql.join(
        [...tables, persons].map((table) => sql`${table}`),
        sql`, `,
      )} IN EXCLUSIVE MODE`,
    );
    // Every table empty but for the built-in categories.
    const existing = await tx.execute<{ has_rows: boolean }>(
      sql`SELECT ${sql.join(
        tables.map((table) =>
          table === categories
            ? sql`EXISTS (SELECT 1 FROM ${categories} WHERE ${categories.builtinRole} IS NULL)`
            : sql`EXISTS (SELECT 1 FROM ${table})`,
        ),
        sql` OR `,
      )} AS has_rows`,
    );
    if (existing.rows[0]?.has_rows !== false) {
      throw new AlreadyMigratedError();
    }

    const existingPeople = await tx
      .select({ id: persons.id, name: persons.name })
      .from(persons)
      .orderBy(asc(persons.id));
    const people = resolveLayoutPeople({
      people: plan.people,
      accounts: plan.accounts.map((account) => ({
        account: account.name,
        person: account.person,
      })),
      existing: existingPeople,
    });
    if (!people.ok) {
      throw new LayoutPeopleError(people.problems);
    }
    // The built-in categories, all roots: none may share a name, the one the
    // layout file gives it if any, with a root of the plan.
    const builtins = await tx
      .select({
        id: categories.id,
        name: categories.name,
        role: categories.builtinRole,
        position: categories.position,
      })
      .from(categories)
      .where(isNotNull(categories.builtinRole))
      .orderBy(asc(categories.position));
    const placed = plan.builtin;
    const placedBuiltin =
      placed === null ? undefined : builtins.find((builtin) => builtin.role === placed.role);
    const builtinProblems: string[] = [];
    if (placed !== null && placedBuiltin === undefined) {
      builtinProblems.push(
        `The layout file places the built-in "${placed.role}" category, which the database does ` +
          "not have; start from a fresh database.",
      );
    }
    const nameOf = (builtin: (typeof builtins)[number]) =>
      builtin === placedBuiltin && placed !== null && placed.name !== null
        ? placed.name
        : builtin.name;
    const builtinNames = new Set(builtins.map((builtin) => nameOf(builtin).toLowerCase()));
    for (const root of plan.rootCategories) {
      if (builtinNames.has(root.name.toLowerCase())) {
        builtinProblems.push(
          `Root category "${root.name}" has the name of a built-in category of the database; ` +
            "give it another name in the layout file.",
        );
      }
    }
    if (builtinProblems.length > 0) {
      throw new BuiltinCategoryError(builtinProblems);
    }

    const createdIds = new Map<string, PersonId>();
    for (const name of people.create) {
      const [row] = await tx.insert(persons).values({ name }).returning({ id: persons.id });
      createdIds.set(name, row.id);
    }

    // The IDs given back by `RETURNING` carry their brands from the schema.
    const accountIds = new Map<LegacyAccountId, AccountId>();
    const accountMap: { legacyId: LegacyAccountId; accountId: AccountId }[] = [];
    for (const [index, account] of plan.accounts.entries()) {
      const person = people.people[index];
      const [row] = await tx
        .insert(accounts)
        .values({
          name: account.name,
          type: account.type,
          currency: account.currency,
          reportingScope: account.reportingScope,
          personId:
            "existing" in person ? person.existing : lookup(createdIds, person.create, "person"),
          createdAt: account.createdAt,
          updatedAt: account.updatedAt,
        })
        .returning({ id: accounts.id });
      accountIds.set(account.key, row.id);
      for (const legacyId of account.legacyIds) {
        accountMap.push({ legacyId, accountId: row.id });
      }
    }
    if (accountMap.length > 0) {
      await tx.insert(legacyAccountMap).values(accountMap);
    }

    // Key of a category in the plan → its new ID; a built-in category by its role.
    const categoryIds = new Map<PlanCategoryKey, CategoryId>();
    const categoryMap: {
      legacyId: LegacyCategoryId;
      categoryId: CategoryId;
      label: string | null;
    }[] = [];
    const insertCategory = async (
      category: NewCategory,
      parentId: CategoryId | null,
    ): Promise<CategoryId> => {
      const [row] = await tx
        .insert(categories)
        .values({
          parentId,
          name: category.name,
          kind: category.kind,
          type: category.type,
          position: category.position,
          createdAt: category.createdAt,
          updatedAt: category.updatedAt,
        })
        .returning({ id: categories.id });
      categoryIds.set(category.key, row.id);
      for (const legacyId of category.legacyIds) {
        categoryMap.push({ legacyId, categoryId: row.id, label: null });
      }
      return row.id;
    };

    // The built-in category the layout file places goes to its place, which
    // the roots of the plan leave free; the others go after the roots. First
    // out of the way of every position either side takes.
    const firstAfterRoots =
      Math.max(
        plan.rootCategories.reduce((last, root) => Math.max(last, root.position), -1),
        placedBuiltin === undefined || placed === null ? -1 : placed.position,
      ) + 1;
    let nextAfterRoots = firstAfterRoots;
    const builtinCategories = builtins.map((builtin) => ({
      id: builtin.id,
      name: nameOf(builtin),
      position:
        builtin === placedBuiltin && placed !== null ? placed.position : nextAfterRoots++,
      renamedFrom: nameOf(builtin) === builtin.name ? null : builtin.name,
    }));
    builtinCategories.sort((a, b) => a.position - b.position);
    const outOfTheWay =
      firstAfterRoots +
      builtins.length +
      builtins.reduce((last, builtin) => Math.max(last, builtin.position), 0) +
      1;
    for (const [index, builtin] of builtinCategories.entries()) {
      await tx
        .update(categories)
        .set({ position: outOfTheWay + index })
        .where(eq(categories.id, builtin.id));
    }
    for (const builtin of builtinCategories) {
      await tx
        .update(categories)
        .set({
          position: builtin.position,
          ...(builtin.renamedFrom === null ? {} : { name: builtin.name, updatedAt: sql`now()` }),
        })
        .where(eq(categories.id, builtin.id));
    }
    if (placed !== null && placedBuiltin !== undefined) {
      categoryIds.set(placed.role, placedBuiltin.id);
      for (const subcategory of placed.gathered) {
        for (const legacyId of subcategory.legacyIds) {
          categoryMap.push({ legacyId, categoryId: placedBuiltin.id, label: subcategory.label });
        }
      }
    }

    for (const root of plan.rootCategories) {
      await insertCategory(root, null);
    }
    for (const subcategory of plan.subcategories) {
      const parentId = categoryIds.get(subcategory.parentKey);
      if (parentId === undefined) {
        throw new Error(`Subcategory ${subcategory.key} refers to an unknown root category.`);
      }
      await insertCategory(subcategory, parentId);
    }
    if (categoryMap.length > 0) {
      await tx.insert(legacyCategoryMap).values(categoryMap);
    }

    // One at a time, so the IDs grow in the order of the plan.
    const transactionMap: { legacyId: LegacyTransactionId; transactionId: TransactionId }[] = [];
    for (const transaction of plan.transactions) {
      const [row] = await tx
        .insert(transactions)
        .values({
          accountId: lookup(accountIds, transaction.accountKey, "account"),
          bookingDate: transaction.bookingDate,
          operationDate: transaction.operationDate,
          amountMinor: transaction.amountMinor,
          description: transaction.description,
          reportingScopeOverride: transaction.reportingScopeOverride,
          comment: transaction.comment,
          counterpartyName: plan.counterparties.get(transaction.legacyId) ?? null,
          origin: "legacy_migration",
          createdAt: transaction.createdAt,
          updatedAt: transaction.updatedAt,
        })
        .returning({ id: transactions.id });
      transactionMap.push({ legacyId: transaction.legacyId, transactionId: row.id });
    }

    for (const batch of batches(transactionMap)) {
      await tx.insert(legacyTransactionMap).values(batch);
    }

    const sources = plan.transactions.map((transaction, index) => ({
      transactionId: transactionMap[index].transactionId,
      ...transaction.source,
    }));
    for (const batch of batches(sources)) {
      await tx.insert(legacyTransactionSources).values(batch);
    }

    const parts = plan.transactions.flatMap((transaction, index) =>
      transaction.parts.map((part) => ({
        transactionId: transactionMap[index].transactionId,
        categoryId: lookup(categoryIds, part.categoryKey, "category"),
        amountMinor: part.amountMinor,
        label: part.label,
        reportingClass: part.reportingClass,
        approved: part.approved,
        createdAt: part.createdAt,
        updatedAt: part.updatedAt,
      })),
    );
    for (const batch of batches(parts)) {
      await tx.insert(transactionParts).values(batch);
    }

    const results = plan.transactions.flatMap((transaction, index) =>
      transaction.classificationResults.map((result) => ({
        legacyId: result.legacyId,
        transactionId: transactionMap[index].transactionId,
        categoryId:
          result.categoryKey === null
            ? null
            : lookup(categoryIds, result.categoryKey, "category"),
        label: result.label,
        legacyRuleId: result.legacyRuleId,
        legacyRuleIds: result.legacyRuleIds,
        classifierType: result.classifierType,
        classifierVersion: result.classifierVersion,
        confidenceBps: result.confidenceBps,
        reason: result.reason,
        legacyHistoricalProposalId: result.legacyHistoricalProposalId,
        provenance: result.provenance,
        status: result.status,
        createdAt: result.createdAt,
        updatedAt: result.updatedAt,
      })),
    );
    for (const batch of batches(results)) {
      await tx.insert(legacyClassificationResults).values(batch);
    }

    // One spelling for each label of a category; counted in the entry below.
    const unified = await unifyLabelSpellings(tx, { history: { kind: "none" } });

    // The row from the bank first, the row from the spreadsheet second.
    const transactionIds = new Map(
      transactionMap.map((row) => [row.legacyId, row.transactionId] as const),
    );
    const pairs = plan.duplicates.map((pair) => ({
      firstTransactionId: lookup(transactionIds, pair.bankLegacyId, "transaction"),
      secondTransactionId: lookup(transactionIds, pair.sheetLegacyId, "transaction"),
      dayDifference: pair.dayDifference,
    }));
    for (const batch of batches(pairs)) {
      await tx.insert(possibleDuplicates).values(batch);
    }

    // The opening balances, moved over, with the old snapshots they were made from.
    const balanceRows = plan.openingBalances.map((balance) => ({
      accountId: lookup(accountIds, balance.accountKey, "account"),
      monthStart: balance.monthStart,
      amountMinor: balance.amountMinor,
      source: "migrated" as const,
    }));
    for (const batch of batches(balanceRows)) {
      await tx.insert(openingBalances).values(batch);
    }
    const balanceSources = plan.openingBalances.flatMap((balance, index) =>
      balance.sources.map((source) => ({
        ...source,
        accountId: balanceRows[index].accountId,
        monthStart: balance.monthStart,
      })),
    );
    for (const batch of batches(balanceSources)) {
      await tx.insert(legacyOpeningBalanceSources).values(batch);
    }
    // Moved over as kept: each remembers the balance computed for its month
    // now; null for the first balance of an account, which has none.
    if (balanceRows.length > 0) {
      await tx
        .update(openingBalances)
        .set({ keptComputedMinor: sql`chain.computed_minor::bigint` })
        .from(sql`${storedOpeningBalanceChain()} AS chain`)
        .where(sql`chain.id = ${openingBalances.id}`);
    }

    // The budgets, after the labels of the parts got one spelling, so the
    // label of an item takes the spelling of its category. One at a time, so
    // the IDs grow in the order of the plan.
    const spellings = new Map<string, string>();
    const spelled = async (categoryId: CategoryId, label: string): Promise<string> => {
      const key = `${categoryId}\u0000${labelKey(label)}`;
      const known = spellings.get(key);
      if (known !== undefined) {
        return known;
      }
      const spelling = await canonicalLabel(tx, { categoryId, label });
      spellings.set(key, spelling);
      return spelling;
    };
    const itemSources: (NewBudgetItemSource & { budgetItemId: BudgetItemId })[] = [];
    let budgetItemCount = 0;
    let plannedRefundCount = 0;
    for (const budget of plan.budgets) {
      const [budgetRow] = await tx
        .insert(budgets)
        .values({
          month: budget.month,
          currency: budget.currency,
          createdAt: budget.createdAt,
          updatedAt: budget.updatedAt,
        })
        .returning({ id: budgets.id });
      await tx.insert(legacyBudgetMap).values({ legacyId: budget.legacyId, budgetId: budgetRow.id });
      for (const item of budget.items) {
        const categoryId = lookup(categoryIds, item.categoryKey, "category");
        const [itemRow] = await tx
          .insert(budgetItems)
          .values({
            budgetId: budgetRow.id,
            categoryId,
            label: item.label === null ? null : await spelled(categoryId, item.label),
            plannedAmountMinor: item.plannedAmountMinor,
            reportingClass: item.reportingClass,
            planningMethod: item.planningMethod,
            lookbackMonths: item.lookbackMonths,
            note: item.note,
            createdAt: item.createdAt,
            updatedAt: item.updatedAt,
          })
          .returning({ id: budgetItems.id });
        itemSources.push({ budgetItemId: itemRow.id, ...item.source });
        budgetItemCount += 1;
        if (item.source.plannedRefund) {
          plannedRefundCount += 1;
        }
      }
    }
    for (const batch of batches(itemSources)) {
      await tx.insert(legacyBudgetItems).values(batch);
    }

    // The recurring series as fixed items, after the budgets, one at a time
    // so the IDs grow in the order of the plan.
    const fixedItemIds = new Map<LegacyRecurringExpenseId, FixedPlanItemId>();
    const frozenTerms = new Map<
      LegacyRecurringExpenseId,
      Omit<typeof fixedPlanMatches.$inferInsert, "itemId" | "dueDate" | "transactionId">
    >();
    for (const item of plan.fixedItems) {
      const [itemRow] = await tx
        .insert(fixedPlanItems)
        .values({
          name: item.name,
          direction: item.direction,
          currency: item.currency,
          frequency: item.frequency,
          interval: item.interval,
          startDate: item.startDate,
          endDate: item.endDate,
          note: item.note,
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
        })
        .returning({ id: fixedPlanItems.id });
      const categoryId = lookup(categoryIds, item.terms.categoryKey, "category");
      const label = item.terms.label === null ? null : await spelled(categoryId, item.terms.label);
      await tx.insert(fixedPlanItemTerms).values({
        itemId: itemRow.id,
        effectiveFrom: item.terms.effectiveFrom,
        amountMinor: item.terms.amountMinor,
        categoryId,
        label,
        reportingClass: item.terms.reportingClass,
        accountId:
          item.terms.accountKey === null
            ? null
            : lookup(accountIds, item.terms.accountKey, "account"),
      });
      await tx.insert(legacyFixedPlanItemMap).values({ legacyId: item.legacyId, itemId: itemRow.id });
      fixedItemIds.set(item.legacyId, itemRow.id);
      frozenTerms.set(item.legacyId, {
        resolvedAmountMinor: item.terms.amountMinor,
        resolvedCategoryId: categoryId,
        resolvedLabel: label,
        resolvedReportingClass: item.terms.reportingClass,
      });
    }

    // Their occurrences before the month of the migration: a matched one
    // freezes the terms of its item, as a match the user confirms does, and a
    // skipped one is stored skipped, so neither is overdue.
    const { matches, skipped } = plan.pastOccurrences;
    const occurrenceRows = [
      ...matches.map((match) => ({
        itemId: lookup(fixedItemIds, match.itemLegacyId, "fixed item"),
        dueDate: match.dueDate,
        skipped: false,
      })),
      ...skipped.map((skip) => ({
        itemId: lookup(fixedItemIds, skip.itemLegacyId, "fixed item"),
        dueDate: skip.dueDate,
        skipped: true,
      })),
    ];
    for (const batch of batches(occurrenceRows)) {
      await tx.insert(fixedPlanOccurrences).values(batch);
    }
    const matchRows = matches.map((match) => ({
      itemId: lookup(fixedItemIds, match.itemLegacyId, "fixed item"),
      dueDate: match.dueDate,
      transactionId: lookup(transactionIds, match.transactionLegacyId, "transaction"),
      ...lookup(frozenTerms, match.itemLegacyId, "fixed item"),
    }));
    for (const batch of batches(matchRows)) {
      await tx.insert(fixedPlanMatches).values(batch);
    }

    // The classification rules, after the fixed items, one at a time so the
    // IDs grow in the order of the plan.
    const ruleMap: { legacyId: LegacyClassificationRuleId; ruleId: ClassificationRuleId }[] = [];
    for (const rule of plan.rules) {
      const categoryId = lookup(categoryIds, rule.categoryKey, "category");
      const [ruleRow] = await tx
        .insert(classificationRules)
        .values({
          kind: rule.kind,
          pattern: rule.pattern,
          counterpartyName: rule.counterpartyName,
          categoryId,
          label: rule.label === null ? null : await spelled(categoryId, rule.label),
          reportingClass: rule.reportingClass,
          priority: rule.priority,
          direction: rule.direction,
          accountId: rule.accountKey === null ? null : lookup(accountIds, rule.accountKey, "account"),
          origin: "legacy",
          usageCount: rule.usageCount,
          lastUsedAt: rule.lastUsedAt,
          deletedAt: rule.deletedAt,
          createdAt: rule.createdAt,
          updatedAt: rule.updatedAt,
        })
        .returning({ id: classificationRules.id });
      ruleMap.push({ legacyId: rule.legacyId, ruleId: ruleRow.id });
    }
    for (const batch of batches(ruleMap)) {
      await tx.insert(legacyClassificationRuleMap).values(batch);
    }

    // The same counts as the report: categories are the roots and the subcategories.
    await appendHistoryEntry(tx, {
      kind: "legacy_data_migrated",
      source: "migration",
      transactionId: null,
      details: {
        accounts: plan.accounts.length,
        categories: plan.rootCategories.length + plan.subcategories.length,
        transactions: plan.transactions.length,
        labelSpellingsUnified: unified.labels,
        people: people.create.length,
        builtinRenamed: builtinCategories.some((builtin) => builtin.renamedFrom !== null),
        openingBalances: plan.openingBalances.length,
        budgets: plan.budgets.length,
        budgetItems: budgetItemCount,
        plannedRefunds: plannedRefundCount,
        fixedItems: plan.fixedItems.length,
        skippedOccurrences: plan.skippedOccurrences,
        pastOccurrencesMatched: matches.length,
        pastOccurrencesSkipped: skipped.length,
        rules: plan.rules.length,
        rulesDeleted: plan.rules.filter((rule) => rule.deletedAt !== null).length,
        ruleLabelsDropped: plan.ruleLabelsDropped,
        counterparties: plan.counterparties.size,
      },
    });
    return {
      people: people.report,
      builtinCategories: builtinCategories.map(({ name, position, renamedFrom }) => ({
        name,
        position,
        renamedFrom,
      })),
      labelSpellingsUnified: unified.labels,
    };
  });
}
