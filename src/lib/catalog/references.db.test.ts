import { asc, getTableName, sql, TransactionRollbackError } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { joinBudgetItemLabels } from "@/lib/budget/catalog-write";
import { countReferences } from "@/lib/catalog/queries";
import { repointReferences } from "@/lib/catalog/reference-write";
import {
  ACCOUNT_REFERENCES,
  CATEGORY_REFERENCES,
  LABEL_REFERENCES,
  PERSON_REFERENCES,
  type RecordReference,
} from "@/lib/catalog/references";
import {
  accounts,
  bankConnectionAccounts,
  bankHeldRecords,
  chatProposals,
  classificationRules,
  fixedPlanItemTerms,
  legacyAccountMap,
  legacyCategoryMap,
  legacyOpeningBalanceSources,
  openingBalances,
  transactionBankSources,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertPerson, insertRootCategory } from "@/lib/db/test-rows";
import type { DbTransaction } from "@/lib/db/transaction";
import { LegacyAccountIdSchema, LegacyCategoryIdSchema } from "@/lib/ids";

// The registry of references against the foreign keys of the database: every
// foreign key that points at a person, an account or a category is listed,
// with its rule, and every listed column is such a foreign key. A merge and
// the check that a record is in use read the registry only, so a foreign key
// missing from it would be left pointing at a merged record, which the delete
// of that record then refuses with a database error.

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

type Handle = typeof db | DbTransaction;

/** Every column of the public schema that is a foreign key to `table`, as "table.column". */
async function foreignKeysTo(handle: Handle, table: string): Promise<string[]> {
  const result = await handle.execute<{ reference: string }>(sql`
    SELECT referencing.relname || '.' || attribute.attname AS reference
    FROM pg_constraint AS fk
    JOIN pg_class AS referencing ON referencing.oid = fk.conrelid
    JOIN pg_class AS referenced ON referenced.oid = fk.confrelid
    JOIN pg_namespace AS namespace ON namespace.oid = referenced.relnamespace
    JOIN unnest(fk.conkey) AS key(attnum) ON true
    JOIN pg_attribute AS attribute
      ON attribute.attrelid = fk.conrelid AND attribute.attnum = key.attnum
    WHERE fk.contype = 'f'
      AND namespace.nspname = 'public'
      AND referenced.relname = ${table}
    ORDER BY 1
  `);
  return result.rows.map((row) => row.reference);
}

/** The columns of a list of the registry, as "table.column". */
function registered(references: readonly RecordReference[]): string[] {
  return references.map(({ column }) => `${getTableName(column.table)}.${column.name}`).sort();
}

/**
 * How the registry list for `table` differs from the foreign keys of the
 * database: the foreign keys missing from it, and the columns listed that are
 * no foreign key to `table`.
 */
async function registryProblems(
  handle: Handle,
  table: string,
  references: readonly RecordReference[],
): Promise<{ unregistered: string[]; notForeignKeys: string[] }> {
  const keys = await foreignKeysTo(handle, table);
  const listed = registered(references);
  return {
    unregistered: keys.filter((key) => !listed.includes(key)),
    notForeignKeys: listed.filter((column) => !keys.includes(column)),
  };
}

describe("the registry of references", () => {
  it("lists every foreign key to accounts, and nothing else", async () => {
    expect(await registryProblems(db, "accounts", ACCOUNT_REFERENCES)).toEqual({
      unregistered: [],
      notForeignKeys: [],
    });
  });

  it("lists every foreign key to persons, and nothing else", async () => {
    expect(await registryProblems(db, "persons", PERSON_REFERENCES)).toEqual({
      unregistered: [],
      notForeignKeys: [],
    });
  });

  it("lists every foreign key to categories, and nothing else", async () => {
    expect(await registryProblems(db, "categories", CATEGORY_REFERENCES)).toEqual({
      unregistered: [],
      notForeignKeys: [],
    });
  });

  it("names a new foreign key to accounts that is not registered", async () => {
    const rolledBack = db.transaction(async (tx) => {
      await tx.execute(sql`
        CREATE TABLE registry_test_rows (
          id uuid PRIMARY KEY DEFAULT uuidv7(),
          account_id uuid NOT NULL REFERENCES accounts (id) ON DELETE RESTRICT
        )
      `);
      expect(await registryProblems(tx, "accounts", ACCOUNT_REFERENCES)).toEqual({
        unregistered: ["registry_test_rows.account_id"],
        notForeignKeys: [],
      });
      // The table is never kept.
      tx.rollback();
    });
    await expect(rolledBack).rejects.toThrow(TransactionRollbackError);
    expect(await foreignKeysTo(db, "accounts")).not.toContain("registry_test_rows.account_id");
  });
});

