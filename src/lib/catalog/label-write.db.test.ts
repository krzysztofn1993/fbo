import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  renameLabel,
  unifyAllLabelSpellings,
  unifyLabelSpellings,
} from "@/lib/catalog/label-write";
import { labelKey } from "@/lib/catalog/labels";
import { previewLabelRename } from "@/lib/catalog/queries";
import {
  chatProposals,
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
  LegacyCategoryIdSchema,
  LegacyClassificationResultIdSchema,
  type TransactionId,
} from "@/lib/ids";
import { transactionVersion } from "@/lib/transactions/approval-sql";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

/** Inserts a transaction with one approved part of `label` in `categoryId`. */
async function insertPart(
  accountId: AccountId,
  categoryId: CategoryId,
  label: string | null,
): Promise<TransactionId> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, amountMinor: -100n, bookingDate: "2026-03-15", origin: "legacy_migration" })
    .returning({ id: transactions.id });
  await db
    .insert(transactionParts)
    .values({ transactionId: row.id, categoryId, amountMinor: -100n, label, approved: true });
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
    batchId: row.batchId,
    details: parseHistoryDetails(row.kind, row.details),
  }));
}

/** Two labeled categories whose parts spell labels in several ways. */
async function mixedSpellings() {
  const account = await insertAccount(db);
  const first = await insertRootCategory(db, { name: "Kategoria A", kind: "expense", type: "labeled" });
  const second = await insertRootCategory(db, { name: "Kategoria B", kind: "income", type: "labeled" });
  const standard = await insertRootCategory(db, { name: "Kategoria C", kind: "expense" });
  const ids = {
    // "etykieta 1" twice, "ETYKIETA 1" once: "Etykieta 1" has the most parts.
    lower1: await insertPart(account, first, "etykieta 1"),
    lower2: await insertPart(account, first, "etykieta 1"),
    upper: await insertPart(account, first, "ETYKIETA 1"),
    // One spelling, but with a small first letter.
    small: await insertPart(account, first, "etykieta 2"),
    // Already one spelling with a capital first letter: left as it is.
    fine: await insertPart(account, first, "Etykieta 3"),
    // A tie of a part each: upper case before lower case.
    tieUpper: await insertPart(account, second, "EtykietA 4"),
    tieLower: await insertPart(account, second, "Etykieta 4"),
    // The same label in another category is another label.
    otherCategory: await insertPart(account, second, "etykieta 1"),
    unlabeled: await insertPart(account, standard, null),
  };
  const resultId = LegacyClassificationResultIdSchema.parse("0190a000-0000-7000-8000-0000000000f1");
  await db.insert(legacyClassificationResults).values({
    legacyId: resultId,
    transactionId: ids.fine,
    categoryId: first,
    label: "ETYKIETA 1",
    legacyRuleIds: [],
    classifierType: "regex_rule",
    classifierVersion: "1",
    provenance: {},
    status: "suggested",
    createdAt: new Date("2025-01-16T10:00:00Z"),
    updatedAt: new Date("2025-01-16T10:00:00Z"),
  });
  // Old categories mapped to the category with a label each, and one without.
  const mapIds = {
    labeled: LegacyCategoryIdSchema.parse("0190a000-0000-7000-8000-0000000000e1"),
    other: LegacyCategoryIdSchema.parse("0190a000-0000-7000-8000-0000000000e2"),
    whole: LegacyCategoryIdSchema.parse("0190a000-0000-7000-8000-0000000000e3"),
  };
  await db.insert(legacyCategoryMap).values([
    { legacyId: mapIds.labeled, categoryId: first, label: "ETYKIETA 1" },
    { legacyId: mapIds.other, categoryId: first, label: "Etykieta 5" },
    { legacyId: mapIds.whole, categoryId: first, label: null },
  ]);
  return { first, second, ids, resultId, mapIds };
}

