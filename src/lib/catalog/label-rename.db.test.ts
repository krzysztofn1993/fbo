import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { pgTable, text, uuid } from "drizzle-orm/pg-core";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { canonicalLabel } from "@/lib/catalog/label-canonical";
import { labelKeySql } from "@/lib/catalog/label-sql";
import { renameLabel, type RenameLabelInput } from "@/lib/catalog/label-write";
import { labelKey } from "@/lib/catalog/labels";
import { previewLabelRename } from "@/lib/catalog/queries";
import type { LabelReference } from "@/lib/catalog/references";
import {
  historyEntries,
  legacyCategoryMap,
  legacyClassificationResults,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory } from "@/lib/db/test-rows";
import { parseHistoryDetails } from "@/lib/history/entries";
import {
  type AccountId,
  type CategoryId,
  CategoryIdSchema,
  LegacyCategoryIdSchema,
  LegacyClassificationResultIdSchema,
  type TransactionId,
} from "@/lib/ids";
import { transactionVersion } from "@/lib/transactions/approval-sql";
import { LABEL_MAX_LENGTH } from "@/lib/transactions/classification-approval";
import { lockTransaction } from "@/lib/transactions/transaction-version-write";

// The registry of label columns of other areas is empty until an area with
// labels of categories exists; these tests register a column of a table of
// their own in it, with and without a function of its own for a join.
const registered = vi.hoisted(() => ({ references: [] as LabelReference[] }));
vi.mock("@/lib/catalog/references", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/catalog/references")>();
  return {
    ...original,
    get LABEL_REFERENCES() {
      return registered.references;
    },
  };
});

/** A table of another area that keeps labels of categories, made for these tests only. */
const labelTestRows = pgTable("label_reference_test_rows", {
  id: uuid("id").primaryKey().default(sql`uuidv7()`),
  categoryId: uuid("category_id").notNull(),
  label: text("label").notNull(),
});

/** The plain registration: every row of either label takes the new name. */
const plainReference: LabelReference = {
  table: labelTestRows,
  column: labelTestRows.label,
  categoryColumn: labelTestRows.categoryId,
};

/**
 * A registration with a join of its own: one row per label, so a row of the
 * label renamed that meets a row of the label joined is deleted (merged), and
 * the row left takes the new name.
 */
const joiningReference: LabelReference = {
  ...plainReference,
  join: async (tx, { categoryId, key, to }) => {
    const merged = await tx.execute(sql`
      DELETE FROM label_reference_test_rows AS renamed
      WHERE renamed.category_id = ${categoryId}
        AND ${labelKeySql(sql`renamed.label`)} = ${key}
        AND ${key} <> ${labelKey(to)}
        AND EXISTS (
          SELECT 1 FROM label_reference_test_rows AS joined
          WHERE joined.category_id = renamed.category_id
            AND ${labelKeySql(sql`joined.label`)} = ${labelKey(to)}
        )`);
    const updated = await tx.execute(sql`
      UPDATE label_reference_test_rows SET label = ${to}
      WHERE category_id = ${categoryId}
        AND ${labelKeySql(sql`label`)} IN (${key}, ${labelKey(to)})
        AND label <> ${to}`);
    return { updated: updated.rowCount ?? 0, merged: merged.rowCount ?? 0 };
  },
};

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 3 });
const db = drizzle({ client: pool });

