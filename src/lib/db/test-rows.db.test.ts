import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { accounts, categories } from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import {
  insertAccount,
  insertPerson,
  insertRootCategory,
  insertSubcategory,
  refundsCategoryId,
  starterPersonId,
} from "@/lib/db/test-rows";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const db = drizzle({ client: pool });

beforeEach(async () => {
  await truncateTables(pool);
});

afterAll(async () => {
  await pool.end();
});

describe("the rows the tests insert", () => {
  it("give an account the starter person unless the test names another", async () => {
    const starter = await starterPersonId(db);
    const other = await insertPerson(db, "osoba A");
    await insertAccount(db);
    await insertAccount(db, { name: "bank 2", currency: "EUR", personId: other });

    const rows = await db.select().from(accounts).orderBy(asc(accounts.id));
    expect(rows.map(({ name, type, currency, reportingScope, personId }) => ({
      name,
      type,
      currency,
      reportingScope,
      personId,
    }))).toEqual([
      { name: "bank 1", type: "bank", currency: "PLN", reportingScope: "personal", personId: starter },
      { name: "bank 2", type: "bank", currency: "EUR", reportingScope: "personal", personId: other },
    ]);
  });

  it("put a category after its siblings unless the test gives a position", async () => {
    const first = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    await insertRootCategory(db, { name: "Kategoria B", kind: "income", position: 5 });
    await insertRootCategory(db, { name: "Kategoria C", kind: "expense" });
    await insertSubcategory(db, first, { name: "Podkategoria 1", kind: "expense" });
    await insertSubcategory(db, first, { name: "Podkategoria 2", kind: "expense" });

    const rows = await db
      .select({ name: categories.name, position: categories.position })
      .from(categories)
      .orderBy(asc(categories.id));
    // After the built-in refunds, the first root of a fresh database.
    expect(rows).toEqual([
      { name: "Zwroty", position: 0 },
      { name: "Kategoria A", position: 1 },
      { name: "Kategoria B", position: 5 },
      { name: "Kategoria C", position: 6 },
      { name: "Podkategoria 1", position: 0 },
      { name: "Podkategoria 2", position: 1 },
    ]);
  });

  it("find the built-in refunds category and refuse a database without it", async () => {
    const [refunds] = await db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(eq(categories.builtinRole, "refunds"));
    expect(await refundsCategoryId(db)).toBe(refunds.id);
    expect(refunds.name).toBe("Zwroty");

    await db.delete(categories);
    await expect(refundsCategoryId(db)).rejects.toThrow("The test database has no refunds category");
  });

  it("refuse to name a starter person in a database without people", async () => {
    await pool.query("DELETE FROM persons");
    await expect(starterPersonId(db)).rejects.toThrow("The test database has no person");
  });
});