describe("unifyLabelSpellings", () => {
  it("gives every label of a category one spelling and records an entry for each category", async () => {
    const { first, second, ids, resultId, mapIds } = await mixedSpellings();
    const versions = Object.fromEntries(
      await Promise.all(Object.entries(ids).map(async ([name, id]) => [name, await versionOf(id)])),
    );

    expect(await unifyAllLabelSpellings(db)).toEqual({ categories: 2, labels: 4, parts: 6 });

    expect({
      lower1: await labelOf(ids.lower1),
      lower2: await labelOf(ids.lower2),
      upper: await labelOf(ids.upper),
      small: await labelOf(ids.small),
      fine: await labelOf(ids.fine),
      tieUpper: await labelOf(ids.tieUpper),
      tieLower: await labelOf(ids.tieLower),
      otherCategory: await labelOf(ids.otherCategory),
      unlabeled: await labelOf(ids.unlabeled),
    }).toEqual({
      lower1: "Etykieta 1",
      lower2: "Etykieta 1",
      upper: "Etykieta 1",
      small: "Etykieta 2",
      fine: "Etykieta 3",
      tieUpper: "EtykietA 4",
      tieLower: "EtykietA 4",
      otherCategory: "Etykieta 1",
      unlabeled: null,
    });
    // The old classification result of the category takes the spelling too.
    const [result] = await db
      .select({ label: legacyClassificationResults.label })
      .from(legacyClassificationResults)
      .where(eq(legacyClassificationResults.legacyId, resultId));
    expect(result.label).toBe("Etykieta 1");
    // So do the old categories mapped to it with that label.
    const map = await db.select().from(legacyCategoryMap);
    expect(Object.fromEntries(map.map((row) => [row.legacyId, row.label]))).toEqual({
      [mapIds.labeled]: "Etykieta 1",
      [mapIds.other]: "Etykieta 5",
      [mapIds.whole]: null,
    });

    // Only the transactions whose parts changed move their version on.
    for (const [name, id] of Object.entries(ids)) {
      const moved = !["fine", "tieUpper", "unlabeled"].includes(name);
      expect(BigInt(await versionOf(id)) > BigInt(versions[name]), name).toBe(moved);
    }

    const history = await historyOf();
    expect(history).toEqual([
      {
        kind: "label_spellings_unified",
        source: "migration",
        transactionId: null,
        batchId: expect.any(String),
        details: expect.anything(),
      },
      {
        kind: "label_spellings_unified",
        source: "migration",
        transactionId: null,
        batchId: history[0].batchId,
        details: expect.anything(),
      },
    ]);
    const details = history.map((entry) => entry.details);
    expect(details).toEqual(
      expect.arrayContaining([
        {
          categoryId: first,
          labels: [
            { from: ["ETYKIETA 1", "etykieta 1"], to: "Etykieta 1", parts: 3 },
            { from: ["etykieta 2"], to: "Etykieta 2", parts: 1 },
          ],
        },
        {
          categoryId: second,
          labels: [
            { from: ["etykieta 1"], to: "Etykieta 1", parts: 1 },
            { from: ["Etykieta 4"], to: "EtykietA 4", parts: 1 },
          ],
        },
      ]),
    );
  });

  it("changes nothing on a second run", async () => {
    const { ids } = await mixedSpellings();
    await unifyAllLabelSpellings(db);
    const versions = await Promise.all(Object.values(ids).map((id) => versionOf(id)));
    const history = await historyOf();

    expect(await unifyAllLabelSpellings(db)).toEqual({ categories: 0, labels: 0, parts: 0 });
    expect(await Promise.all(Object.values(ids).map((id) => versionOf(id)))).toEqual(versions);
    expect(await historyOf()).toEqual(history);
  });

  it("gives an entry of a single category no batch", async () => {
    const account = await insertAccount(db);
    const category = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    await insertPart(account, category, "etykieta 1");

    expect(await unifyAllLabelSpellings(db)).toEqual({ categories: 1, labels: 1, parts: 1 });
    expect(await historyOf()).toEqual([
      {
        kind: "label_spellings_unified",
        source: "migration",
        transactionId: null,
        batchId: null,
        details: {
          categoryId: category,
          labels: [{ from: ["etykieta 1"], to: "Etykieta 1", parts: 1 }],
        },
      },
    ]);
  });

  it("records nothing when the caller records it itself", async () => {
    const { ids } = await mixedSpellings();

    const result = await db.transaction((tx) =>
      unifyLabelSpellings(tx, { history: { kind: "none" } }),
    );
    expect(result).toEqual({ categories: 2, labels: 4, parts: 6 });
    expect(await labelOf(ids.upper)).toBe("Etykieta 1");
    expect(await historyOf()).toEqual([]);
  });

  it("changes nothing in a database whose labels have one spelling each", async () => {
    const account = await insertAccount(db);
    const category = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    const id = await insertPart(account, category, "Etykieta 1");
    const version = await versionOf(id);

    expect(await unifyAllLabelSpellings(db)).toEqual({ categories: 0, labels: 0, parts: 0 });
    expect(await versionOf(id)).toBe(version);
    expect(await historyOf()).toEqual([]);
  });
});

