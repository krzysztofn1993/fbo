import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";

import { historyEntryKind, historySubjectKind } from "@/lib/db/schema";
import { HISTORY_AREAS } from "@/lib/history/areas";
import { historyDetailsSchemas, type NewHistoryEntry } from "@/lib/history/entries";
import {
  type HistorySubject,
  type HistorySubjectKind,
  HistorySubjectSchema,
  historyKinds,
  subjectsOf,
} from "@/lib/history/kinds";
import {
  type AccountId,
  AccountIdSchema,
  BankConnectionAccountIdSchema,
  BankConnectionIdSchema,
  BankHeldRecordIdSchema,
  BankSyncRunIdSchema,
  BudgetIdSchema,
  type CategoryId,
  CategoryIdSchema,
  type ClassificationRuleId,
  ClassificationRuleIdSchema,
  type FixedPlanItemId,
  FixedPlanItemIdSchema,
  type PersonId,
  PersonIdSchema,
  type TagId,
  TagIdSchema,
  TransactionIdSchema,
} from "@/lib/ids";

const ACCOUNT_ID = "019a1b2c-3d4e-7f00-8a00-0000000000a1";
const CATEGORY_ID = "019a1b2c-3d4e-7f00-8a00-0000000000c1";
const PERSON_ID = "019a1b2c-3d4e-7f00-8a00-0000000000e1";
const PERSON = PersonIdSchema.parse(PERSON_ID);
const OTHER_PERSON = PersonIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000e2");
const ACCOUNT = AccountIdSchema.parse(ACCOUNT_ID);
const OTHER_ACCOUNT = AccountIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000a2");
const TRANSACTION_ID = TransactionIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000d1");
const CONNECTION = BankConnectionIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000b1");
const BANK_ACCOUNT = BankConnectionAccountIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000b2");
const OTHER_BANK_ACCOUNT = BankConnectionAccountIdSchema.parse(
  "019a1b2c-3d4e-7f00-8a00-0000000000b3",
);
const SYNC_RUN = BankSyncRunIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000b4");
const HELD_RECORD = BankHeldRecordIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000b5");
const CATEGORY = CategoryIdSchema.parse(CATEGORY_ID);
const OTHER_CATEGORY = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c2");
const BUDGET = BudgetIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000f1");
const FIXED_ITEM_ID = "019a1b2c-3d4e-7f00-8a00-0000000000f2";
const FIXED_ITEM = FixedPlanItemIdSchema.parse(FIXED_ITEM_ID);
const RULE_ID = "019a1b2c-3d4e-7f00-8a00-0000000000f3";
const RULE = ClassificationRuleIdSchema.parse(RULE_ID);
const TAG_ID = "019a1b2c-3d4e-7f00-8a00-0000000000f4";
const TAG = TagIdSchema.parse(TAG_ID);
const OTHER_TAG = TagIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000f5");

/** A rule on a labeled category, narrowed to expenses on one account. */
const RULE_DETAILS = {
  ruleId: RULE,
  kind: "description_pattern",
  categoryId: CATEGORY,
  label: "Etykieta 1",
  reportingClass: "standard",
  priority: 100,
  direction: "expense",
  accountId: ACCOUNT,
  origin: "manual",
} as const;

/** The terms of a fixed item, without an account. */
const FIXED_TERMS = {
  effectiveFrom: "2026-03-01",
  amountMinor: 5000n,
  categoryId: CATEGORY,
  label: null,
  reportingClass: "standard",
  accountId: null,
} as const;

/** A monthly schedule of a fixed item. */
const FIXED_SCHEDULE = {
  frequency: "monthly",
  interval: 1,
  startDate: "2026-03-10",
  endDate: null,
} as const;

/** An item of a budget in the details of a save of a plan. */
const BUDGET_ITEM = {
  categoryId: CATEGORY,
  label: null,
  amountMinor: 10000n,
  reportingClass: "standard",
  planningMethod: "manual",
  lookbackMonths: null,
} as const;

const PART = {
  categoryId: CategoryIdSchema.parse(CATEGORY_ID),
  amountMinor: -1250n,
  label: null,
  reportingClass: "standard",
  approved: true,
} as const;

