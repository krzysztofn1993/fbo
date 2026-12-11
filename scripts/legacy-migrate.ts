// Moves the active accounts, all categories, all transactions, the balance
// snapshots and the budgets of the old version into the empty tables of the new one, once,
// marks the pairs of possible duplicates among the transactions, and prints a
// summary: the names of the renamed and merged accounts, of the people created
// or found in the database and the person of each account, of the renamed,
// merged, labeled and appended categories and any layout file warnings (with
// the accounts the layout file gives no person and the people it gives no
// account), the built-in categories of the database with their positions among
// the roots and any new name the layout file gives them, the old subcategories
// the file gathers into the built-in refunds as labels, as counts only, the
// transactions as counts only (no descriptions or amounts), the opening
// balances of the accounts as counts and months only (with the merged accounts
// whose balance in a month was skipped because only some of their old accounts
// had one, by name and months, never an amount), the budgets as counts only (no
// labels, notes or amounts), the fixed items and their occurrences as counts
// only, the classification rules and the transactions given the name of their
// other party as counts only (no patterns or names), the number of labels given
// one spelling in their category, and a last line saying that the migration's
// entry was recorded in the history of decisions.
//
// Needs DATABASE_URL (the new database), LEGACY_DATABASE_URL (a separate
// database restored from the old version's dump) and
// LEGACY_CATEGORY_LAYOUT_FILE (the category layout file, kept outside the
// repository). Exits with 0 after a migration and with a non-zero code and a
// message on stderr when it refuses, when the data or the layout file break a
// rule, or when a file or a connection fails; in every such case nothing is
// written.
//
// Run by plain `node` (type stripping): erasable syntax and relative imports
// with the `.ts` extension only.

import { readDatabaseUrl } from "../src/lib/db/config.ts";
import { NonBlankSchema } from "../src/lib/env.ts";
import { type MigrationReport, runLegacyMigration } from "../src/lib/legacy/migrate.ts";

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function list(title: string, items: readonly string[]): string[] {
  return items.length === 0 ? [`${title}: none`] : [`${title}:`, ...items.map((item) => `  - ${item}`)];
}

/** `name count` pairs of a count per value, joined by commas. */
function counts(byValue: Readonly<Record<string, number>>): string {
  return Object.entries(byValue)
    .map(([value, count]) => `${value} ${count}`)
    .join(", ");
}

function formatTransactions(report: MigrationReport["transactions"]): string[] {
  const pairs = report.possibleDuplicates;
  const months = Object.keys(pairs.byMonth).length === 0 ? "none" : counts(pairs.byMonth);
  return [
    `Transactions: ${report.transactions} migrated (by source: ${counts(report.bySource)})`,
    `Transaction parts: ${report.parts}`,
    `Classification states: ${counts(report.byState)}`,
    `Part labels: ${report.labelsKept} kept in labeled categories, ` +
      `${report.labelsDropped} dropped outside them`,
    `Notes: ${report.commentsMoved} moved into the comment of their transaction, ` +
      `${report.blankNotesSkipped} blank ones left out`,
    `Old classification results: ${report.classificationResults} ` +
      `(by status: ${counts(report.resultsByStatus)})`,
    `Possible duplicate pairs (bank row ~ spreadsheet row): ${pairs.pairs} ` +
      `(0 days without a competitor ${pairs.sameDayWithoutCompetitor}, ` +
      `1-3 days without a competitor ${pairs.nearDateWithoutCompetitor}, ` +
      `with a competitor ${pairs.withCompetitor})`,
    `Possible duplicate pairs by month of the bank booking date: ${months}`,
  ];
}

function formatBalances(report: MigrationReport["balances"]): string[] {
  const months =
    report.months === null ? "" : ` (${report.months.from} to ${report.months.to})`;
  return [
    `Opening balances: ${report.migrated} migrated on ${report.accounts} accounts${months}, ` +
      "kept with the balance computed now",
    ...list(
      "Opening balances skipped because only some old accounts of a merged account had one",
      report.skippedPartialMerges.map((entry) => `${entry.account}: ${entry.months.join(", ")}`),
    ),
  ];
}

function formatBudgets(report: MigrationReport["budgets"]): string[] {
  return [
    `Budgets: ${report.budgets} migrated with ${report.items} items`,
    `Budget items: ${report.gatheredLabels} of gathered subcategories with the label of the ` +
      `layout file, ${report.labelsDropped} labels dropped outside labeled categories`,
    `Planned refunds (negative expense items moved to the built-in refunds as income): ` +
      `${report.plannedRefunds} in ${report.plannedRefundBudgets} budgets`,
  ];
}

function formatFixedItems(report: MigrationReport["fixedItems"]): string[] {
  return [
    `Fixed items: ${report.fixedItems} migrated from recurring series, ` +
      `${report.labelsDropped} labels dropped outside labeled categories`,
    `Occurrences of the series checked and left out (worked out from the fixed items): ` +
      `${report.skippedOccurrences}`,
    `Occurrences of the fixed items before the month of the migration: ` +
      `${report.pastOccurrencesMatched} matched to the one transaction that paid each in full, ` +
      `${report.pastOccurrencesSkipped} skipped`,
  ];
}

