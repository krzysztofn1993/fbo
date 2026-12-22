import { describe, expect, it } from "vitest";

import { historyEntryKind } from "@/lib/db/schema";
import {
  historyDetailsSchemas,
  type NewHistoryEntry,
  type PartSnapshot,
  parseHistoryDetails,
  serializePartSnapshot,
} from "@/lib/history/entries";
import { historyEntryValues } from "@/lib/history/write";
import { AccountIdSchema, CategoryIdSchema, TransactionIdSchema } from "@/lib/ids";

const CATEGORY_ID = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c1");
const TRANSACTION_ID = TransactionIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000d1");
const ACCOUNT_ID = AccountIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000a1");

// Beyond Number.MAX_SAFE_INTEGER, so a JSON number would lose the last digit.
const LARGE_AMOUNT = 2n ** 53n + 1n;

function part(overrides: Partial<PartSnapshot> = {}): PartSnapshot {
  return {
    categoryId: CATEGORY_ID,
    amountMinor: -1250n,
    label: null,
    reportingClass: "standard",
    approved: true,
    ...overrides,
  };
}

function storedPart(overrides: Record<string, unknown> = {}) {
  return {
    categoryId: CATEGORY_ID,
    amountMinor: "-1250",
    label: null,
    reportingClass: "standard",
    approved: true,
    ...overrides,
  };
}