/** One valid entry of every kind. */
const ENTRIES: { [K in NewHistoryEntry["kind"]]: Extract<NewHistoryEntry, { kind: K }> } = {
  classification_assigned: {
    kind: "classification_assigned",
    source: "manual",
    transactionId: TRANSACTION_ID,
    details: { before: [], after: [PART] },
  },
  classification_changed: {
    kind: "classification_changed",
    source: "manual",
    transactionId: TRANSACTION_ID,
    details: { before: [PART], after: [{ ...PART, reportingClass: "business_expense" }] },
  },
  classification_approved: {
    kind: "classification_approved",
    source: "manual",
    transactionId: TRANSACTION_ID,
    details: { before: [{ ...PART, approved: false }], after: [PART] },
  },
  legacy_data_migrated: {
    kind: "legacy_data_migrated",
    source: "migration",
    transactionId: null,
    details: { accounts: 2, categories: 5, transactions: 40 },
  },
  approval_withdrawn: {
    kind: "approval_withdrawn",
    source: "manual",
    transactionId: TRANSACTION_ID,
    details: { before: [PART], after: [{ ...PART, approved: false }] },
  },
  split_saved: {
    kind: "split_saved",
    source: "manual",
    transactionId: TRANSACTION_ID,
    details: {
      before: [PART],
      after: [
        { ...PART, amountMinor: -1000n },
        { ...PART, amountMinor: -250n },
      ],
    },
  },
  person_created: {
    kind: "person_created",
    source: "manual",
    transactionId: null,
    details: { personId: PERSON },
  },
  person_renamed: {
    kind: "person_renamed",
    source: "manual",
    transactionId: null,
    details: { personId: PERSON },
  },
  person_deleted: {
    kind: "person_deleted",
    source: "manual",
    transactionId: null,
    details: { personId: PERSON, removedName: "osoba A" },
  },
  account_created: {
    kind: "account_created",
    source: "manual",
    transactionId: null,
    details: {
      accountId: ACCOUNT,
      type: "cash",
      currency: "PLN",
      reportingScope: "personal",
      personId: PERSON,
    },
  },
  account_updated: {
    kind: "account_updated",
    source: "manual",
    transactionId: null,
    details: {
      accountId: ACCOUNT,
      nameChanged: true,
      before: { reportingScope: "personal", personId: PERSON },
      after: { reportingScope: "business", personId: OTHER_PERSON },
    },
  },
  account_deleted: {
    kind: "account_deleted",
    source: "manual",
    transactionId: null,
    details: { accountId: ACCOUNT, removedName: "bank 1" },
  },
  transaction_person_changed: {
    kind: "transaction_person_changed",
    source: "manual",
    transactionId: TRANSACTION_ID,
    details: { before: PERSON, after: OTHER_PERSON },
  },
  transaction_scope_changed: {
    kind: "transaction_scope_changed",
    source: "manual",
    transactionId: TRANSACTION_ID,
    details: { before: null, after: "business" },
  },
  transaction_comment_changed: {
    kind: "transaction_comment_changed",
    source: "manual",
    transactionId: TRANSACTION_ID,
    details: { change: "added" },
  },
  transaction_account_changed: {
    kind: "transaction_account_changed",
    source: "manual",
    transactionId: TRANSACTION_ID,
    details: { fromAccountId: ACCOUNT, toAccountId: OTHER_ACCOUNT },
  },
  account_merged: {
    kind: "account_merged",
    source: "manual",
    transactionId: null,
    details: {
      sourceId: ACCOUNT,
      targetId: OTHER_ACCOUNT,
      removedName: "bank 1",
      transactions: 3,
      legacyMapRows: 1,
    },
  },
  transaction_created: {
    kind: "transaction_created",
    source: "manual",
    transactionId: TRANSACTION_ID,
    details: {
      accountId: ACCOUNT,
      bookingDate: "2026-03-10",
      amountMinor: -1250n,
      currency: "PLN",
      parts: [PART],
    },
  },
  transaction_updated: {
    kind: "transaction_updated",
    source: "manual",
    transactionId: TRANSACTION_ID,
    details: {
      before: { amountMinor: -1250n },
      after: { amountMinor: -1500n },
      descriptionChanged: true,
    },
  },
  transaction_deleted: {
    kind: "transaction_deleted",
    source: "manual",
    transactionId: TRANSACTION_ID,
    details: {
      accountId: ACCOUNT,
      bookingDate: "2026-03-10",
      amountMinor: -1250n,
      currency: "PLN",
      parts: [],
    },
  },
  label_spellings_unified: {
    kind: "label_spellings_unified",
    source: "migration",
    transactionId: null,
    details: {
      categoryId: CategoryIdSchema.parse(CATEGORY_ID),
      labels: [{ from: ["etykieta 1", "ETYKIETA 1"], to: "Etykieta 1", parts: 3 }],
    },
  },
  category_created: {
    kind: "category_created",
    source: "manual",
    transactionId: null,
    details: { categoryId: CATEGORY, parentId: OTHER_CATEGORY, kind: "expense", type: "standard" },
  },
  category_updated: {
    kind: "category_updated",
    source: "manual",
    transactionId: null,
    details: {
      categoryId: CATEGORY,
      nameChanged: true,
      before: { kind: "expense" },
      after: { kind: "income" },
    },
  },
  category_reordered: {
    kind: "category_reordered",
    source: "manual",
    transactionId: null,
    details: { categoryId: CATEGORY, fromPosition: 2, toPosition: 1 },
  },
  category_labels_enabled: {
    kind: "category_labels_enabled",
    source: "manual",
    transactionId: null,
    details: { categoryId: CATEGORY, parts: 4 },
  },
  category_labels_disabled: {
    kind: "category_labels_disabled",
    source: "manual",
    transactionId: null,
    details: { categoryId: CATEGORY, parts: 0 },
  },
  category_deleted: {
    kind: "category_deleted",
    source: "manual",
    transactionId: null,
    details: { categoryId: CATEGORY, removedName: "Kategoria A" },
  },
  label_renamed: {
    kind: "label_renamed",
    source: "manual",
    transactionId: null,
    details: {
      categoryId: CATEGORY,
      from: "Etykieta 1",
      to: "Etykieta 2",
      parts: 3,
      joined: { label: "Etykieta 2", parts: 1 },
      references: [{ table: "table_1", updated: 2, merged: 1 }],
    },
  },
  category_moved: {
    kind: "category_moved",
    source: "manual",
    transactionId: null,
    details: {
      categoryId: CATEGORY,
      fromParentId: OTHER_CATEGORY,
      toParentId: null,
    },
  },
  category_merged: {
    kind: "category_merged",
    source: "manual",
    transactionId: null,
    details: {
      sourceId: CATEGORY,
      targetId: OTHER_CATEGORY,
      removedName: "Kategoria A",
      parts: 3,
      legacyResults: 1,
      labelsAssigned: 2,
      labelsUnified: 1,
      kindChanged: { before: "expense", after: "income" },
    },
  },
  opening_balance_set: {
    kind: "opening_balance_set",
    source: "manual",
    transactionId: null,
    details: {
      accountId: ACCOUNT,
      month: "2026-03",
      currency: "PLN",
      before: null,
      after: { amountMinor: 123456n, source: "manual", keptComputedMinor: null },
    },
  },
  opening_balance_computed_accepted: {
    kind: "opening_balance_computed_accepted",
    source: "manual",
    transactionId: null,
    details: {
      accountId: ACCOUNT,
      month: "2026-03",
      currency: "PLN",
      before: { amountMinor: 123456n, source: "migrated", keptComputedMinor: 100000n },
      after: { amountMinor: 120000n, source: "manual", keptComputedMinor: null },
    },
  },
  opening_balance_difference_kept: {
    kind: "opening_balance_difference_kept",
    source: "manual",
    transactionId: null,
    details: {
      accountId: ACCOUNT,
      month: "2026-03",
      currency: "PLN",
      before: { amountMinor: 123456n, source: "manual", keptComputedMinor: 100000n },
      after: { amountMinor: 123456n, source: "manual", keptComputedMinor: 120000n },
    },
  },
  opening_balance_deleted: {
    kind: "opening_balance_deleted",
    source: "manual",
    transactionId: null,
    details: {
      accountId: ACCOUNT,
      month: "2026-03",
      currency: "PLN",
      before: { amountMinor: -5000n, source: "manual", keptComputedMinor: null },
      after: null,
    },
  },
  bank_connected: {
    kind: "bank_connected",
    source: "manual",
    transactionId: null,
    details: { connectionId: CONNECTION, accounts: 2, businessAccounts: 1 },
  },
  bank_accounts_assigned: {
    kind: "bank_accounts_assigned",
    source: "manual",
    transactionId: null,
    details: {
      connectionId: CONNECTION,
      changes: [
        {
          connectionAccountId: BANK_ACCOUNT,
          before: { mapping: "unassigned" },
          after: { mapping: "assigned", accountId: ACCOUNT, fetchFrom: "2026-03-01" },
        },
        {
          connectionAccountId: OTHER_BANK_ACCOUNT,
          before: { mapping: "assigned", accountId: OTHER_ACCOUNT },
          after: { mapping: "ignored" },
        },
      ],
    },
  },
  bank_sync_completed: {
    kind: "bank_sync_completed",
    source: "bank",
    transactionId: null,
    details: {
      connectionId: CONNECTION,
      runId: SYNC_RUN,
      trigger: "manual",
      inserted: 3,
      counterpartiesFilled: 1,
      held: 2,
      accountIds: [ACCOUNT, OTHER_ACCOUNT],
    },
  },
  bank_record_resolved: {
    kind: "bank_record_resolved",
    source: "manual",
    transactionId: TRANSACTION_ID,
    details: {
      heldRecordId: HELD_RECORD,
      reason: "changed",
      decision: "apply",
      accountId: ACCOUNT,
      change: {
        before: { amountMinor: -12000n },
        after: { amountMinor: -12500n },
        descriptionChanged: false,
        counterpartyChanged: false,
      },
    },
  },
  bank_connection_removed: {
    kind: "bank_connection_removed",
    source: "manual",
    transactionId: null,
    details: {
      connectionId: CONNECTION,
      consentRevoked: true,
      bankName: "bank 1",
      accountIds: [ACCOUNT, OTHER_ACCOUNT],
    },
  },
  bank_connection_renewed: {
    kind: "bank_connection_renewed",
    source: "manual",
    transactionId: null,
    details: {
      connectionId: CONNECTION,
      accountsKept: 2,
      accountsNew: 1,
      accountsMissing: 0,
      accountIds: [ACCOUNT, OTHER_ACCOUNT],
    },
  },
  budget_saved: {
    kind: "budget_saved",
    source: "manual",
    transactionId: null,
    details: {
      budgetId: BUDGET,
      month: "2026-03",
      currency: "PLN",
      created: false,
      added: [{ ...BUDGET_ITEM, categoryId: OTHER_CATEGORY, label: "Etykieta 1" }],
      removed: [],
      changed: [
        {
          before: BUDGET_ITEM,
          after: { ...BUDGET_ITEM, amountMinor: 15000n },
          noteChanged: true,
        },
      ],
    },
  },
  fixed_item_created: {
    kind: "fixed_item_created",
    source: "manual",
    transactionId: null,
    details: {
      itemId: FIXED_ITEM,
      direction: "expense",
      currency: "PLN",
      schedule: FIXED_SCHEDULE,
      terms: { ...FIXED_TERMS, accountId: ACCOUNT },
    },
  },
  fixed_item_changed: {
    kind: "fixed_item_changed",
    source: "manual",
    transactionId: null,
    details: {
      itemId: FIXED_ITEM,
      currency: "PLN",
      fromMonth: "2026-04",
      before: FIXED_TERMS,
      after: {
        ...FIXED_TERMS,
        effectiveFrom: "2026-04-01",
        categoryId: OTHER_CATEGORY,
        accountId: ACCOUNT,
      },
      replacedLaterTerms: 0,
      nameChanged: false,
      noteChanged: false,
    },
  },
  fixed_item_ended: {
    kind: "fixed_item_ended",
    source: "manual",
    transactionId: null,
    details: {
      itemId: FIXED_ITEM,
      endDate: { before: null, after: "2026-06-30" },
      removedEvents: 0,
      categoryId: CATEGORY,
      accountId: null,
    },
  },
  fixed_item_deleted: {
    kind: "fixed_item_deleted",
    source: "manual",
    transactionId: null,
    details: {
      itemId: FIXED_ITEM,
      removedName: "Pozycja 1",
      terms: [FIXED_TERMS, { ...FIXED_TERMS, effectiveFrom: "2026-05-01", accountId: ACCOUNT }],
    },
  },
  fixed_occurrence_set: {
    kind: "fixed_occurrence_set",
    source: "manual",
    transactionId: null,
    details: {
      itemId: FIXED_ITEM,
      currency: "PLN",
      dueDate: "2026-03-10",
      before: { skipped: false, amountMinor: null },
      after: { skipped: true, amountMinor: null },
      categoryId: CATEGORY,
      accountId: OTHER_ACCOUNT,
    },
  },
  fixed_occurrence_matched: {
    kind: "fixed_occurrence_matched",
    source: "manual",
    transactionId: TRANSACTION_ID,
    details: {
      itemId: FIXED_ITEM,
      dueDate: "2026-03-10",
      currency: "PLN",
      resolved: { amountMinor: 5000n, categoryId: CATEGORY, label: null, reportingClass: "standard" },
    },
  },
  fixed_occurrence_unmatched: {
    kind: "fixed_occurrence_unmatched",
    source: "manual",
    transactionId: TRANSACTION_ID,
    details: {
      itemId: FIXED_ITEM,
      dueDate: "2026-03-10",
      currency: "PLN",
      resolved: {
        amountMinor: 5000n,
        categoryId: OTHER_CATEGORY,
        label: "Etykieta 1",
        reportingClass: "standard",
      },
    },
  },
  fixed_candidate_dismissed: {
    kind: "fixed_candidate_dismissed",
    source: "manual",
    transactionId: TRANSACTION_ID,
    details: { itemId: FIXED_ITEM, dueDate: "2026-03-10", categoryId: CATEGORY },
  },
  rule_created: {
    kind: "rule_created",
    source: "manual",
    transactionId: null,
    details: RULE_DETAILS,
  },
  rule_deleted: {
    kind: "rule_deleted",
    source: "manual",
    transactionId: null,
    details: { ...RULE_DETAILS, accountId: null, direction: null },
  },
  tag_created: {
    kind: "tag_created",
    source: "manual",
    transactionId: null,
    details: { tagId: TAG, color: "tag_1" },
  },
  tag_renamed: {
    kind: "tag_renamed",
    source: "manual",
    transactionId: null,
    details: { tagId: TAG },
  },
  tag_recolored: {
    kind: "tag_recolored",
    source: "manual",
    transactionId: null,
    details: { tagId: TAG, before: "tag_1", after: "tag_2" },
  },
  tag_deleted: {
    kind: "tag_deleted",
    source: "manual",
    transactionId: null,
    details: { tagId: TAG, removedName: "wyjazd A", transactions: 2 },
  },
  transaction_tags_changed: {
    kind: "transaction_tags_changed",
    source: "manual",
    transactionId: TRANSACTION_ID,
    details: { added: [TAG], removed: [OTHER_TAG] },
  },
};