function formatRules(report: MigrationReport["rules"]): string[] {
  return [
    `Classification rules: ${report.rules} migrated (${report.active} active, ` +
      `${report.deleted} deleted as not active or not approved), ` +
      `${report.counterpartyRules} on the other party, ${report.labeled} with a label, ` +
      `${report.labelsDropped} labels dropped outside labeled categories`,
    `Transactions given the name of their old merchant as the other party: ${report.counterparties}`,
  ];
}

function formatPeople(report: MigrationReport["people"]): string[] {
  return [
    ...list("People created", report.created),
    ...list("People of the layout file the database already had", report.reused),
    ...list(
      "Person of each account from the layout file",
      report.assigned.map((entry) => `${entry.account} -> ${entry.person}`),
    ),
  ];
}

/** The warnings about people, which join those of the layout file. */
function peopleWarnings(report: MigrationReport["people"]): string[] {
  return [
    ...report.defaulted.map(
      (entry) =>
        `Account "${entry.account}" has no person in the layout file, so it got "${entry.person}".`,
    ),
    ...report.unused.map((name) => `Person "${name}" of the layout file has no account.`),
  ];
}

function formatReport(report: MigrationReport): string {
  const lines = [
    "Accounts, categories, transactions, opening balances, budgets, fixed items and " +
      "classification rules migrated.",
    `Accounts: ${report.accountsMigrated} migrated, ${report.accountsSkipped} inactive skipped`,
    `Categories: ${report.rootCategories} root, ${report.subcategories} subcategories`,
    `Legacy map rows: ${report.accountMapRows} accounts, ${report.categoryMapRows} categories`,
    ...list(
      "Renamed accounts",
      report.renamedAccounts.map((rename) => `${rename.from} -> ${rename.to}`),
    ),
    ...list(
      "Merged accounts",
      report.mergedAccounts.map((merge) => `${merge.name} (${merge.oldAccountCount} old accounts)`),
    ),
    ...formatPeople(report.people),
    ...list(
      "Merged groups",
      report.mergedGroups.map(
        (group) =>
          `${group.parentName === null ? "" : `${group.parentName} / `}${group.name} ` +
          `(${group.rowCount} old rows)`,
      ),
    ),
    ...list("Labeled categories", report.labeledCategories),
    ...list(
      "Built-in categories",
      report.builtinCategories.map(
        (builtin) =>
          `${builtin.name} (position ${builtin.position}` +
          `${builtin.renamedFrom === null ? "" : `, renamed from ${builtin.renamedFrom}`})`,
      ),
    ),
    "Old subcategories gathered into a built-in category as labels: " +
      `${report.gatheredSubcategories} (${report.gatheredLabels} labels, ` +
      `${report.transactions.gatheredParts} parts, ` +
      `${report.transactions.gatheredLabelsReplaced} labels of their own replaced)`,
    ...list(
      "Renamed",
      report.renamedCategories.map((rename) => `${rename.from} -> ${rename.to}`),
    ),
    ...list(
      "Subcategories without a layout entry, placed last",
      report.appendedSubcategories.map((entry) => `${entry.parentName} / ${entry.name}`),
    ),
    ...list("Layout file warnings", [...report.layoutWarnings, ...peopleWarnings(report.people)]),
    ...formatTransactions(report.transactions),
    ...formatBalances(report.balances),
    ...formatBudgets(report.budgets),
    ...formatFixedItems(report.fixedItems),
    ...formatRules(report.rules),
    `Labels given one spelling in their category: ${report.labelSpellingsUnified}`,
    "The migration was recorded as one entry in the history of decisions (/history).",
  ];
  return `${lines.join("\n")}\n`;
}

async function main(): Promise<void> {
  const problems: string[] = [];
  const newDatabase = readDatabaseUrl("DATABASE_URL");
  if (!newDatabase.ok) {
    problems.push(newDatabase.problem);
  }
  const legacyDatabase = readDatabaseUrl("LEGACY_DATABASE_URL");
  if (!legacyDatabase.ok) {
    problems.push(legacyDatabase.problem);
  }
  const layoutFile = NonBlankSchema.safeParse(process.env.LEGACY_CATEGORY_LAYOUT_FILE);
  if (!layoutFile.success) {
    problems.push("LEGACY_CATEGORY_LAYOUT_FILE is not set.");
  }
  if (!newDatabase.ok || !legacyDatabase.ok || !layoutFile.success) {
    fail(`Cannot migrate from the old version:\n${problems.join("\n")}`);
  }

  const outcome = await runLegacyMigration({
    newDatabaseUrl: newDatabase.url,
    legacyDatabaseUrl: legacyDatabase.url,
    layoutFile: layoutFile.data,
    now: new Date(),
  });
  switch (outcome.status) {
    case "migrated":
      process.stdout.write(formatReport(outcome.report));
      return;
    case "refused":
      return fail(`Refused: ${outcome.message}`);
    case "invalid":
      return fail(
        "Nothing was migrated; fix these problems and run again:\n" +
          outcome.problems.map((problem) => `  - ${problem}`).join("\n"),
      );
    case "failed":
      return fail(`Nothing was migrated: ${outcome.message}`);
  }
}

await main();