describe("renameLabel with proposals of the chat", () => {
  /** Renames the label `from` of `categoryId` to `to` with the numbers its preview gives. */
  async function rename(categoryId: CategoryId, from: string, to: string) {
    const preview = await previewLabelRename(db, { categoryId, fromKey: labelKey(from), to });
    if (!preview.ok) {
      throw new Error(`The preview refused: ${preview.reason}`);
    }
    return renameLabel(db, {
      categoryId,
      fromKey: labelKey(from),
      to,
      expectedParts: preview.from.parts,
      expectedJoinedParts: preview.joined?.parts ?? 0,
      expectedPlanRows: preview.from.planRows,
      expectedJoinedPlanRows: preview.joined?.planRows ?? 0,
    });
  }

  async function proposalLabels() {
    return db
      .select({ id: chatProposals.id, label: chatProposals.label })
      .from(chatProposals)
      .orderBy(asc(chatProposals.id));
  }

  it("gives a proposal the new name of its label, and the joined label to both", async () => {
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
    await insertPart(account, category, "Etykieta 1");
    await insertPart(account, category, "Etykieta 2");
    const proposal = { modelName: "model 1", itemCount: 1 };
    const [first, second, elsewhere] = await db
      .insert(chatProposals)
      .values([
        { ...proposal, categoryId: category, label: "Etykieta 1" },
        {
          ...proposal,
          categoryId: category,
          label: "Etykieta 2",
          status: "applied",
          decidedAt: new Date("2026-03-20T10:00:00Z"),
        },
        // The same label in another category is another label.
        { ...proposal, categoryId: other, label: "Etykieta 1" },
      ])
      .returning({ id: chatProposals.id });

    expect(await rename(category, "Etykieta 1", "Etykieta 3")).toMatchObject({ ok: true });
    expect(await proposalLabels()).toEqual([
      { id: first.id, label: "Etykieta 3" },
      { id: second.id, label: "Etykieta 2" },
      { id: elsewhere.id, label: "Etykieta 1" },
    ]);

    // A join: two proposals on one label stay two proposals.
    expect(await rename(category, "Etykieta 2", "etykieta 3")).toMatchObject({ ok: true });
    expect(await proposalLabels()).toEqual([
      { id: first.id, label: "Etykieta 3" },
      { id: second.id, label: "Etykieta 3" },
      { id: elsewhere.id, label: "Etykieta 1" },
    ]);
    const [entry] = (await historyOf()).slice(-1);
    expect(entry.details).toMatchObject({
      references: expect.arrayContaining([{ table: "chat_proposals", updated: 1, merged: 0 }]),
    });
  });

  it("renames a label only a proposal uses", async () => {
    await insertAccount(db);
    const category = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    const [only] = await db
      .insert(chatProposals)
      .values({ modelName: "model 1", itemCount: 1, categoryId: category, label: "Etykieta 1" })
      .returning({ id: chatProposals.id });

    expect(await rename(category, "Etykieta 1", "Etykieta 2")).toEqual({
      ok: true,
      parts: 0,
      joinedParts: 0,
    });
    expect(await proposalLabels()).toEqual([{ id: only.id, label: "Etykieta 2" }]);
  });
});