/** The kinds whose entries are about one person, named in their details. */
const PERSON_KINDS = ["person_created", "person_renamed", "person_deleted"] as const;

/** The kinds whose entries are about an account, and maybe people, named in their details. */
const ACCOUNT_KINDS = ["account_created", "account_updated", "account_deleted"] as const;

/** The kinds whose entries are about one category, named in their details. */
const CATEGORY_KINDS = [
  "label_spellings_unified",
  "category_created",
  "category_updated",
  "category_reordered",
  "category_labels_enabled",
  "category_labels_disabled",
  "category_deleted",
  "label_renamed",
  "category_moved",
] as const;

/** The kinds whose entries are about the opening balance of one account. */
const OPENING_BALANCE_KINDS = [
  "opening_balance_set",
  "opening_balance_computed_accepted",
  "opening_balance_difference_kept",
  "opening_balance_deleted",
] as const;

/** The kinds that give subjects. */
const KINDS_WITH_SUBJECTS: readonly string[] = [
  ...CATEGORY_KINDS,
  ...PERSON_KINDS,
  ...ACCOUNT_KINDS,
  ...OPENING_BALANCE_KINDS,
  "transaction_person_changed",
  "transaction_account_changed",
  "account_merged",
  "transaction_created",
  "transaction_deleted",
  "category_merged",
  "bank_accounts_assigned",
  "bank_sync_completed",
  "bank_record_resolved",
  "bank_connection_removed",
  "bank_connection_renewed",
  "budget_saved",
  "fixed_item_created",
  "fixed_item_changed",
  "fixed_item_ended",
  "fixed_item_deleted",
  "fixed_occurrence_set",
  "fixed_occurrence_matched",
  "fixed_occurrence_unmatched",
  "fixed_candidate_dismissed",
  "rule_created",
  "rule_deleted",
  "tag_created",
  "tag_renamed",
  "tag_recolored",
  "tag_deleted",
  "transaction_tags_changed",
];

