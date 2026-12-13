// The rule made from an approved transaction ("Zapamiętaj jako regułę"): the
// form starts as "kontrahent jest równy" the normalised name of its other
// party when it has one, else as "opis jest równy" its normalised description,
// with the target of its one part and the direction of its amount, only for
// an approved transaction with one part and a description, and its preview
// counts the other transactions apart from that one, without writing
// anything. The preview of a rule on the other party compares the names.

import { asc } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  classificationRules,
  historyEntries,
  transactionParts,
  transactions,
} from "@/lib/db/schema";
import { testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory } from "@/lib/db/test-rows";
import {
  type AccountId,
  type CategoryId,
  type TransactionId,
  TransactionIdSchema,
} from "@/lib/ids";
import { equalsPattern } from "@/lib/rules/pattern";
import { previewRule, ruleFromTransaction } from "@/lib/rules/preview";
import { transactionVersion } from "@/lib/transactions/approval-sql";
import type { ReportingClass } from "@/lib/transactions/filters";

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const db = drizzle({ client: pool });

const MISSING_TRANSACTION = TransactionIdSchema.parse("01900000-0000-7000-8000-0000000000e9");

let accountId: AccountId;

beforeEach(async () => {
  await truncateTables(pool);
  accountId = await insertAccount(db);
});

afterAll(async () => {
  await pool.end();
});

type NewPart = {
  categoryId: CategoryId;
  label?: string | null;
  reportingClass?: ReportingClass;
  approved?: boolean;
  amountMinor?: bigint;
};

/** A transaction with its description and parts (each of the whole amount unless given). */
async function insertTransaction(
  description: string | null,
  parts: NewPart[] = [],
  fields: {
    amountMinor?: bigint;
    bookingDate?: string;
    accountId?: AccountId;
    counterpartyName?: string;
  } = {},
): Promise<TransactionId> {
  const amountMinor = fields.amountMinor ?? -1000n;
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: fields.accountId ?? accountId,
      amountMinor,
      bookingDate: fields.bookingDate ?? "2026-03-15",
      origin: "manual",
      description,
      counterpartyName: fields.counterpartyName ?? null,
    })
    .returning({ id: transactions.id });
  for (const part of parts) {
    await db.insert(transactionParts).values({ transactionId: row.id, amountMinor, ...part });
  }
  return row.id;
}

