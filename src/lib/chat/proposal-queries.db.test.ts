// The reads of the proposals of the chat: the list with its derived staleness
// and sums per currency, one proposal with its items, the number of open
// proposals and the marker of a transaction approved from a proposal.

import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  countOpenProposals,
  getProposal,
  latestChatApproval,
  listProposals,
} from "@/lib/chat/proposal-queries";
import { applyProposal, createProposal, rejectProposal } from "@/lib/chat/proposal-write";
import { transactionParts, transactions } from "@/lib/db/schema";
import { testChatDatabaseUrl, testDatabaseUrl, truncateTables } from "@/lib/db/test-database";
import { insertAccount, insertRootCategory } from "@/lib/db/test-rows";
import type { AccountId, CategoryId, ChatProposalId, TransactionId } from "@/lib/ids";
import { transactionVersion } from "@/lib/transactions/approval-sql";
import { approveCategory, withdrawApproval } from "@/lib/transactions/classification-write";
import type { ReportingClass } from "@/lib/transactions/filters";

const ownerPool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
const chatPool = new pg.Pool({ connectionString: testChatDatabaseUrl(), max: 2 });
const db = drizzle({ client: ownerPool });

let accountId: AccountId;

beforeEach(async () => {
  await truncateTables(ownerPool);
  accountId = await insertAccount(db);
});

afterAll(async () => {
  await chatPool.end();
  await ownerPool.end();
});

async function insertTransaction(
  values: { accountId?: AccountId; amountMinor?: bigint; bookingDate?: string } = {},
  part?: { categoryId: CategoryId; reportingClass?: ReportingClass; approved?: boolean },
): Promise<TransactionId> {
  const amountMinor = values.amountMinor ?? -1000n;
  const [row] = await db
    .insert(transactions)
    .values({
      accountId: values.accountId ?? accountId,
      amountMinor,
      bookingDate: values.bookingDate ?? "2026-03-15",
      origin: "manual",
      description: "opis",
    })
    .returning({ id: transactions.id });
  if (part !== undefined) {
    await db.insert(transactionParts).values({ transactionId: row.id, amountMinor, ...part });
  }
  return row.id;
}

async function proposed(
  rows: readonly [TransactionId, ReportingClass][],
  categoryId: CategoryId,
): Promise<ChatProposalId> {
  const values = rows.map(([id, rc]) => `('${id}'::uuid, '${rc}')`).join(", ");
  const result = await createProposal(db, chatPool, {
    transactionsQuery: `SELECT t.id, v.rc AS reporting_class FROM transactions t JOIN (VALUES ${values}) AS v(id, rc) ON v.id = t.id`,
    categoryId,
    label: null,
    modelName: "model 1",
  });
  if (!result.ok) {
    throw new Error(`Expected a proposal, got ${result.reason}`);
  }
  return result.id;
}

async function versionOf(id: TransactionId): Promise<string> {
  const [row] = await db
    .select({ version: transactionVersion })
    .from(transactions)
    .where(eq(transactions.id, id));
  return row.version;
}

