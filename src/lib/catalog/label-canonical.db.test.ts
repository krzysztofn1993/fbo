import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { canonicalLabel, canonicalSplitLabels } from "@/lib/catalog/label-canonical";
import { labelKeySql } from "@/lib/catalog/label-sql";
import { capitalizeLabel, labelKey } from "@/lib/catalog/labels";
import { categories, transactionParts, transactions } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory } from "@/lib/db/test-rows";
import type { AccountId, CategoryId } from "@/lib/ids";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

/** Inserts a transaction with one part of `label` in `categoryId`. */
async function insertPart(
  accountId: AccountId,
  categoryId: CategoryId,
  label: string,
  approved = true,
): Promise<void> {
  const [row] = await db
    .insert(transactions)
    .values({ accountId, amountMinor: -100n, bookingDate: "2026-03-15", origin: "legacy_migration" })
    .returning({ id: transactions.id });
  await db
    .insert(transactionParts)
    .values({ transactionId: row.id, categoryId, amountMinor: -100n, label, approved });
}

function labeledCategory(name: string): Promise<CategoryId> {
  return insertRootCategory(db, { name, kind: "expense", type: "labeled" });
}

describe("labelKeySql", () => {
  // Labels of every sort, with every white space `trim` removes at the ends.
  const labels = [
    "paliwo",
    "PALIWO",
    "Ślub",
    "ŻÓŁĆ Ę Ą Ś Ń Ź",
    "payPal",
    "1 rata",
    "🚗 auto",
    "ßtraße",
    "  etykieta  1 \t",
    " etykieta 1　",
    "﻿ etykieta 1  ",
    "\n\r\v\fetykieta 1    ",
    "   ",
    "",
  ];

  it("gives the key labelKey gives, before and after the capital first letter", async () => {
    const result = await db.execute<{ keys: string[] }>(
      sql`SELECT array_agg(${labelKeySql(sql`label`)} ORDER BY n) AS keys
        FROM unnest(${sql.param(labels.flatMap((label) => [label, capitalizeLabel(label)]))}::text[])
          WITH ORDINALITY AS t(label, n)`,
    );
    expect(result.rows[0].keys).toEqual(
      labels.flatMap((label) => [labelKey(label), labelKey(capitalizeLabel(label))]),
    );
  });
});

describe("canonicalLabel", () => {
  it("keeps a label new to the category as it is given", async () => {
    const category = await labeledCategory("Kategoria A");
    const label = await db.transaction((tx) =>
      canonicalLabel(tx, { categoryId: category, label: "Etykieta 1" }),
    );
    expect(label).toBe("Etykieta 1");
  });

  it("takes the spelling a part of the category has, in any state", async () => {
    const account = await insertAccount(db);
    const category = await labeledCategory("Kategoria A");
    const other = await labeledCategory("Kategoria B");
    await insertPart(account, category, "ETYKIETA 1", false);
    await insertPart(account, other, "Etykieta 1");

    const label = await db.transaction((tx) =>
      canonicalLabel(tx, { categoryId: category, label: "Etykieta 1" }),
    );
    expect(label).toBe("ETYKIETA 1");
  });

  it("chooses among several spellings by the rule, with a capital first letter", async () => {
    const account = await insertAccount(db);
    const category = await labeledCategory("Kategoria A");
    // "etykieta 1" twice and "Etykieta 1" once add up to three parts.
    await insertPart(account, category, "etykieta 1");
    await insertPart(account, category, "etykieta 1");
    await insertPart(account, category, "Etykieta 1");
    await insertPart(account, category, "ETYKIETA 1");
    await insertPart(account, category, "ETYKIETA 1");

    const label = await db.transaction((tx) =>
      canonicalLabel(tx, { categoryId: category, label: "EtYkIeTa 1" }),
    );
    expect(label).toBe("Etykieta 1");
  });

  it("locks the category until the end of the database transaction", async () => {
    const category = await labeledCategory("Kategoria A");
    const other = await pool.connect();
    try {
      await db.transaction(async (tx) => {
        await canonicalLabel(tx, { categoryId: category, label: "Etykieta 1" });
        const waiting = other.query(
          "SELECT id FROM categories WHERE id = $1 FOR NO KEY UPDATE NOWAIT",
          [category],
        );
        await expect(waiting).rejects.toMatchObject({ code: "55P03" });
      });
    } finally {
      other.release();
    }
    // The name of the category stays: the lock writes nothing.
    const [row] = await db.select().from(categories).where(eq(categories.id, category));
    expect(row.name).toBe("Kategoria A");
  });
});

describe("canonicalSplitLabels", () => {
  it("agrees on one spelling within the split, then takes the category's, and keeps no label", async () => {
    const account = await insertAccount(db);
    const first = await labeledCategory("Kategoria A");
    const second = await labeledCategory("Kategoria B");
    await insertPart(account, second, "Etykieta 2");

    const labels = await db.transaction((tx) =>
      canonicalSplitLabels(tx, [
        { categoryId: first, label: "Etykieta 1" },
        { categoryId: first, label: "ETYKIETA 1" },
        { categoryId: first, label: "ETYKIETA 1" },
        { categoryId: second, label: "ETYKIETA 2" },
        { categoryId: second, label: null },
        // The same label in another category is another label.
        { categoryId: second, label: "Etykieta 1" },
      ]),
    );
    expect(labels).toEqual([
      "ETYKIETA 1",
      "ETYKIETA 1",
      "ETYKIETA 1",
      "Etykieta 2",
      null,
      "Etykieta 1",
    ]);
  });
});