describe("historyKinds", () => {
  it("has an entry for every kind, and only for kinds", () => {
    expect(Object.keys(historyKinds).sort()).toEqual([...historyEntryKind.enumValues].sort());
    expect(Object.keys(historyKinds).sort()).toEqual(Object.keys(historyDetailsSchemas).sort());
  });

  it("puts every kind in an area of the list", () => {
    for (const kind of historyEntryKind.enumValues) {
      expect(HISTORY_AREAS, kind).toContain(historyKinds[kind].area);
    }
  });

  it("puts the decisions about classification, the catalog, transactions and the migration in their areas", () => {
    expect(
      Object.fromEntries(
        historyEntryKind.enumValues.map((kind) => [kind, historyKinds[kind].area]),
      ),
    ).toEqual({
      classification_assigned: "classification",
      classification_changed: "classification",
      classification_approved: "classification",
      legacy_data_migrated: "migration",
      approval_withdrawn: "classification",
      split_saved: "classification",
      person_created: "catalog",
      person_renamed: "catalog",
      person_deleted: "catalog",
      account_created: "catalog",
      account_updated: "catalog",
      account_deleted: "catalog",
      transaction_person_changed: "transactions",
      transaction_scope_changed: "transactions",
      transaction_comment_changed: "transactions",
      transaction_account_changed: "transactions",
      account_merged: "catalog",
      transaction_created: "transactions",
      transaction_updated: "transactions",
      transaction_deleted: "transactions",
      label_spellings_unified: "catalog",
      category_created: "catalog",
      category_updated: "catalog",
      category_reordered: "catalog",
      category_labels_enabled: "catalog",
      category_labels_disabled: "catalog",
      category_deleted: "catalog",
      label_renamed: "catalog",
      category_moved: "catalog",
      category_merged: "catalog",
      opening_balance_set: "balances",
      opening_balance_computed_accepted: "balances",
      opening_balance_difference_kept: "balances",
      opening_balance_deleted: "balances",
      bank_connected: "bank",
      bank_accounts_assigned: "bank",
      bank_sync_completed: "bank",
      bank_record_resolved: "bank",
      bank_connection_removed: "bank",
      bank_connection_renewed: "bank",
      budget_saved: "planning",
      fixed_item_created: "planning",
      fixed_item_changed: "planning",
      fixed_item_ended: "planning",
      fixed_item_deleted: "planning",
      fixed_occurrence_set: "planning",
      fixed_occurrence_matched: "planning",
      fixed_occurrence_unmatched: "planning",
      fixed_candidate_dismissed: "planning",
      rule_created: "rules",
      rule_deleted: "rules",
      tag_created: "catalog",
      tag_renamed: "catalog",
      tag_recolored: "catalog",
      tag_deleted: "catalog",
      transaction_tags_changed: "transactions",
    });
  });
});