beforeAll(async () => {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS label_reference_test_rows (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      category_id uuid NOT NULL,
      label text NOT NULL
    )`);
});

beforeEach(async () => {
  await truncateTables(pool);
});

afterEach(() => {
  registered.references = [];
});

afterAll(async () => {
  await db.execute(sql`DROP TABLE IF EXISTS label_reference_test_rows`);
  await pool.end();
});

/** Inserts a transaction with one part of `label` in `categoryId`. */
async function insertPart(
  accountId: AccountId,
  categoryId: CategoryId,
  label: string | null,
  approved = true,
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, amountMinor: -100n, bookingDate: "2026-03-15", origin: "legacy_migration" })
    .returning({ id: transactions.id });
  await db
    .insert(transactionParts)
    .values({ transactionId: row.id, categoryId, amountMinor: -100n, label, approved });
  return row.id;
}

async function labelOf(id: TransactionId): Promise<string | null> {
  const [row] = await db
    .select({ label: transactionParts.label })
    .from(transactionParts)
    .where(eq(transactionParts.transactionId, id));
  return row.label;
}

async function versionOf(id: TransactionId): Promise<string> {
  const [row] = await db
    .select({ version: transactionVersion })
    .from(transactions)
    .where(eq(transactions.id, id));
  return row.version;
}

async function historyOf() {
  const rows = await db.select().from(historyEntries).orderBy(asc(historyEntries.id));
  return rows.map((row) => ({
    kind: row.kind,
    source: row.source,
    transactionId: row.transactionId,
    details: parseHistoryDetails(row.kind, row.details),
  }));
}

/** A labeled category with two labels, the first in two spellings, and another category. */
async function labels() {
  const account = await insertAccount(db);
  const category = await insertRootCategory(db, {
    name: "Kategoria A",
    kind: "expense",
    type: "labeled",
  });
  const other = await insertRootCategory(db, {
    name: "Kategoria B",
    kind: "expense",
    type: "labeled",
  });
  const ids = {
    first: await insertPart(account, category, "Etykieta 1"),
    // In review: a part in any state belongs to its label.
    firstUpper: await insertPart(account, category, "ETYKIETA 1", false),
    second: await insertPart(account, category, "Etykieta 2"),
    // The same label in another category is another label.
    otherCategory: await insertPart(account, other, "Etykieta 1"),
  };
  await db.insert(legacyClassificationResults).values({
    legacyId: LegacyClassificationResultIdSchema.parse("0190a000-0000-7000-8000-0000000000f1"),
    transactionId: ids.first,
    categoryId: category,
    label: "etykieta 1",
    legacyRuleIds: [],
    classifierType: "regex_rule",
    classifierVersion: "1",
    provenance: {},
    status: "suggested",
    createdAt: new Date("2025-01-16T10:00:00Z"),
    updatedAt: new Date("2025-01-16T10:00:00Z"),
  });
  // Old categories mapped to the category with the labels, and one of the other category.
  await db.insert(legacyCategoryMap).values([
    {
      legacyId: LegacyCategoryIdSchema.parse("0190a000-0000-7000-8000-0000000000e1"),
      categoryId: category,
      label: "etykieta 1",
    },
    {
      legacyId: LegacyCategoryIdSchema.parse("0190a000-0000-7000-8000-0000000000e2"),
      categoryId: category,
      label: "Etykieta 2",
    },
    {
      legacyId: LegacyCategoryIdSchema.parse("0190a000-0000-7000-8000-0000000000e3"),
      categoryId: other,
      label: "Etykieta 1",
    },
  ]);
  return { account, category, other, ids };
}

/** The labels of the old categories mapped to `categoryId`, sorted. */
async function mapLabels(categoryId: CategoryId): Promise<(string | null)[]> {
  const rows = await db
    .select({ label: legacyCategoryMap.label })
    .from(legacyCategoryMap)
    .where(eq(legacyCategoryMap.categoryId, categoryId));
  return rows.map((row) => row.label).sort();
}

function rename(
  categoryId: CategoryId,
  fields: Partial<Omit<RenameLabelInput, "categoryId">>,
): RenameLabelInput {
  return {
    categoryId,
    fromKey: "etykieta 1",
    to: "Etykieta 3",
    expectedParts: 2,
    expectedJoinedParts: 0,
    expectedPlanRows: 0,
    expectedJoinedPlanRows: 0,
    ...fields,
  };
}

async function legacyLabels(): Promise<(string | null)[]> {
  const rows = await db
    .select({ label: legacyClassificationResults.label })
    .from(legacyClassificationResults);
  return rows.map((row) => row.label);
}

describe("renameLabel", () => {
  it("gives every part of the label in the category the new name, moves their versions and records it", async () => {
    const { category, other, ids } = await labels();
    const versions = {
      first: await versionOf(ids.first),
      second: await versionOf(ids.second),
      otherCategory: await versionOf(ids.otherCategory),
    };

    expect(await renameLabel(db, rename(category, { to: "  etykieta 3 " }))).toEqual({
      ok: true,
      parts: 2,
      joinedParts: 0,
    });

    expect(await labelOf(ids.first)).toBe("Etykieta 3");
    expect(await labelOf(ids.firstUpper)).toBe("Etykieta 3");
    expect(await labelOf(ids.second)).toBe("Etykieta 2");
    expect(await labelOf(ids.otherCategory)).toBe("Etykieta 1");
    expect(await versionOf(ids.first)).not.toBe(versions.first);
    expect(await versionOf(ids.second)).toBe(versions.second);
    expect(await versionOf(ids.otherCategory)).toBe(versions.otherCategory);
    expect(await legacyLabels()).toEqual(["Etykieta 3"]);
    expect(await mapLabels(category)).toEqual(["Etykieta 2", "Etykieta 3"]);
    expect(await mapLabels(other)).toEqual(["Etykieta 1"]);
    expect(await historyOf()).toEqual([
      {
        kind: "label_renamed",
        source: "manual",
        transactionId: null,
        details: {
          categoryId: category,
          // The spelling the list shows for the label: of two spellings with
          // a part each, the rule takes the one in upper case.
          from: "ETYKIETA 1",
          to: "Etykieta 3",
          parts: 2,
          joined: null,
          references: [],
        },
      },
    ]);
  });

  it("changes the case of a label only", async () => {
    const { category, ids } = await labels();
    const result = await renameLabel(db, rename(category, { to: "ETYKIETA 1" }));
    expect(result).toEqual({ ok: true, parts: 2, joinedParts: 0 });
    expect([await labelOf(ids.first), await labelOf(ids.firstUpper)]).toEqual([
      "ETYKIETA 1",
      "ETYKIETA 1",
    ]);
    expect((await historyOf())[0].details).toMatchObject({ to: "ETYKIETA 1", joined: null });
  });

  it("joins the label with the label its new name names, in any case", async () => {
    const { category, ids } = await labels();
    const versionSecond = await versionOf(ids.second);

    expect(
      await renameLabel(db, rename(category, { to: "etykieta 2", expectedJoinedParts: 1 })),
    ).toEqual({ ok: true, parts: 2, joinedParts: 1 });

    // Both labels take the new spelling, so the part of the joined label changes too.
    expect([
      await labelOf(ids.first),
      await labelOf(ids.firstUpper),
      await labelOf(ids.second),
    ]).toEqual(["Etykieta 2", "Etykieta 2", "Etykieta 2"]);
    expect(await mapLabels(category)).toEqual(["Etykieta 2", "Etykieta 2"]);
    expect(await versionOf(ids.second)).toBe(versionSecond);
    expect((await historyOf())[0].details).toEqual({
      categoryId: category,
      from: "ETYKIETA 1",
      to: "Etykieta 2",
      parts: 2,
      joined: { label: "Etykieta 2", parts: 1 },
      references: [],
    });
  });

  it("refuses and writes nothing", async () => {
    const { category, other, ids } = await labels();
    const standard = await insertRootCategory(db, { name: "Kategoria C", kind: "expense" });
    const missing = CategoryIdSchema.parse("01900000-0000-7000-8000-0000000000c9");
    const version = await versionOf(ids.first);

    const cases: [RenameLabelInput, string][] = [
      [rename(missing, {}), "not-found"],
      [rename(standard, {}), "category-not-labeled"],
      [rename(category, { fromKey: "etykieta 9" }), "label-not-found"],
      [rename(category, { to: "   " }), "label-required"],
      [rename(category, { to: "x".repeat(LABEL_MAX_LENGTH + 1) }), "label-too-long"],
      // The parts the form showed are no longer there.
      [rename(category, { expectedParts: 1 }), "stale"],
      [rename(category, { to: "Etykieta 2", expectedJoinedParts: 0 }), "stale"],
      [rename(other, { expectedParts: 2 }), "stale"],
      // The very same spelling: nothing to write.
      [rename(category, { fromKey: "etykieta 2", to: "etykieta 2", expectedParts: 1 }), "unchanged"],
    ];
    for (const [input, reason] of cases) {
      expect(await renameLabel(db, input), reason).toEqual({ ok: false, reason });
    }

    expect([await labelOf(ids.first), await labelOf(ids.firstUpper), await labelOf(ids.second)]).toEqual([
      "Etykieta 1",
      "ETYKIETA 1",
      "Etykieta 2",
    ]);
    expect(await versionOf(ids.first)).toBe(version);
    expect(await legacyLabels()).toEqual(["etykieta 1"]);
    expect(await mapLabels(category)).toEqual(["Etykieta 2", "etykieta 1"]);
    expect(await historyOf()).toEqual([]);
  });

  it("gives a registered label column of another area the new name, by its key", async () => {
    registered.references = [plainReference];
    const { category, other } = await labels();
    await db.insert(labelTestRows).values([
      { categoryId: category, label: "etykieta 1" },
      { categoryId: category, label: "Etykieta 2" },
      { categoryId: other, label: "Etykieta 1" },
    ]);

    expect(await renameLabel(db, rename(category, { expectedPlanRows: 1 }))).toMatchObject({
      ok: true,
    });

    const rows = await db
      .select({ categoryId: labelTestRows.categoryId, label: labelTestRows.label })
      .from(labelTestRows)
      .orderBy(asc(labelTestRows.label));
    expect(rows).toEqual([
      { categoryId: other, label: "Etykieta 1" },
      { categoryId: category, label: "Etykieta 2" },
      { categoryId: category, label: "Etykieta 3" },
    ]);
    expect((await historyOf())[0].details).toMatchObject({
      references: [{ table: "label_reference_test_rows", updated: 1, merged: 0 }],
    });
  });

  it("leaves a join in a registered column to the function of its area", async () => {
    registered.references = [joiningReference];
    const { category } = await labels();
    await db.insert(labelTestRows).values([
      { categoryId: category, label: "Etykieta 1" },
      { categoryId: category, label: "etykieta 2" },
    ]);

    expect(
      await renameLabel(
        db,
        rename(category, {
          to: "Etykieta 2",
          expectedJoinedParts: 1,
          expectedPlanRows: 1,
          expectedJoinedPlanRows: 1,
        }),
      ),
    ).toMatchObject({ ok: true });

    const rows = await db.select({ label: labelTestRows.label }).from(labelTestRows);
    expect(rows).toEqual([{ label: "Etykieta 2" }]);
    expect((await historyOf())[0].details).toMatchObject({
      references: [{ table: "label_reference_test_rows", updated: 1, merged: 1 }],
    });
  });

  it("waits for a write that holds a transaction of the label, and that write for it, without a deadlock", async () => {
    const { category, ids } = await labels();
    const version = await versionOf(ids.first);

    // A: an edit of a part of the label, which locks its transaction, then
    // takes the spelling of a new label of the category (and with it the lock
    // of the category), as the save of a split does. B: the rename, started
    // while A holds the transaction. B waits for the transaction before it
    // takes the category, so A gets the category and finishes first.
    let renamed: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      expect(await lockTransaction(tx, ids.first, version)).toEqual({ amountMinor: -100n });
      renamed = renameLabel(db, rename(category, {}));
      await expect.poll(lockWaits, { timeout: 5000, interval: 20 }).toBe(1);
      const label = await canonicalLabel(tx, { categoryId: category, label: "etykieta 4" });
      await tx
        .update(transactionParts)
        .set({ label })
        .where(eq(transactionParts.transactionId, ids.first));
    });

    // The rename sees one part of the label fewer than the form showed.
    expect(await renamed).toEqual({ ok: false, reason: "stale" });
    // A label new to the category, kept as given.
    expect(await labelOf(ids.first)).toBe("etykieta 4");
    expect(await labelOf(ids.firstUpper)).toBe("ETYKIETA 1");
    expect(await historyOf()).toEqual([]);

    // With the numbers as they are now, the rename goes through.
    expect(await renameLabel(db, rename(category, { expectedParts: 1 }))).toMatchObject({
      ok: true,
    });
  });
});

/** How many sessions of the test database wait for a lock. */
async function lockWaits(): Promise<number> {
  const result = await pool.query<{ waiting: number }>(
    `SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`,
  );
  return result.rows[0].waiting;
}

describe("previewLabelRename", () => {
  it("counts the parts of the label, of the label it would join and of registered columns", async () => {
    registered.references = [plainReference];
    const { category } = await labels();
    await db.insert(labelTestRows).values([{ categoryId: category, label: "Etykieta 2" }]);

    expect(
      await previewLabelRename(db, { categoryId: category, fromKey: "etykieta 1", to: "etykieta 2" }),
    ).toEqual({
      ok: true,
      from: { key: "etykieta 1", label: "ETYKIETA 1", parts: 2, planRows: 0 },
      to: "Etykieta 2",
      joined: { key: "etykieta 2", label: "Etykieta 2", parts: 1, planRows: 1 },
      references: [{ table: "label_reference_test_rows", rows: 1 }],
    });
    expect(
      await previewLabelRename(db, { categoryId: category, fromKey: "etykieta 1", to: "Inna" }),
    ).toMatchObject({ ok: true, to: "Inna", joined: null });
  });

  it("names what stops a rename", async () => {
    const { category } = await labels();
    const preview = (fromKey: string, to: string) =>
      previewLabelRename(db, { categoryId: category, fromKey, to });
    expect(await preview("etykieta 9", "Inna")).toEqual({ ok: false, reason: "label-not-found" });
    expect(await preview("etykieta 1", " ")).toEqual({ ok: false, reason: "label-required" });
    expect(await preview("etykieta 2", "etykieta 2")).toEqual({ ok: false, reason: "unchanged" });
    // Two spellings of the label: one name for both is a change.
    expect(await preview("etykieta 1", "Etykieta 1")).toMatchObject({ ok: true, joined: null });
  });
});