describe("ruleFromTransaction", () => {
  it("fills the rule from the description, part and amount, and counts the others apart", async () => {
    const labeled = await insertRootCategory(db, {
      name: "Kategoria A",
      kind: "expense",
      type: "labeled",
    });
    const other = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    const otherAccount = await insertAccount(db, { name: "bank 2" });
    const source = await insertTransaction("  Sklep (test).  1 ", [
      {
        categoryId: labeled,
        label: "Etykieta 1",
        reportingClass: "business_expense",
        approved: true,
      },
    ]);
    // Matched on any account: two without parts, one approved with the same
    // target (another spelling of its label), one approved with another target.
    await insertTransaction("sklep (TEST). 1", [], { accountId: otherAccount });
    await insertTransaction("Sklep (test). 1", [], { bookingDate: "2026-03-01" });
    await insertTransaction("Sklep (test). 1", [
      {
        categoryId: labeled,
        label: "etykieta 1",
        reportingClass: "business_expense",
        approved: true,
      },
    ]);
    await insertTransaction("Sklep (test). 1", [{ categoryId: other, approved: true }]);
    // Not matched: money in, a longer description.
    await insertTransaction("Sklep (test). 1", [], { amountMinor: 500n });
    await insertTransaction("Sklep (test). 1 zwrot");
    const versionsBefore = await db
      .select({ id: transactions.id, version: transactionVersion })
      .from(transactions)
      .orderBy(asc(transactions.id));

    const rule = await ruleFromTransaction(db, source);

    expect(rule).toMatchObject({
      transactionId: source,
      text: "Sklep (test). 1",
      target: { categoryId: labeled, label: "Etykieta 1", reportingClass: "business_expense" },
      direction: "expense",
      preview: {
        ok: true,
        matched: 5,
        unclassified: 2,
        needsReview: 0,
        approvedSameTarget: 2,
        approvedOtherTarget: 1,
        others: { matched: 4, unclassified: 2, approvedOtherTarget: 1 },
      },
    });
    // Nothing written: no rule, no entry, no transaction changed.
    expect(await db.select().from(classificationRules)).toEqual([]);
    expect(await db.select().from(historyEntries)).toEqual([]);
    expect(
      await db
        .select({ id: transactions.id, version: transactionVersion })
        .from(transactions)
        .orderBy(asc(transactions.id)),
    ).toEqual(versionsBefore);
  });

  it("starts as „kontrahent jest równy” the name of the other party, and previews by that name", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const source = await insertTransaction(
      "Płatność kartą 1",
      [{ categoryId: category, approved: true }],
      { counterpartyName: " sklep   1 " },
    );
    // The same name in other letters and another description match; the
    // description alone or another name do not.
    await insertTransaction("Płatność kartą 2", [], { counterpartyName: "SKLEP 1" });
    await insertTransaction("Płatność kartą 1");
    await insertTransaction("Płatność kartą 1", [], { counterpartyName: "Sklep 12" });

    expect(await ruleFromTransaction(db, source)).toMatchObject({
      text: "Płatność kartą 1",
      // As the transaction writes it, only normalised.
      counterpartyName: "sklep 1",
      preview: { matched: 2, unclassified: 1, others: { matched: 1, unclassified: 1 } },
    });
  });

  it("leaves the direction open for a zero amount", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const source = await insertTransaction(
      "Sklep 1",
      [{ categoryId: category, approved: true }],
      { amountMinor: 0n },
    );
    expect(await ruleFromTransaction(db, source)).toMatchObject({
      direction: null,
      target: { categoryId: category, label: null, reportingClass: "standard" },
      preview: { matched: 1, others: { matched: 0, unclassified: 0, approvedOtherTarget: 0 } },
    });
  });

  it("makes no rule from a transaction that is not approved with one part and a description", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const cases: [string, TransactionId][] = [
      ["missing", MISSING_TRANSACTION],
      ["without parts", await insertTransaction("Sklep 1")],
      ["to review", await insertTransaction("Sklep 1", [{ categoryId: category }])],
      [
        "split",
        await insertTransaction("Sklep 1", [
          { categoryId: category, approved: true, amountMinor: -400n },
          { categoryId: category, approved: true, amountMinor: -600n },
        ]),
      ],
      ["no description", await insertTransaction(null, [{ categoryId: category, approved: true }])],
      [
        "a blank description",
        await insertTransaction("   ", [{ categoryId: category, approved: true }]),
      ],
    ];
    for (const [name, id] of cases) {
      expect(await ruleFromTransaction(db, id), name).toBeNull();
    }
  });

  it("gives no preview for a description too long for a pattern", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const source = await insertTransaction("a".repeat(300), [
      { categoryId: category, approved: true },
    ]);
    expect(await ruleFromTransaction(db, source)).toMatchObject({
      text: "a".repeat(300),
      preview: null,
    });
  });
});

describe("previewRule of a rule on the other party", () => {
  it("matches the normalised name of the other party, and refuses a blank one", async () => {
    const named = await insertTransaction("opis 1", [], { counterpartyName: "Sklep Żabka 1" });
    await insertTransaction("Sklep Żabka 1");
    await insertTransaction("opis 2", [], { counterpartyName: "Sklep Żabka 12" });

    const preview = await previewRule(db, {
      kind: "counterparty_exact",
      counterpartyName: "sklep  żabka 1",
      target: null,
      direction: null,
      accountId: null,
    });
    expect(preview).toMatchObject({ ok: true, matched: 1, unclassified: 1 });
    expect(preview.ok && preview.sample.map((item) => item.id)).toEqual([named]);
    expect(
      await previewRule(db, {
        kind: "counterparty_exact",
        counterpartyName: "  ",
        target: null,
        direction: null,
        accountId: null,
      }),
    ).toEqual({ ok: false, reason: "empty" });
  });
});

describe("previewRule with a source transaction", () => {
  it("counts the others without it, and none apart without a source", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const source = await insertTransaction("Sklep 1", [{ categoryId: category, approved: true }]);
    await insertTransaction("Sklep 1");
    const draft = {
      pattern: equalsPattern("Sklep 1"),
      target: { categoryId: category, label: null, reportingClass: "standard" as const },
      direction: null,
      accountId: null,
    };
    expect(await previewRule(db, { ...draft, sourceTransactionId: source })).toMatchObject({
      matched: 2,
      others: { matched: 1, unclassified: 1, approvedOtherTarget: 0 },
    });
    expect(await previewRule(db, draft)).toMatchObject({ matched: 2, others: null });
    // A source the rule no longer matches counts every match as another.
    expect(
      await previewRule(db, {
        ...draft,
        pattern: equalsPattern("Sklep 2"),
        sourceTransactionId: source,
      }),
    ).toMatchObject({ matched: 0, others: { matched: 0, unclassified: 0, approvedOtherTarget: 0 } });
  });
});