describe("listProposals and getProposal", () => {
  it("list at most the given number of finished proposals, the newest", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const ids: ChatProposalId[] = [];
    for (let index = 0; index < 3; index += 1) {
      const id = await proposed([[await insertTransaction(), "standard"]], category);
      await rejectProposal(db, id);
      ids.push(id);
    }
    const open = await proposed([[await insertTransaction(), "standard"]], category);

    expect((await listProposals(db, { finished: true, limit: 2 })).map((item) => item.id)).toEqual([
      ids[2],
      ids[1],
    ]);
    expect((await listProposals(db, { finished: true })).map((item) => item.id)).toEqual([
      ids[2],
      ids[1],
      ids[0],
    ]);
    expect((await listProposals(db, { finished: false, limit: 2 })).map((item) => item.id)).toEqual([
      open,
    ]);
  });

  it("list the pending proposals newest first, with sums per currency and the approved items", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const other = await insertRootCategory(db, { name: "Kategoria B", kind: "expense" });
    const euro = await insertAccount(db, { name: "bank 2", currency: "EUR" });
    const first = await insertTransaction({ amountMinor: -1000n });
    const second = await insertTransaction(
      { amountMinor: -250n, bookingDate: "2026-03-10" },
      { categoryId: other, reportingClass: "business_expense", approved: true },
    );
    const third = await insertTransaction({ accountId: euro, amountMinor: -500n });
    const older = await proposed(
      [
        [first, "standard"],
        [second, "standard"],
        [third, "business_tax"],
      ],
      category,
    );
    const newer = await proposed([[await insertTransaction(), "standard"]], other);
    const decided = await proposed([[await insertTransaction(), "standard"]], other);
    await rejectProposal(db, decided);

    const pending = await listProposals(db, { finished: false });
    expect(pending.map((item) => item.id)).toEqual([newer, older]);
    expect(pending[1]).toEqual({
      id: older,
      status: "pending",
      categoryId: category,
      categoryName: "Kategoria A",
      parentCategoryName: null,
      label: null,
      modelName: "model 1",
      createdAt: expect.any(Date),
      decidedAt: null,
      itemCount: 3,
      approvedCount: 1,
      totals: [
        { currency: "EUR", amountMinor: -500n },
        { currency: "PLN", amountMinor: -1250n },
      ],
      stale: false,
      staleReason: null,
    });
    expect((await listProposals(db, { finished: true })).map((item) => item.id)).toEqual([decided]);
    expect(await countOpenProposals(db)).toBe(2);

    const details = await getProposal(db, older);
    expect(details).toMatchObject({
      id: older,
      itemCount: 3,
      proposedItemCount: 3,
      approvedCount: 1,
      stale: false,
      staleReason: null,
      supersededById: null,
    });
    expect(details?.items.map((item) => item.transactionId)).toEqual([second, first, third]);
    expect(details?.items[0]).toEqual({
      transactionId: second,
      description: "opis",
      bookingDate: "2026-03-10",
      amountMinor: -250n,
      currency: "PLN",
      accountName: "bank 1",
      state: "approved",
      current: {
        kind: "part",
        categoryId: other,
        categoryName: "Kategoria B",
        parentCategoryName: null,
        label: null,
        reportingClass: "business_expense",
      },
      proposedReportingClass: "standard",
      wasApproved: true,
      changed: false,
    });
    expect(details?.items[1]).toMatchObject({
      transactionId: first,
      state: "unclassified",
      current: { kind: "none" },
      changed: false,
    });
  });

  it("mark a changed item and the proposal as stale because of its items", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const first = await insertTransaction();
    const second = await insertTransaction();
    const id = await proposed(
      [
        [first, "standard"],
        [second, "standard"],
      ],
      category,
    );
    await db
      .update(transactions)
      .set({ updatedAt: sql`${transactions.updatedAt} + interval '1 second'` })
      .where(eq(transactions.id, first));

    const details = await getProposal(db, id);
    expect(details).toMatchObject({ stale: true, staleReason: "items" });
    expect(details?.items.find((item) => item.transactionId === first)?.changed).toBe(true);
    expect(details?.items.find((item) => item.transactionId === second)?.changed).toBe(false);
    expect(await listProposals(db, { finished: false })).toEqual([
      expect.objectContaining({ id, stale: true, staleReason: "items" }),
    ]);
  });
});

describe("latestChatApproval", () => {
  it("gives the applied proposal, and null after a later manual change or a withdrawal", async () => {
    const category = await insertRootCategory(db, { name: "Kategoria A", kind: "expense" });
    const first = await insertTransaction();
    const second = await insertTransaction();
    const id = await proposed(
      [
        [first, "standard"],
        [second, "standard"],
      ],
      category,
    );
    expect(await latestChatApproval(db, first)).toBeNull();

    expect(await applyProposal(db, id, { confirmApproved: false })).toMatchObject({ ok: true });
    const approval = await latestChatApproval(db, first);
    expect(approval).toEqual({ proposalId: id, decidedAt: expect.any(Date) });
    expect(await latestChatApproval(db, second)).toEqual(approval);

    expect(
      await approveCategory(db, {
        transactionId: first,
        version: await versionOf(first),
        categoryId: category,
        label: null,
        reportingClass: "business_expense",
      }),
    ).toEqual({ ok: true, changed: true });
    expect(await latestChatApproval(db, first)).toBeNull();

    expect(
      await withdrawApproval(db, { transactionId: second, version: await versionOf(second) }),
    ).toEqual({ ok: true });
    expect(await latestChatApproval(db, second)).toBeNull();
  });
});