/** Through JSON, as the details go to `jsonb` and come back. */
function throughJson(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

describe("historyDetailsSchemas", () => {
  it("has a schema for every kind of the database enum", () => {
    expect(Object.keys(historyDetailsSchemas).sort()).toEqual(
      [...historyEntryKind.enumValues].sort(),
    );
  });
});

describe("part snapshots", () => {
  it.each([LARGE_AMOUNT, -LARGE_AMOUNT, 0n, -1250n])(
    "keeps the amount %s exactly through JSON",
    (amountMinor) => {
      const snapshot = part({ amountMinor, label: "etykieta 1", reportingClass: "business_tax" });
      const stored = throughJson(serializePartSnapshot(snapshot));

      expect(stored).toEqual(
        storedPart({
          amountMinor: amountMinor.toString(),
          label: "etykieta 1",
          reportingClass: "business_tax",
        }),
      );
      expect(
        parseHistoryDetails("classification_changed", { before: [], after: [stored] }),
      ).toEqual({ before: [], after: [snapshot] });
    },
  );

  it.each(["1.5", "", "12a", "+5", " 5", "5 ", "--5", "1e3"])(
    "rejects the stored amount %j",
    (amountMinor) => {
      expect(() =>
        parseHistoryDetails("classification_changed", {
          before: [storedPart({ amountMinor })],
          after: [],
        }),
      ).toThrow(/"classification_changed".*before\.0\.amountMinor: invalid_format/);
    },
  );

  it("rejects an amount stored as a JSON number", () => {
    expect(() =>
      parseHistoryDetails("classification_assigned", {
        before: [],
        after: [storedPart({ amountMinor: -1250 })],
      }),
    ).toThrow(/after\.0\.amountMinor/);
  });

  it("rejects a field the schema does not name, and a missing one", () => {
    expect(() =>
      parseHistoryDetails("classification_assigned", {
        before: [],
        after: [storedPart({ description: "opis 1" })],
      }),
    ).toThrow(/unrecognized_keys/);

    const withoutApproval: Record<string, unknown> = storedPart();
    delete withoutApproval.approved;
    expect(() =>
      parseHistoryDetails("classification_assigned", { before: [], after: [withoutApproval] }),
    ).toThrow(/after\.0\.approved/);
  });

  it("rejects an unknown reporting class and a category ID that is not a UUIDv7", () => {
    expect(() =>
      parseHistoryDetails("classification_assigned", {
        before: [],
        after: [storedPart({ reportingClass: "other" })],
      }),
    ).toThrow(/after\.0\.reportingClass/);
    expect(() =>
      parseHistoryDetails("classification_assigned", {
        before: [],
        after: [storedPart({ categoryId: "a0000000-0000-4000-8000-000000000001" })],
      }),
    ).toThrow(/after\.0\.categoryId/);
  });
});

describe("parseHistoryDetails", () => {
  it("reads the details of a migration", () => {
    expect(
      parseHistoryDetails("legacy_data_migrated", { accounts: 3, categories: 12, transactions: 0 }),
    ).toEqual({ accounts: 3, categories: 12, transactions: 0 });
  });

  it("reads the number of labels a migration gave one spelling, and an entry written without it", () => {
    const details = { accounts: 3, categories: 12, transactions: 40, labelSpellingsUnified: 2 };
    expect(parseHistoryDetails("legacy_data_migrated", details)).toEqual(details);
    expect(
      parseHistoryDetails("legacy_data_migrated", { accounts: 3, categories: 12, transactions: 40 }),
    ).not.toHaveProperty("labelSpellingsUnified");
    expect(() =>
      parseHistoryDetails("legacy_data_migrated", { ...details, labelSpellingsUnified: -1 }),
    ).toThrow("labelSpellingsUnified: too_small");
  });

  it("reads the people a migration created and whether it renamed a built-in category, and an entry written without them", () => {
    const details = {
      accounts: 3,
      categories: 12,
      transactions: 40,
      labelSpellingsUnified: 2,
      people: 2,
      builtinRenamed: true,
    };
    expect(parseHistoryDetails("legacy_data_migrated", details)).toEqual(details);
    const older = parseHistoryDetails("legacy_data_migrated", {
      accounts: 3,
      categories: 12,
      transactions: 40,
    });
    expect(older).not.toHaveProperty("people");
    expect(older).not.toHaveProperty("builtinRenamed");
    expect(() => parseHistoryDetails("legacy_data_migrated", { ...details, people: -1 })).toThrow(
      "people: too_small",
    );
  });

  it("reads the number of opening balances a migration moved, and an entry written without it", () => {
    const details = {
      accounts: 3,
      categories: 12,
      transactions: 40,
      labelSpellingsUnified: 2,
      people: 2,
      builtinRenamed: false,
      openingBalances: 7,
    };
    expect(parseHistoryDetails("legacy_data_migrated", details)).toEqual(details);
    const older = parseHistoryDetails("legacy_data_migrated", {
      accounts: 3,
      categories: 12,
      transactions: 40,
      labelSpellingsUnified: 2,
      people: 2,
      builtinRenamed: false,
    });
    expect(older).not.toHaveProperty("openingBalances");
    expect(() =>
      parseHistoryDetails("legacy_data_migrated", { ...details, openingBalances: -1 }),
    ).toThrow("openingBalances: too_small");
    expect(() =>
      parseHistoryDetails("legacy_data_migrated", { ...details, openingBalances: 1.5 }),
    ).toThrow(/openingBalances/);
  });

  it("rejects counts that are negative, fractional or missing, and extra fields", () => {
    for (const details of [
      { accounts: -1, categories: 12, transactions: 0 },
      { accounts: 1.5, categories: 12, transactions: 0 },
      { accounts: "3", categories: 12, transactions: 0 },
      { accounts: 3, categories: 12 },
      { accounts: 3, categories: 12, transactions: 0, comment: "komentarz 1" },
    ]) {
      expect(() => parseHistoryDetails("legacy_data_migrated", details)).toThrow(
        /legacy_data_migrated/,
      );
    }
  });

  it("reads back the details of a withdrawn approval: the same parts, no longer approved", () => {
    const approved = [
      part({ label: "etykieta 1", reportingClass: "business_tax" }),
      part({ amountMinor: LARGE_AMOUNT }),
    ];
    const details = {
      before: approved,
      after: approved.map((snapshot) => ({ ...snapshot, approved: false })),
    };
    const values = historyEntryValues({
      kind: "approval_withdrawn",
      source: "manual",
      transactionId: TRANSACTION_ID,
      details,
    });
    const stored = throughJson(values.details);

    expect(stored).toEqual({
      before: [
        storedPart({ label: "etykieta 1", reportingClass: "business_tax" }),
        storedPart({ amountMinor: LARGE_AMOUNT.toString() }),
      ],
      after: [
        storedPart({ label: "etykieta 1", reportingClass: "business_tax", approved: false }),
        storedPart({ amountMinor: LARGE_AMOUNT.toString(), approved: false }),
      ],
    });
    expect(parseHistoryDetails("approval_withdrawn", stored)).toEqual(details);
  });

  it("reads back the details of a saved split: each part with its amount, label and class", () => {
    const OTHER_CATEGORY_ID = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c2");
    const details = {
      before: [part({ amountMinor: -10000n, approved: false })],
      after: [
        part({ amountMinor: -7000n }),
        part({
          categoryId: OTHER_CATEGORY_ID,
          amountMinor: -LARGE_AMOUNT,
          label: "etykieta 1",
          reportingClass: "business_tax",
        }),
        part({ amountMinor: -1n, reportingClass: "savings_investment" }),
      ],
    };
    const values = historyEntryValues({
      kind: "split_saved",
      source: "manual",
      transactionId: TRANSACTION_ID,
      details,
    });
    const stored = throughJson(values.details);

    expect(values.kind).toBe("split_saved");
    expect(stored).toEqual({
      before: [storedPart({ amountMinor: "-10000", approved: false })],
      after: [
        storedPart({ amountMinor: "-7000" }),
        storedPart({
          categoryId: OTHER_CATEGORY_ID,
          amountMinor: (-LARGE_AMOUNT).toString(),
          label: "etykieta 1",
          reportingClass: "business_tax",
        }),
        storedPart({ amountMinor: "-1", reportingClass: "savings_investment" }),
      ],
    });
    expect(parseHistoryDetails("split_saved", stored)).toEqual(details);
    expect(() =>
      parseHistoryDetails("split_saved", { before: [], after: [storedPart({ id: "x" })] }),
    ).toThrow(/"split_saved".*unrecognized_keys/);
  });

  it("rejects an extra field next to the parts", () => {
    expect(() =>
      parseHistoryDetails("classification_changed", { before: [], after: [], note: "x" }),
    ).toThrow(/\(root\): unrecognized_keys/);
  });

  it("rejects an unknown kind", () => {
    expect(() =>
      // @ts-expect-error Not a kind of history entry.
      parseHistoryDetails("category_renamed", { before: [], after: [] }),
    ).toThrow('Unknown history entry kind "category_renamed".');
  });

  it("reads the ID of a person, and the name only of a deleted one", () => {
    const personId = "019a1b2c-3d4e-7f00-8a00-0000000000e1";
    expect(parseHistoryDetails("person_created", { personId })).toEqual({ personId });
    expect(parseHistoryDetails("person_deleted", { personId, removedName: "osoba A" })).toEqual({
      personId,
      removedName: "osoba A",
    });
    // A name is no field of a person added or renamed: no history of names.
    expect(() =>
      parseHistoryDetails("person_renamed", { personId, name: "osoba A" }),
    ).toThrow('(root): unrecognized_keys');
    expect(() => parseHistoryDetails("person_deleted", { personId })).toThrow(
      "removedName: invalid_type",
    );
    expect(() =>
      parseHistoryDetails("person_created", { personId: "019a1b2c-3d4e-4f00-8a00-0000000000e1" }),
    ).toThrow("personId: invalid_format");
  });
  it("reads the fields of an account, its name only as a snapshot of a deleted one", () => {
    const accountId = "019a1b2c-3d4e-7f00-8a00-0000000000a1";
    const personId = "019a1b2c-3d4e-7f00-8a00-0000000000e1";
    const created = {
      accountId,
      type: "cash",
      currency: "PLN",
      reportingScope: "personal",
      personId,
    };
    expect(parseHistoryDetails("account_created", created)).toEqual(created);
    expect(() => parseHistoryDetails("account_created", { ...created, name: "bank 1" })).toThrow(
      "(root): unrecognized_keys",
    );
    expect(() => parseHistoryDetails("account_created", { ...created, currency: "pln" })).toThrow(
      "currency: invalid_format",
    );

    const updated = {
      accountId,
      nameChanged: false,
      before: { reportingScope: "personal", currency: "PLN" },
      after: { reportingScope: "business", currency: "EUR" },
    };
    expect(parseHistoryDetails("account_updated", updated)).toEqual(updated);
    expect(() =>
      parseHistoryDetails("account_updated", { ...updated, before: { name: "bank 1" } }),
    ).toThrow("before: unrecognized_keys");
    expect(() =>
      parseHistoryDetails("account_updated", { ...updated, after: { type: "card" } }),
    ).toThrow("after.type: invalid_value");

    expect(parseHistoryDetails("account_deleted", { accountId, removedName: "bank 1" })).toEqual({
      accountId,
      removedName: "bank 1",
    });
    expect(() => parseHistoryDetails("account_deleted", { accountId })).toThrow(
      "removedName: invalid_type",
    );
  });

  it("reads the accounts a transaction moved between, and nothing more", () => {
    const moved = {
      fromAccountId: "019a1b2c-3d4e-7f00-8a00-0000000000a1",
      toAccountId: "019a1b2c-3d4e-7f00-8a00-0000000000a2",
    };
    expect(parseHistoryDetails("transaction_account_changed", moved)).toEqual(moved);
    expect(() =>
      parseHistoryDetails("transaction_account_changed", { ...moved, name: "bank 1" }),
    ).toThrow("(root): unrecognized_keys");
    expect(() =>
      parseHistoryDetails("transaction_account_changed", { fromAccountId: moved.fromAccountId }),
    ).toThrow("toAccountId: invalid_type");
  });

  it("reads a transaction added or deleted by hand without its description or comment", () => {
    const snapshot = {
      accountId: "019a1b2c-3d4e-7f00-8a00-0000000000a1",
      bookingDate: "2026-03-10",
      amountMinor: "-1250",
      currency: "PLN",
      parts: [
        {
          categoryId: CATEGORY_ID,
          amountMinor: "-1250",
          label: null,
          reportingClass: "standard",
          approved: true,
        },
      ],
    };
    for (const kind of ["transaction_created", "transaction_deleted"] as const) {
      expect(parseHistoryDetails(kind, snapshot), kind).toEqual({
        ...snapshot,
        amountMinor: -1250n,
        parts: [{ ...snapshot.parts[0], amountMinor: -1250n }],
      });
      expect(() => parseHistoryDetails(kind, { ...snapshot, description: "opis 1" }), kind).toThrow(
        "(root): unrecognized_keys",
      );
      expect(() => parseHistoryDetails(kind, { ...snapshot, bookingDate: "2026-02-30" }), kind).toThrow(
        "bookingDate: invalid_format",
      );
      expect(() => parseHistoryDetails(kind, { ...snapshot, amountMinor: -1250 }), kind).toThrow(
        "amountMinor: invalid_type",
      );
    }
  });

  it("reads a correction of a transaction added by hand with only the fields that changed", () => {
    const updated = {
      before: { bookingDate: "2026-03-10", amountMinor: "-1250" },
      after: { bookingDate: "2026-03-11", amountMinor: "-1500" },
      descriptionChanged: false,
    };
    expect(parseHistoryDetails("transaction_updated", updated)).toEqual({
      before: { bookingDate: "2026-03-10", amountMinor: -1250n },
      after: { bookingDate: "2026-03-11", amountMinor: -1500n },
      descriptionChanged: false,
    });
    const descriptionOnly = { before: {}, after: {}, descriptionChanged: true };
    expect(parseHistoryDetails("transaction_updated", descriptionOnly)).toEqual(descriptionOnly);
    expect(() =>
      parseHistoryDetails("transaction_updated", { ...descriptionOnly, after: { description: "x" } }),
    ).toThrow("after: unrecognized_keys");
    expect(() =>
      parseHistoryDetails("transaction_updated", { before: {}, after: {} }),
    ).toThrow("descriptionChanged: invalid_type");

    // A new amount that moved the one part records it before and after.
    const part = {
      categoryId: "01900000-0000-7000-8000-000000000001",
      amountMinor: "-1250",
      label: null,
      reportingClass: "standard",
      approved: true,
    };
    const withPart = parseHistoryDetails("transaction_updated", {
      ...updated,
      parts: { before: [part], after: [{ ...part, amountMinor: "-1500" }] },
    });
    expect(withPart.parts).toEqual({
      before: [{ ...part, amountMinor: -1250n }],
      after: [{ ...part, amountMinor: -1500n }],
    });
    expect(() =>
      parseHistoryDetails("transaction_updated", { ...updated, parts: { before: [part] } }),
    ).toThrow("parts.after: invalid_type");
  });

  it("reads a merge of accounts with the numbers it moved and the name of the account gone", () => {
    const merged = {
      sourceId: "019a1b2c-3d4e-7f00-8a00-0000000000a1",
      targetId: "019a1b2c-3d4e-7f00-8a00-0000000000a2",
      removedName: "bank 1",
      transactions: 12,
      legacyMapRows: 1,
    };
    expect(parseHistoryDetails("account_merged", merged)).toEqual(merged);
    expect(() =>
      parseHistoryDetails("account_merged", { ...merged, currency: "PLN" }),
    ).toThrow("(root): unrecognized_keys");
    expect(() => parseHistoryDetails("account_merged", { ...merged, transactions: -1 })).toThrow(
      "transactions: too_small",
    );
    expect(() => parseHistoryDetails("account_merged", { ...merged, removedName: undefined })).toThrow(
      "removedName: invalid_type",
    );
  });

  it("reads a merge of accounts with the opening balances it summed and deleted, and one written before them", () => {
    // Written before the opening balances: no such fields.
    const before = {
      sourceId: "019a1b2c-3d4e-7f00-8a00-0000000000a1",
      targetId: "019a1b2c-3d4e-7f00-8a00-0000000000a2",
      removedName: "bank 1",
      transactions: 3,
      legacyMapRows: 0,
    };
    expect(parseHistoryDetails("account_merged", before)).toEqual(before);
    const merged = { ...before, openingBalancesSummed: 2, openingBalancesDropped: 1 };
    expect(parseHistoryDetails("account_merged", merged)).toEqual(merged);
    expect(() =>
      parseHistoryDetails("account_merged", { ...merged, openingBalancesSummed: -1 }),
    ).toThrow("openingBalancesSummed: too_small");
    expect(() =>
      parseHistoryDetails("account_merged", { ...merged, openingBalancesDropped: 1.5 }),
    ).toThrow("openingBalancesDropped: invalid_type");
    const moved = { ...merged, bankMappingsMoved: 1 };
    expect(parseHistoryDetails("account_merged", moved)).toEqual(moved);
    expect(() =>
      parseHistoryDetails("account_merged", { ...merged, bankMappingsMoved: -1 }),
    ).toThrow("bankMappingsMoved: too_small");
  });

  it("reads a move of a category with the roots it left and went under, null for the roots", () => {
    const moved = {
      categoryId: "019a1b2c-3d4e-7f00-8a00-0000000000c1",
      fromParentId: "019a1b2c-3d4e-7f00-8a00-0000000000c2",
      toParentId: null,
    };
    expect(parseHistoryDetails("category_moved", moved)).toEqual(moved);
    expect(() => parseHistoryDetails("category_moved", { ...moved, name: "Kategoria A" })).toThrow(
      "(root): unrecognized_keys",
    );
    expect(() =>
      parseHistoryDetails("category_moved", {
        ...moved,
        toParentId: undefined,
      }),
    ).toThrow("toParentId: invalid_type");
  });

  it("reads a merge of categories with its numbers, the name of the category gone and the kind", () => {
    const merged = {
      sourceId: "019a1b2c-3d4e-7f00-8a00-0000000000c1",
      targetId: "019a1b2c-3d4e-7f00-8a00-0000000000c2",
      removedName: "Kategoria A",
      parts: 4,
      legacyResults: 2,
      labelsAssigned: 3,
      labelsUnified: 1,
      kindChanged: { before: "expense", after: "income" },
    };
    expect(parseHistoryDetails("category_merged", merged)).toEqual(merged);
    expect(parseHistoryDetails("category_merged", { ...merged, kindChanged: null })).toEqual({
      ...merged,
      kindChanged: null,
    });
    expect(() =>
      parseHistoryDetails("category_merged", {
        ...merged,
        labels: ["Etykieta 1"],
      }),
    ).toThrow("(root): unrecognized_keys");
    expect(() => parseHistoryDetails("category_merged", { ...merged, parts: -1 })).toThrow(
      "parts: too_small",
    );
    expect(() =>
      parseHistoryDetails("category_merged", {
        ...merged,
        kindChanged: { before: "expense", after: "mixed" },
      }),
    ).toThrow("kindChanged.after: invalid_value");
  });

  it("reads the labels of a category given one spelling, with their old spellings and parts", () => {
    const unified = {
      categoryId: "019a1b2c-3d4e-7f00-8a00-0000000000c1",
      labels: [
        { from: ["etykieta 1", "ETYKIETA 1"], to: "Etykieta 1", parts: 3 },
        { from: ["etykieta 2"], to: "Etykieta 2", parts: 1 },
      ],
    };
    expect(parseHistoryDetails("label_spellings_unified", unified)).toEqual(unified);
    expect(() =>
      parseHistoryDetails("label_spellings_unified", { ...unified, description: "opis 1" }),
    ).toThrow("(root): unrecognized_keys");
    expect(() =>
      parseHistoryDetails("label_spellings_unified", {
        ...unified,
        labels: [{ from: ["etykieta 1"], to: "Etykieta 1", parts: 0 }],
      }),
    ).toThrow("labels.0.parts: too_small");
    expect(() =>
      parseHistoryDetails("label_spellings_unified", { ...unified, categoryId: "kategoria" }),
    ).toThrow("categoryId");
  });

  it("reads the person and scope of a transaction before and after, null for the account's", () => {
    const personId = "019a1b2c-3d4e-7f00-8a00-0000000000e1";
    const person = { before: null, after: personId };
    expect(parseHistoryDetails("transaction_person_changed", person)).toEqual(person);
    expect(() =>
      parseHistoryDetails("transaction_person_changed", { ...person, name: "osoba A" }),
    ).toThrow("(root): unrecognized_keys");
    expect(() => parseHistoryDetails("transaction_person_changed", { before: null })).toThrow(
      "after: invalid_type",
    );

    const scope = { before: "personal", after: null };
    expect(parseHistoryDetails("transaction_scope_changed", scope)).toEqual(scope);
    expect(() =>
      parseHistoryDetails("transaction_scope_changed", { ...scope, after: "private" }),
    ).toThrow("after: invalid_value");
  });

  it("reads old entries that hold the retired reporting scope excluded", () => {
    const accountId = "019a1b2c-3d4e-7f00-8a00-0000000000a1";
    const personId = "019a1b2c-3d4e-7f00-8a00-0000000000e1";
    const created = {
      accountId,
      type: "liability",
      currency: "PLN",
      reportingScope: "excluded",
      personId,
    };
    expect(parseHistoryDetails("account_created", created)).toEqual(created);

    const updated = {
      accountId,
      nameChanged: false,
      before: { reportingScope: "personal" },
      after: { reportingScope: "excluded" },
    };
    expect(parseHistoryDetails("account_updated", updated)).toEqual(updated);

    const scope = { before: "business", after: "excluded" };
    expect(parseHistoryDetails("transaction_scope_changed", scope)).toEqual(scope);
  });

  it("reads only what happened to a comment, never its text", () => {
    for (const change of ["added", "changed", "removed"]) {
      expect(parseHistoryDetails("transaction_comment_changed", { change })).toEqual({ change });
    }
    expect(() =>
      parseHistoryDetails("transaction_comment_changed", { change: "added", text: "notatka" }),
    ).toThrow("(root): unrecognized_keys");
    expect(() => parseHistoryDetails("transaction_comment_changed", { change: "edited" })).toThrow(
      "change: invalid_value",
    );
  });
});

describe("historyEntryValues", () => {
  it("gives the row to insert with the details in their stored form", () => {
    const entry: NewHistoryEntry = {
      kind: "classification_changed",
      source: "manual",
      transactionId: TRANSACTION_ID,
      details: {
        before: [part({ approved: false })],
        after: [part({ amountMinor: LARGE_AMOUNT, label: "etykieta 1" })],
      },
    };

    expect(historyEntryValues(entry)).toEqual({
      kind: "classification_changed",
      source: "manual",
      transactionId: TRANSACTION_ID,
      batchId: null,
      details: {
        before: [storedPart({ approved: false })],
        after: [storedPart({ amountMinor: LARGE_AMOUNT.toString(), label: "etykieta 1" })],
      },
    });
  });

  it("names the kind and the field of a mismatch, never its value", () => {
    const secret = "etykieta prywatna 1";
    const entry = {
      kind: "classification_assigned",
      source: "manual",
      transactionId: TRANSACTION_ID,
      details: { before: [], after: [{ ...part({ label: secret }), comment: secret }] },
    } as unknown as NewHistoryEntry;

    let message = "";
    try {
      historyEntryValues(entry);
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }
    expect(message).toMatch(/classification_assigned/);
    expect(message).toMatch(/after\.0: unrecognized_keys/);
    expect(message).not.toContain(secret);
  });

  it("rejects details of another kind", () => {
    const entry = {
      kind: "legacy_data_migrated",
      source: "migration",
      transactionId: null,
      details: { before: [], after: [] },
    } as unknown as NewHistoryEntry;

    expect(() => historyEntryValues(entry)).toThrow(/legacy_data_migrated/);
  });

  it("rejects a count that is not an integer", () => {
    expect(() =>
      historyEntryValues({
        kind: "legacy_data_migrated",
        source: "migration",
        transactionId: null,
        details: { accounts: 1, categories: 2, transactions: 0.5 },
      }),
    ).toThrow(/transactions/);
  });
});

describe("opening balance entries", () => {
  const KINDS = [
    "opening_balance_set",
    "opening_balance_computed_accepted",
    "opening_balance_difference_kept",
    "opening_balance_deleted",
  ] as const;

  /** A change of a balance in its stored form. */
  const stored = {
    accountId: ACCOUNT_ID,
    month: "2026-03",
    currency: "PLN",
    before: { amountMinor: "-123456", source: "migrated", keptComputedMinor: "100000" },
    after: { amountMinor: LARGE_AMOUNT.toString(), source: "manual", keptComputedMinor: null },
  };

  it.each(KINDS)("reads %s with the amounts as bigint, exactly", (kind) => {
    expect(parseHistoryDetails(kind, stored)).toEqual({
      ...stored,
      before: { amountMinor: -123456n, source: "migrated", keptComputedMinor: 100000n },
      after: { amountMinor: LARGE_AMOUNT, source: "manual", keptComputedMinor: null },
    });
  });

  it("writes the amounts as text of digits and reads them back the same", () => {
    const entry: NewHistoryEntry = {
      kind: "opening_balance_difference_kept",
      source: "manual",
      transactionId: null,
      details: {
        accountId: ACCOUNT_ID,
        month: "2026-03",
        currency: "PLN",
        before: { amountMinor: -LARGE_AMOUNT, source: "manual", keptComputedMinor: null },
        after: { amountMinor: -LARGE_AMOUNT, source: "manual", keptComputedMinor: LARGE_AMOUNT },
      },
    };
    const values = historyEntryValues(entry);
    expect(values.details).toEqual({
      accountId: ACCOUNT_ID,
      month: "2026-03",
      currency: "PLN",
      before: { amountMinor: (-LARGE_AMOUNT).toString(), source: "manual", keptComputedMinor: null },
      after: {
        amountMinor: (-LARGE_AMOUNT).toString(),
        source: "manual",
        keptComputedMinor: LARGE_AMOUNT.toString(),
      },
    });
    expect(
      parseHistoryDetails("opening_balance_difference_kept", throughJson(values.details)),
    ).toEqual(entry.details);
  });

  it("reads no balance before a first one and none after a delete", () => {
    const first = { ...stored, before: null };
    expect(parseHistoryDetails("opening_balance_set", first).before).toBeNull();
    const deleted = { ...stored, after: null };
    expect(parseHistoryDetails("opening_balance_deleted", deleted).after).toBeNull();
  });

  it("rejects the name of the account and any other field the schema does not name", () => {
    expect(() =>
      parseHistoryDetails("opening_balance_set", { ...stored, accountName: "bank 1" }),
    ).toThrow("(root): unrecognized_keys");
    expect(() =>
      parseHistoryDetails("opening_balance_set", {
        ...stored,
        after: { ...stored.after, comment: "notatka 1" },
      }),
    ).toThrow("after: unrecognized_keys");
  });

  it("rejects an amount as a JSON number, a month that is not YYYY-MM and an unknown source", () => {
    expect(() =>
      parseHistoryDetails("opening_balance_set", {
        ...stored,
        after: { ...stored.after, amountMinor: 1250 },
      }),
    ).toThrow("after.amountMinor: invalid_type");
    expect(() =>
      parseHistoryDetails("opening_balance_set", { ...stored, month: "2026-03-01" }),
    ).toThrow("month: invalid_format");
    expect(() =>
      parseHistoryDetails("opening_balance_set", {
        ...stored,
        before: { ...stored.before, source: "computed" },
      }),
    ).toThrow("before.source: invalid_value");
    expect(() =>
      parseHistoryDetails("opening_balance_set", { ...stored, currency: "pln" }),
    ).toThrow("currency: invalid_format");
  });
});

describe("the entries of the connections to banks", () => {
  const CONNECTION = "019a1b2c-3d4e-7f00-8a00-0000000000b1";
  const BANK_ACCOUNT = "019a1b2c-3d4e-7f00-8a00-0000000000b2";

  it("reads a bank connected with its numbers of accounts, never the name of the bank", () => {
    const connected = { connectionId: CONNECTION, accounts: 2, businessAccounts: 1 };
    expect(parseHistoryDetails("bank_connected", connected)).toEqual(connected);
    expect(() =>
      parseHistoryDetails("bank_connected", { ...connected, bankName: "bank 1" }),
    ).toThrow("(root): unrecognized_keys");
    expect(() =>
      parseHistoryDetails("bank_connected", { ...connected, accounts: -1 }),
    ).toThrow("accounts: too_small");
  });

  it("reads the choices of the accounts of a bank before and after, with a date or none", () => {
    const assigned = {
      connectionId: CONNECTION,
      changes: [
        {
          connectionAccountId: BANK_ACCOUNT,
          before: { mapping: "unassigned" },
          after: { mapping: "assigned", accountId: ACCOUNT_ID, fetchFrom: "2026-03-01" },
        },
      ],
    };
    expect(parseHistoryDetails("bank_accounts_assigned", assigned)).toEqual(assigned);
    expect(() =>
      parseHistoryDetails("bank_accounts_assigned", { ...assigned, changes: [] }),
    ).toThrow("changes: too_small");
    expect(() =>
      parseHistoryDetails("bank_accounts_assigned", {
        ...assigned,
        changes: [{ ...assigned.changes[0], after: { mapping: "skipped" } }],
      }),
    ).toThrow("changes.0.after.mapping: invalid_value");
    expect(() =>
      parseHistoryDetails("bank_accounts_assigned", {
        ...assigned,
        changes: [
          { ...assigned.changes[0], after: { ...assigned.changes[0].after, fetchFrom: "1.03.2026" } },
        ],
      }),
    ).toThrow("changes.0.after.fetchFrom: invalid_format");
    expect(() =>
      parseHistoryDetails("bank_accounts_assigned", {
        ...assigned,
        changes: [{ ...assigned.changes[0], maskedNumber: "**** 1234" }],
      }),
    ).toThrow("changes.0: unrecognized_keys");
  });

  it("reads a download with its numbers and accounts, never a description or the bank", () => {
    const completed = {
      connectionId: CONNECTION,
      runId: "019a1b2c-3d4e-7f00-8a00-0000000000b4",
      trigger: "scheduled",
      inserted: 3,
      counterpartiesFilled: 0,
      held: 1,
      accountIds: [ACCOUNT_ID],
    };
    expect(parseHistoryDetails("bank_sync_completed", completed)).toEqual(completed);
    expect(() =>
      parseHistoryDetails("bank_sync_completed", { ...completed, description: "opis 1" }),
    ).toThrow("(root): unrecognized_keys");
    expect(() =>
      parseHistoryDetails("bank_sync_completed", { ...completed, trigger: "chat" }),
    ).toThrow("trigger: invalid_value");
    expect(() =>
      parseHistoryDetails("bank_sync_completed", { ...completed, inserted: -1 }),
    ).toThrow("inserted: too_small");
    expect(() =>
      parseHistoryDetails("bank_sync_completed", { ...completed, accountIds: [] }),
    ).toThrow("accountIds: too_small");
  });

  it("reads a decision about a transaction of a bank, never a description or a name", () => {
    const applied = {
      heldRecordId: "019a1b2c-3d4e-7f00-8a00-0000000000b5",
      reason: "changed",
      decision: "apply",
      accountId: ACCOUNT_ID,
      change: {
        before: { bookingDate: "2026-03-10", amountMinor: "-12000" },
        after: { bookingDate: "2026-04-01", amountMinor: "-12500" },
        descriptionChanged: true,
        counterpartyChanged: false,
      },
    };
    expect(parseHistoryDetails("bank_record_resolved", applied)).toEqual({
      ...applied,
      change: {
        ...applied.change,
        before: { bookingDate: "2026-03-10", amountMinor: -12000n },
        after: { bookingDate: "2026-04-01", amountMinor: -12500n },
      },
    });
    const skipped = {
      heldRecordId: "019a1b2c-3d4e-7f00-8a00-0000000000b5",
      reason: "uncertain",
      decision: "skip",
      accountId: ACCOUNT_ID,
    };
    expect(parseHistoryDetails("bank_record_resolved", skipped)).toEqual(skipped);
    expect(() =>
      parseHistoryDetails("bank_record_resolved", { ...skipped, description: "opis 1" }),
    ).toThrow("(root): unrecognized_keys");
    expect(() =>
      parseHistoryDetails("bank_record_resolved", { ...skipped, decision: "ignore" }),
    ).toThrow("decision: invalid_value");
    expect(() =>
      parseHistoryDetails("bank_record_resolved", {
        ...applied,
        change: { ...applied.change, counterpartyName: "sklep 1" },
      }),
    ).toThrow("change: unrecognized_keys");
    expect(() =>
      parseHistoryDetails("bank_record_resolved", {
        ...applied,
        change: { ...applied.change, before: { amountMinor: -12000 } },
      }),
    ).toThrow("change.before.amountMinor: invalid_type");
  });

  it("reads a removed connection with the name of its bank only when the consent was revoked", () => {
    const deleted = {
      connectionId: CONNECTION,
      consentRevoked: true,
      bankName: "bank 1",
      accountIds: [ACCOUNT_ID],
    };
    expect(parseHistoryDetails("bank_connection_removed", deleted)).toEqual(deleted);
    const kept = { connectionId: CONNECTION, consentRevoked: false, accountIds: [] };
    expect(parseHistoryDetails("bank_connection_removed", kept)).toEqual(kept);
    expect(() =>
      parseHistoryDetails("bank_connection_removed", { ...kept, bankName: "bank 1" }),
    ).toThrow("(root): unrecognized_keys");
    expect(() =>
      parseHistoryDetails("bank_connection_removed", { ...deleted, bankName: undefined }),
    ).toThrow("bankName: invalid_type");
    expect(() =>
      parseHistoryDetails("bank_connection_removed", { ...deleted, sessionId: "session-1" }),
    ).toThrow("(root): unrecognized_keys");
    expect(() =>
      parseHistoryDetails("bank_connection_removed", { ...deleted, consentRevoked: "yes" }),
    ).toThrow();
  });

  it("reads a renewed connection with its numbers of accounts and nothing of the session", () => {
    const renewed = {
      connectionId: CONNECTION,
      accountsKept: 2,
      accountsNew: 1,
      accountsMissing: 1,
      accountIds: [ACCOUNT_ID],
    };
    expect(parseHistoryDetails("bank_connection_renewed", renewed)).toEqual(renewed);
    expect(
      parseHistoryDetails("bank_connection_renewed", { ...renewed, accountIds: [] }),
    ).toEqual({ ...renewed, accountIds: [] });
    expect(() =>
      parseHistoryDetails("bank_connection_renewed", { ...renewed, sessionId: "session-1" }),
    ).toThrow("(root): unrecognized_keys");
    expect(() =>
      parseHistoryDetails("bank_connection_renewed", { ...renewed, bankName: "bank 1" }),
    ).toThrow("(root): unrecognized_keys");
    expect(() =>
      parseHistoryDetails("bank_connection_renewed", { ...renewed, accountsKept: -1 }),
    ).toThrow("accountsKept");
    expect(() =>
      parseHistoryDetails("bank_connection_renewed", { ...renewed, accountsNew: 1.5 }),
    ).toThrow("accountsNew");
  });
});

describe("the entry of a saved plan of a month", () => {
  const item = {
    categoryId: CATEGORY_ID,
    label: "Etykieta 1",
    amountMinor: "15000",
    reportingClass: "standard",
    planningMethod: "historical_median",
    lookbackMonths: 12,
  };
  const saved = {
    budgetId: "019a1b2c-3d4e-7f00-8a00-0000000000f1",
    month: "2026-03",
    currency: "PLN",
    created: true,
    added: [item],
    removed: [],
    changed: [
      {
        before: { ...item, label: null, planningMethod: "manual", lookbackMonths: null },
        after: { ...item, label: null, amountMinor: "20000", planningMethod: "manual", lookbackMonths: null },
        noteChanged: true,
      },
    ],
  };

  it("reads the items added, removed and changed with their amounts as bigint", () => {
    const details = parseHistoryDetails("budget_saved", saved);
    expect(details.added[0].amountMinor).toBe(15000n);
    expect(details.changed[0].after.amountMinor).toBe(20000n);
    expect(details.changed[0].noteChanged).toBe(true);
  });

  it("refuses a note, an unknown field and months of history out of range", () => {
    expect(() =>
      parseHistoryDetails("budget_saved", { ...saved, added: [{ ...item, note: "Notatka 1" }] }),
    ).toThrow("added.0: unrecognized_keys");
    expect(() => parseHistoryDetails("budget_saved", { ...saved, description: "x" })).toThrow(
      "(root): unrecognized_keys",
    );
    expect(() =>
      parseHistoryDetails("budget_saved", { ...saved, added: [{ ...item, lookbackMonths: 25 }] }),
    ).toThrow("added.0.lookbackMonths");
    expect(() => parseHistoryDetails("budget_saved", { ...saved, month: "2026-03-01" })).toThrow(
      "month",
    );
  });
});

describe("the entries of fixed items", () => {
  const terms = {
    effectiveFrom: "2026-04-01",
    amountMinor: "5000",
    categoryId: CATEGORY_ID,
    label: "Etykieta 1",
    reportingClass: "standard",
    accountId: null,
  };
  const changed = {
    itemId: "019a1b2c-3d4e-7f00-8a00-0000000000f2",
    currency: "PLN",
    fromMonth: "2026-04",
    before: { ...terms, effectiveFrom: "2026-03-01" },
    after: { ...terms, amountMinor: "6000" },
    replacedLaterTerms: 1,
    nameChanged: true,
    noteChanged: false,
    schedule: {
      before: { frequency: "monthly", interval: 1, startDate: "2026-03-31", endDate: null },
      after: { frequency: "monthly", interval: 3, startDate: "2026-03-31", endDate: "2026-12-31" },
    },
  };

  it("reads the terms with their amounts as bigint", () => {
    const details = parseHistoryDetails("fixed_item_changed", changed);
    expect(details.before.amountMinor).toBe(5000n);
    expect(details.after.amountMinor).toBe(6000n);
    expect(details.schedule?.after.interval).toBe(3);
  });

  it("refuses a name or a note, an interval out of range and a month as a date", () => {
    expect(() => parseHistoryDetails("fixed_item_changed", { ...changed, name: "x" })).toThrow(
      "(root): unrecognized_keys",
    );
    expect(() =>
      parseHistoryDetails("fixed_item_changed", {
        ...changed,
        schedule: { ...changed.schedule, after: { ...changed.schedule.after, interval: 121 } },
      }),
    ).toThrow("schedule.after.interval");
    expect(() =>
      parseHistoryDetails("fixed_item_changed", { ...changed, fromMonth: "2026-04-01" }),
    ).toThrow("fromMonth");
  });

  it("reads another amount of an occurrence as bigint and refuses a note", () => {
    const set = {
      itemId: changed.itemId,
      currency: "PLN",
      dueDate: "2026-04-30",
      before: { skipped: false, amountMinor: null },
      after: { skipped: false, amountMinor: "7000" },
      categoryId: CATEGORY_ID,
      accountId: null,
    };
    expect(parseHistoryDetails("fixed_occurrence_set", set).after.amountMinor).toBe(7000n);
    expect(() =>
      parseHistoryDetails("fixed_occurrence_set", { ...set, note: "Notatka 1" }),
    ).toThrow("(root): unrecognized_keys");
  });
});

describe("the entries of tags", () => {
  const tagId = "019a1b2c-3d4e-7f00-8a00-0000000000f4";
  const otherTagId = "019a1b2c-3d4e-7f00-8a00-0000000000f5";

  it("reads the name of a tag only when it is deleted", () => {
    const created = { tagId, color: "tag_16" };
    expect(parseHistoryDetails("tag_created", created)).toEqual(created);
    expect(parseHistoryDetails("tag_renamed", { tagId })).toEqual({ tagId });
    const recolored = { tagId, before: "tag_1", after: "tag_2" };
    expect(parseHistoryDetails("tag_recolored", recolored)).toEqual(recolored);
    const deleted = { tagId, removedName: "wyjazd A", transactions: 0 };
    expect(parseHistoryDetails("tag_deleted", deleted)).toEqual(deleted);

    expect(() => parseHistoryDetails("tag_created", { ...created, name: "wyjazd A" })).toThrow(
      "(root): unrecognized_keys",
    );
    expect(() => parseHistoryDetails("tag_renamed", { tagId, name: "wyjazd A" })).toThrow(
      "(root): unrecognized_keys",
    );
    expect(() => parseHistoryDetails("tag_created", { tagId, color: "tag_17" })).toThrow(
      "color: invalid_value",
    );
    expect(() => parseHistoryDetails("tag_deleted", { ...deleted, transactions: -1 })).toThrow(
      "transactions: too_small",
    );
  });

  it("reads the tags put on a transaction and taken off it, at least one in total", () => {
    for (const details of [
      { added: [tagId], removed: [] },
      { added: [], removed: [tagId] },
      { added: [tagId], removed: [otherTagId] },
    ]) {
      expect(parseHistoryDetails("transaction_tags_changed", details)).toEqual(details);
    }
    expect(() =>
      parseHistoryDetails("transaction_tags_changed", { added: [], removed: [] }),
    ).toThrow("(root): custom");
    expect(() => parseHistoryDetails("transaction_tags_changed", { added: [tagId] })).toThrow(
      "removed: invalid_type",
    );
    expect(() =>
      parseHistoryDetails("transaction_tags_changed", {
        added: [tagId],
        removed: [],
        names: ["wyjazd A"],
      }),
    ).toThrow("(root): unrecognized_keys");
  });

  it("reads the tags of a deleted transaction, and an entry written before the tags", () => {
    const deleted = {
      accountId: ACCOUNT_ID,
      bookingDate: "2026-03-15",
      amountMinor: "-1250",
      currency: "PLN",
      parts: [],
    };
    expect(parseHistoryDetails("transaction_deleted", deleted).tagIds).toBeUndefined();
    expect(parseHistoryDetails("transaction_deleted", { ...deleted, tagIds: [tagId] }).tagIds).toEqual(
      [tagId],
    );
    expect(() => parseHistoryDetails("transaction_deleted", { ...deleted, tagIds: [] })).toThrow(
      "tagIds: too_small",
    );
  });
});