describe("HISTORY_AREAS", () => {
  it("lists every area once, in the order the history shows them", () => {
    expect(HISTORY_AREAS).toEqual([
      "classification",
      "catalog",
      "transactions",
      "rules",
      "bank",
      "balances",
      "planning",
      "chat",
      "migration",
    ]);
  });
});

describe("subjectsOf", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("gives no subjects for the kinds about a transaction or about no record", () => {
    for (const entry of Object.values(ENTRIES)) {
      if (!KINDS_WITH_SUBJECTS.includes(entry.kind)) {
        expect(subjectsOf(entry), entry.kind).toEqual([]);
      }
    }
  });

  it("gives the person of an entry about a person", () => {
    for (const kind of PERSON_KINDS) {
      expect(subjectsOf(ENTRIES[kind]), kind).toEqual([{ kind: "person", id: PERSON }]);
    }
  });

  it("gives the account of an entry about an account, and the person it was added with", () => {
    const account = { kind: "account", id: ACCOUNT } as const;
    expect(subjectsOf(ENTRIES.account_created)).toEqual([account, { kind: "person", id: PERSON }]);
    expect(subjectsOf(ENTRIES.account_deleted)).toEqual([account]);
  });

  it("gives an edited account, and the people before and after when its person changed", () => {
    const account = { kind: "account", id: ACCOUNT } as const;
    expect(subjectsOf(ENTRIES.account_updated)).toEqual([
      account,
      { kind: "person", id: PERSON },
      { kind: "person", id: OTHER_PERSON },
    ]);
    const scopeOnly = {
      ...ENTRIES.account_updated,
      details: {
        accountId: ACCOUNT,
        nameChanged: false,
        before: { reportingScope: "personal" },
        after: { reportingScope: "excluded" },
      },
    } as const;
    expect(subjectsOf(scopeOnly)).toEqual([account]);
  });

  it("gives the people set by hand on a transaction before and after, none for the account's", () => {
    const entry = ENTRIES.transaction_person_changed;
    expect(subjectsOf(entry)).toEqual([
      { kind: "person", id: PERSON },
      { kind: "person", id: OTHER_PERSON },
    ]);
    expect(subjectsOf({ ...entry, details: { before: null, after: PERSON } })).toEqual([
      { kind: "person", id: PERSON },
    ]);
    expect(subjectsOf({ ...entry, details: { before: OTHER_PERSON, after: null } })).toEqual([
      { kind: "person", id: OTHER_PERSON },
    ]);
  });

  it("gives the account a transaction left and the account it went to", () => {
    expect(subjectsOf(ENTRIES.transaction_account_changed)).toEqual([
      { kind: "account", id: ACCOUNT },
      { kind: "account", id: OTHER_ACCOUNT },
    ]);
  });

  it("gives the account merged away and the account it went into", () => {
    expect(subjectsOf(ENTRIES.account_merged)).toEqual([
      { kind: "account", id: ACCOUNT },
      { kind: "account", id: OTHER_ACCOUNT },
    ]);
  });

  it("gives the account of a transaction added or deleted by hand", () => {
    expect(subjectsOf(ENTRIES.transaction_created)).toEqual([{ kind: "account", id: ACCOUNT }]);
    expect(subjectsOf(ENTRIES.transaction_deleted)).toEqual([{ kind: "account", id: ACCOUNT }]);
  });

  it("gives the account of a decision about its opening balance", () => {
    for (const kind of OPENING_BALANCE_KINDS) {
      expect(subjectsOf(ENTRIES[kind]), kind).toEqual([{ kind: "account", id: ACCOUNT }]);
    }
  });

  it("gives the category of an entry about a category or its labels, never its parent", () => {
    for (const kind of CATEGORY_KINDS) {
      expect(subjectsOf(ENTRIES[kind]), kind).toEqual([{ kind: "category", id: CATEGORY }]);
    }
  });

  it("gives the accounts of the app chosen for the accounts of a bank before and after", () => {
    expect(subjectsOf(ENTRIES.bank_accounts_assigned)).toEqual([
      { kind: "account", id: ACCOUNT },
      { kind: "account", id: OTHER_ACCOUNT },
    ]);
    const unchosen: NewHistoryEntry = {
      ...ENTRIES.bank_accounts_assigned,
      details: {
        connectionId: CONNECTION,
        changes: [
          {
            connectionAccountId: BANK_ACCOUNT,
            before: { mapping: "unassigned" },
            after: { mapping: "ignored" },
          },
        ],
      },
    };
    expect(subjectsOf(unchosen)).toEqual([]);
  });

  it("gives the accounts of the app a download from a bank changed", () => {
    expect(subjectsOf(ENTRIES.bank_sync_completed)).toEqual([
      { kind: "account", id: ACCOUNT },
      { kind: "account", id: OTHER_ACCOUNT },
    ]);
  });

  it("gives the account of the app a decision about a transaction of a bank is on", () => {
    expect(subjectsOf(ENTRIES.bank_record_resolved)).toEqual([{ kind: "account", id: ACCOUNT }]);
  });

  it("gives the accounts of the app a removed connection to a bank downloaded into", () => {
    expect(subjectsOf(ENTRIES.bank_connection_removed)).toEqual([
      { kind: "account", id: ACCOUNT },
      { kind: "account", id: OTHER_ACCOUNT },
    ]);
    expect(
      subjectsOf({
        ...ENTRIES.bank_connection_removed,
        details: { connectionId: CONNECTION, consentRevoked: false, accountIds: [] },
      }),
    ).toEqual([]);
  });

  it("gives the accounts of the app the accounts of a renewed connection are assigned to", () => {
    expect(subjectsOf(ENTRIES.bank_connection_renewed)).toEqual([
      { kind: "account", id: ACCOUNT },
      { kind: "account", id: OTHER_ACCOUNT },
    ]);
    expect(
      subjectsOf({
        ...ENTRIES.bank_connection_renewed,
        details: { ...ENTRIES.bank_connection_renewed.details, accountIds: [] },
      }),
    ).toEqual([]);
  });

  it("gives the categories of the items a save of a plan added, removed or changed, once each", () => {
    expect(subjectsOf(ENTRIES.budget_saved)).toEqual([
      { kind: "category", id: OTHER_CATEGORY },
      { kind: "category", id: CATEGORY },
    ]);
    expect(
      subjectsOf({
        ...ENTRIES.budget_saved,
        details: {
          ...ENTRIES.budget_saved.details,
          added: [],
          removed: [BUDGET_ITEM],
          changed: [],
        },
      }),
    ).toEqual([{ kind: "category", id: CATEGORY }]);
  });

  it("gives the fixed item and the categories and accounts of its terms", () => {
    const item = { kind: "fixed_plan_item", id: FIXED_ITEM } as const;
    expect(subjectsOf(ENTRIES.fixed_item_created)).toEqual([
      item,
      { kind: "category", id: CATEGORY },
      { kind: "account", id: ACCOUNT },
    ]);
    expect(subjectsOf(ENTRIES.fixed_item_changed)).toEqual([
      item,
      { kind: "category", id: CATEGORY },
      { kind: "category", id: OTHER_CATEGORY },
      { kind: "account", id: ACCOUNT },
    ]);
    expect(subjectsOf(ENTRIES.fixed_item_ended)).toEqual([item, { kind: "category", id: CATEGORY }]);
    expect(subjectsOf(ENTRIES.fixed_item_deleted)).toEqual([
      item,
      { kind: "category", id: CATEGORY },
      { kind: "account", id: ACCOUNT },
    ]);
    expect(subjectsOf(ENTRIES.fixed_occurrence_set)).toEqual([
      item,
      { kind: "category", id: CATEGORY },
      { kind: "account", id: OTHER_ACCOUNT },
    ]);
  });

  it("gives the item and the frozen category of a match, its undoing and a candidate turned down", () => {
    const item = { kind: "fixed_plan_item", id: FIXED_ITEM } as const;
    expect(subjectsOf(ENTRIES.fixed_occurrence_matched)).toEqual([
      item,
      { kind: "category", id: CATEGORY },
    ]);
    expect(subjectsOf(ENTRIES.fixed_occurrence_unmatched)).toEqual([
      item,
      { kind: "category", id: OTHER_CATEGORY },
    ]);
    expect(subjectsOf(ENTRIES.fixed_candidate_dismissed)).toEqual([
      item,
      { kind: "category", id: CATEGORY },
    ]);
  });

  it("gives the fixed item whose match a deleted transaction broke", () => {
    expect(
      subjectsOf({
        ...ENTRIES.transaction_deleted,
        details: {
          ...ENTRIES.transaction_deleted.details,
          fixedPlanMatch: { itemId: FIXED_ITEM, dueDate: "2026-03-10" },
        },
      }),
    ).toEqual([
      { kind: "account", id: ACCOUNT },
      { kind: "fixed_plan_item", id: FIXED_ITEM },
    ]);
  });

  it("gives the tags a deleted transaction had", () => {
    expect(
      subjectsOf({
        ...ENTRIES.transaction_deleted,
        details: { ...ENTRIES.transaction_deleted.details, tagIds: [TAG, OTHER_TAG] },
      }),
    ).toEqual([
      { kind: "account", id: ACCOUNT },
      { kind: "tag", id: TAG },
      { kind: "tag", id: OTHER_TAG },
    ]);
  });

  it("gives the tag of a decision about it, and every tag put on a transaction or taken off it", () => {
    for (const entry of [
      ENTRIES.tag_created,
      ENTRIES.tag_renamed,
      ENTRIES.tag_recolored,
      ENTRIES.tag_deleted,
    ]) {
      expect(subjectsOf(entry), entry.kind).toEqual([{ kind: "tag", id: TAG }]);
    }
    expect(subjectsOf(ENTRIES.transaction_tags_changed)).toEqual([
      { kind: "tag", id: TAG },
      { kind: "tag", id: OTHER_TAG },
    ]);
  });

  it("gives the rule, its category and the account it is narrowed to, if any", () => {
    expect(subjectsOf(ENTRIES.rule_created)).toEqual([
      { kind: "classification_rule", id: RULE },
      { kind: "category", id: CATEGORY },
      { kind: "account", id: ACCOUNT },
    ]);
    expect(subjectsOf(ENTRIES.rule_deleted)).toEqual([
      { kind: "classification_rule", id: RULE },
      { kind: "category", id: CATEGORY },
    ]);
  });

  it("gives no subject for a new connection to a bank", () => {
    expect(subjectsOf(ENTRIES.bank_connected)).toEqual([]);
  });

  it("gives the category merged away and the category it went into", () => {
    expect(subjectsOf(ENTRIES.category_merged)).toEqual([
      { kind: "category", id: CATEGORY },
      { kind: "category", id: OTHER_CATEGORY },
    ]);
  });

  it("gives an account named twice by a real kind once", () => {
    const sameAccount = {
      ...ENTRIES.transaction_account_changed,
      details: { fromAccountId: ACCOUNT, toAccountId: ACCOUNT },
    };
    expect(subjectsOf(sameAccount)).toEqual([{ kind: "account", id: ACCOUNT }]);
  });

  it("gives each record once, in the order of its first mention", () => {
    const account = { kind: "account", id: AccountIdSchema.parse(ACCOUNT_ID) } as const;
    const category = { kind: "category", id: CategoryIdSchema.parse(CATEGORY_ID) } as const;
    // An account and a category with the same ID are different records.
    const sameIdCategory = { kind: "category", id: CategoryIdSchema.parse(ACCOUNT_ID) } as const;
    // No kind derives records of two kinds with the same ID, so the registry
    // entry of one is replaced for this test.
    vi.spyOn(historyKinds.legacy_data_migrated, "subjects").mockReturnValue([
      account,
      category,
      { ...account },
      sameIdCategory,
      { ...category },
    ]);

    expect(subjectsOf(ENTRIES.legacy_data_migrated)).toEqual([account, category, sameIdCategory]);
  });
});