describe("repointReferences", () => {
  it("moves every row of a repointed column from the source to the target, and counts them", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    await db.insert(transactions).values([
      { accountId: source, bookingDate: "2026-03-01", amountMinor: -100n, origin: "legacy_migration" },
      { accountId: source, bookingDate: "2026-03-02", amountMinor: -200n, origin: "legacy_migration" },
      { accountId: target, bookingDate: "2026-03-03", amountMinor: -300n, origin: "legacy_migration" },
    ]);
    await db.insert(legacyAccountMap).values({
      legacyId: LegacyAccountIdSchema.parse("01900000-0000-7000-8000-00000000b001"),
      accountId: source,
    });

    const repointed = await db.transaction((tx) =>
      repointReferences(tx, ACCOUNT_REFERENCES, { sourceId: source, targetId: target }),
    );
    expect(repointed).toEqual([
      { column: transactions.accountId, rows: 2 },
      { column: legacyAccountMap.accountId, rows: 1 },
      { column: openingBalances.accountId, rows: 0 },
      { column: legacyOpeningBalanceSources.accountId, rows: 0 },
      { column: bankConnectionAccounts.accountId, rows: 0 },
      { column: transactionBankSources.dedupeAccountId, rows: 0 },
      { column: bankHeldRecords.accountId, rows: 0 },
      { column: fixedPlanItemTerms.accountId, rows: 0 },
      { column: classificationRules.accountId, rows: 0 },
    ]);
    const onSource = await db.execute<{ rows: number }>(sql`
      SELECT (SELECT count(*) FROM ${transactions} WHERE ${transactions.accountId} = ${source})
        + (SELECT count(*) FROM ${legacyAccountMap} WHERE ${legacyAccountMap.accountId} = ${source})
        AS rows
    `);
    expect(Number(onSource.rows[0].rows)).toBe(0);
  });

  it("merges a custom column with the function of its area", async () => {
    const source = await insertAccount(db, { name: "bank 1" });
    const target = await insertAccount(db, { name: "bank 2" });
    const calls: unknown[] = [];
    const custom: RecordReference = {
      column: transactions.accountId,
      rule: "custom",
      merge: async (_tx, records) => {
        calls.push(records);
        return 7;
      },
    };

    expect(
      await db.transaction((tx) =>
        repointReferences(tx, [custom], { sourceId: source, targetId: target }),
      ),
    ).toEqual([{ column: transactions.accountId, rows: 7 }]);
    expect(calls).toEqual([{ sourceId: source, targetId: target }]);
  });

  it("stops at a row of a column whose rule blocks a delete, naming the column", async () => {
    const person = await insertPerson(db, "osoba A");
    const other = await insertPerson(db, "osoba B");
    await insertAccount(db, { personId: person });

    await expect(
      db.transaction((tx) =>
        repointReferences(tx, PERSON_REFERENCES, { sourceId: person, targetId: other }),
      ),
    ).rejects.toThrow("Rows of accounts.person_id point at the record and are not moved by a merge.");
    // Nothing points at the other person, so nothing stops a merge from it.
    expect(
      await db.transaction((tx) =>
        repointReferences(tx, PERSON_REFERENCES, { sourceId: other, targetId: person }),
      ),
    ).toEqual([
      { column: accounts.personId, rows: 0 },
      { column: transactions.personOverrideId, rows: 0 },
    ]);
  });

  it("gives the rows of a column of labels like the parts the label the merge gives each label", async () => {
    const source = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const target = await insertRootCategory(db, {
      name: "Kategoria B",
      kind: "expense",
      type: "labeled",
    });
    const legacyId = (n: number) =>
      LegacyCategoryIdSchema.parse(`01900000-0000-7000-8000-00000000c${String(n).padStart(3, "0")}`);
    await db.insert(legacyCategoryMap).values([
      { legacyId: legacyId(1), categoryId: source, label: null },
      { legacyId: legacyId(2), categoryId: source, label: "etykieta 1" },
      { legacyId: legacyId(3), categoryId: source, label: "Etykieta 2" },
    ]);
    const likeParts: RecordReference = {
      column: legacyCategoryMap.categoryId,
      rule: "repoint-label",
      labelColumn: legacyCategoryMap.label,
      labels: "like-parts",
    };
    const labelOf = (label: string | null) =>
      label === null ? "Kategoria A" : label === "etykieta 1" ? "Etykieta 1" : label;

    expect(
      await db.transaction((tx) =>
        repointReferences(tx, [likeParts], {
          sourceId: source,
          targetId: target,
          // Not for a column like the parts.
          relabels: [{ from: "Etykieta 2", to: "Etykieta 3" }],
          labelOf,
        }),
      ),
    ).toEqual([{ column: legacyCategoryMap.categoryId, rows: 3 }]);
    const rows = await db
      .select({
        legacyId: legacyCategoryMap.legacyId,
        categoryId: legacyCategoryMap.categoryId,
        label: legacyCategoryMap.label,
      })
      .from(legacyCategoryMap)
      .orderBy(asc(legacyCategoryMap.legacyId));
    expect(rows).toEqual([
      { legacyId: legacyId(1), categoryId: target, label: "Kategoria A" },
      { legacyId: legacyId(2), categoryId: target, label: "Etykieta 1" },
      { legacyId: legacyId(3), categoryId: target, label: "Etykieta 2" },
    ]);
  });
});