describe("HistorySubjectSchema", () => {
  it("has a branch for every subject kind of the database", () => {
    expect(HistorySubjectSchema.options.map((option) => option.shape.kind.value).sort()).toEqual(
      [...historySubjectKind.enumValues].sort(),
    );
    expectTypeOf<HistorySubject["kind"]>().toEqualTypeOf<HistorySubjectKind>();
  });

  it("brands the ID by the kind of the subject", () => {
    const account = HistorySubjectSchema.parse({ kind: "account", id: ACCOUNT_ID });
    const category = HistorySubjectSchema.parse({ kind: "category", id: CATEGORY_ID });
    const person = HistorySubjectSchema.parse({ kind: "person", id: PERSON_ID });
    const fixedItem = HistorySubjectSchema.parse({ kind: "fixed_plan_item", id: FIXED_ITEM_ID });
    const rule = HistorySubjectSchema.parse({ kind: "classification_rule", id: RULE_ID });
    const tag = HistorySubjectSchema.parse({ kind: "tag", id: TAG_ID });

    expect(account).toEqual({ kind: "account", id: AccountIdSchema.parse(ACCOUNT_ID) });
    expect(category).toEqual({ kind: "category", id: CategoryIdSchema.parse(CATEGORY_ID) });
    expect(person).toEqual({ kind: "person", id: PERSON });
    expect(fixedItem).toEqual({ kind: "fixed_plan_item", id: FIXED_ITEM });
    expect(rule).toEqual({ kind: "classification_rule", id: RULE });
    expect(tag).toEqual({ kind: "tag", id: TAG });
    expectTypeOf<Extract<HistorySubject, { kind: "account" }>["id"]>().toEqualTypeOf<AccountId>();
    expectTypeOf<
      Extract<HistorySubject, { kind: "category" }>["id"]
    >().toEqualTypeOf<CategoryId>();
    expectTypeOf<Extract<HistorySubject, { kind: "person" }>["id"]>().toEqualTypeOf<PersonId>();
    expectTypeOf<
      Extract<HistorySubject, { kind: "fixed_plan_item" }>["id"]
    >().toEqualTypeOf<FixedPlanItemId>();
    expectTypeOf<
      Extract<HistorySubject, { kind: "classification_rule" }>["id"]
    >().toEqualTypeOf<ClassificationRuleId>();
    expectTypeOf<Extract<HistorySubject, { kind: "tag" }>["id"]>().toEqualTypeOf<TagId>();
  });

  it("rejects an unknown kind, an ID that is not a UUIDv7 and an extra field", () => {
    expect(HistorySubjectSchema.safeParse({ kind: "transaction", id: ACCOUNT_ID }).success).toBe(
      false,
    );
    expect(HistorySubjectSchema.safeParse({ kind: "account", id: "not-a-uuid" }).success).toBe(
      false,
    );
    expect(
      HistorySubjectSchema.safeParse({
        kind: "category",
        id: "019a1b2c-3d4e-4f00-8a00-0000000000c1",
      }).success,
    ).toBe(false);
    expect(
      HistorySubjectSchema.safeParse({ kind: "account", id: ACCOUNT_ID, name: "konto 1" }).success,
    ).toBe(false);
  });
});