describe("the registry of labels", () => {
  it("lists the label of a budget item, with the join that sums items", () => {
    const listed = LABEL_REFERENCES.map((reference) => ({
      column: `${getTableName(reference.table)}.${reference.column.name}`,
      category: reference.categoryColumn.name,
      join: reference.join,
    }));
    expect(listed).toContainEqual({
      column: "budget_items.label",
      category: "category_id",
      join: joinBudgetItemLabels,
    });
  });

  it("lists the label of a term of a fixed item, without a join", () => {
    const listed = LABEL_REFERENCES.map((reference) => ({
      column: `${getTableName(reference.table)}.${reference.column.name}`,
      category: reference.categoryColumn.name,
      join: reference.join,
    }));
    expect(listed).toContainEqual({
      column: "fixed_plan_item_terms.label",
      category: "category_id",
      join: undefined,
    });
  });

  it("lists the label frozen in a match of an occurrence, without a join", () => {
    const listed = LABEL_REFERENCES.map((reference) => ({
      column: `${getTableName(reference.table)}.${reference.column.name}`,
      category: reference.categoryColumn.name,
      join: reference.join,
    }));
    expect(listed).toContainEqual({
      column: "fixed_plan_matches.resolved_label",
      category: "resolved_category_id",
      join: undefined,
    });
  });
});

describe("the proposals of the chat in the registries", () => {
  it("list the label of a proposal, without a join and without following the labels on or off", () => {
    const listed = LABEL_REFERENCES.map((reference) => ({
      column: `${getTableName(reference.table)}.${reference.column.name}`,
      category: reference.categoryColumn.name,
      join: reference.join,
      toggle: reference.toggle,
    }));
    expect(listed).toContainEqual({
      column: "chat_proposals.label",
      category: "category_id",
      join: undefined,
      toggle: undefined,
    });
  });

  it("move a proposal with its category like the parts, and count only a pending one as use", async () => {
    const proposal = CATEGORY_REFERENCES.find(
      ({ column }) => getTableName(column.table) === "chat_proposals",
    );
    expect(proposal).toMatchObject({ rule: "repoint-label", labels: "like-parts" });
    expect(proposal?.rule === "repoint-label" ? proposal.labelColumn.name : null).toBe("label");

    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const finished = { categoryId: category, modelName: "model 1", itemCount: 1 };
    await db.insert(chatProposals).values([
      { ...finished, status: "rejected", decidedAt: new Date("2026-03-01T10:00:00Z") },
      { ...finished, status: "applied", decidedAt: new Date("2026-03-02T10:00:00Z") },
      { ...finished, status: "superseded", decidedAt: new Date("2026-03-03T10:00:00Z") },
    ]);
    expect(await countReferences(db, CATEGORY_REFERENCES, category)).toBe(0);

    await db.insert(chatProposals).values({ ...finished, status: "pending" });
    expect(await countReferences(db, CATEGORY_REFERENCES, category)).toBe(1);
  });
});

describe("the registries of fixed items of the plan", () => {
  it("move the terms with their account, and with their category like the parts", () => {
    const account = ACCOUNT_REFERENCES.find(
      ({ column }) => getTableName(column.table) === "fixed_plan_item_terms",
    );
    expect(account).toMatchObject({ rule: "repoint" });
    expect(account?.column.name).toBe("account_id");
    const category = CATEGORY_REFERENCES.find(
      ({ column }) => getTableName(column.table) === "fixed_plan_item_terms",
    );
    expect(category).toMatchObject({ rule: "repoint-label", labels: "like-parts" });
    expect(category?.column.name).toBe("category_id");
  });

  it("move a frozen match with its category like the parts", () => {
    const match = CATEGORY_REFERENCES.find(
      ({ column }) => getTableName(column.table) === "fixed_plan_matches",
    );
    expect(match).toMatchObject({ rule: "repoint-label", labels: "like-parts" });
    expect(match?.column.name).toBe("resolved_category_id");
    expect(match?.rule === "repoint-label" ? match.labelColumn.name : null).toBe("resolved_label");
  });
});
