// The registry of history entry kinds: for every kind, the area it belongs to
// and the records it is about, derived from its details. The shape of the
// details stays in `historyDetailsSchemas` (`entries.ts`). The type of the
// registry requires an entry for every value of `history_entry_kind`, so a
// kind without one does not compile.
//
// Subjects are the records an entry is about besides its transaction, which
// lives in `transaction_id`. `appendHistoryEntry` writes them with the entry,
// from `subjectsOf`. Reading never derives them again: the history takes them
// from the table, so an entry this version cannot read keeps its subjects.
//
// Loaded by plain `node` scripts, so it imports only packages and relative
// `.ts` paths.

import { z } from "zod";

import type { historySubjectKind } from "../db/schema.ts";
import {
  AccountIdSchema,
  CategoryIdSchema,
  ClassificationRuleIdSchema,
  FixedPlanItemIdSchema,
  PersonIdSchema,
  TagIdSchema,
} from "../ids.ts";
import type { HistoryArea } from "./areas.ts";
import type {
  HistoryDetails,
  HistoryEntryKind,
  NewHistoryEntry,
} from "./entries.ts";

export type HistorySubjectKind = (typeof historySubjectKind.enumValues)[number];

/**
 * A record an entry is about, its ID branded by the kind of the record. An
 * area that adds a value to `history_subject_kind` adds its branch here.
 */
export const HistorySubjectSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("account"), id: AccountIdSchema }),
  z.strictObject({ kind: z.literal("category"), id: CategoryIdSchema }),
  z.strictObject({ kind: z.literal("person"), id: PersonIdSchema }),
  z.strictObject({ kind: z.literal("fixed_plan_item"), id: FixedPlanItemIdSchema }),
  z.strictObject({ kind: z.literal("classification_rule"), id: ClassificationRuleIdSchema }),
  z.strictObject({ kind: z.literal("tag"), id: TagIdSchema }),
]);
export type HistorySubject = z.output<typeof HistorySubjectSchema>;

/** The subject of kind `K`. */
type HistorySubjectOf<K extends HistorySubjectKind> = Extract<HistorySubject, { kind: K }>;

/** What the registry knows about entries of kind `K`. */
export type HistoryKindDefinition<K extends HistoryEntryKind> = {
  area: HistoryArea;
  /** The subjects of an entry, from its details already parsed by the schema of the kind. */
  subjects: (details: HistoryDetails<K>) => HistorySubject[];
};

/** For a kind whose entries are about their transaction only, or about no record. */
function noSubjects(): HistorySubject[] {
  return [];
}

/** For a kind whose entries are about one person, named by `personId` in the details. */
function personSubject(details: { personId: HistorySubjectOf<"person">["id"] }): HistorySubject[] {
  return [{ kind: "person", id: details.personId }];
}

/** For a kind whose entries are about one account, named by `accountId` in the details. */
function accountSubject(details: {
  accountId: HistorySubjectOf<"account">["id"];
}): HistorySubject[] {
  return [{ kind: "account", id: details.accountId }];
}

/** An account added is about the account and its person. */
function accountCreatedSubjects(details: HistoryDetails<"account_created">): HistorySubject[] {
  return [...accountSubject(details), { kind: "person", id: details.personId }];
}

/**
 * An account edited is about the account, and when its person changed, about
 * the person before and the person after too.
 */
function accountUpdatedSubjects(details: HistoryDetails<"account_updated">): HistorySubject[] {
  const people = [details.before.personId, details.after.personId].flatMap((id) =>
    id === undefined ? [] : [{ kind: "person" as const, id }],
  );
  return [...accountSubject(details), ...people];
}

/**
 * A change of the person of a transaction is about the people set by hand
 * before and after it; "as the account" names no person.
 */
function transactionPersonSubjects(
  details: HistoryDetails<"transaction_person_changed">,
): HistorySubject[] {
  return [details.before, details.after].flatMap((id) =>
    id === null ? [] : [{ kind: "person" as const, id }],
  );
}

/** A move of a transaction is about the account it left and the account it went to. */
function transactionAccountSubjects(
  details: HistoryDetails<"transaction_account_changed">,
): HistorySubject[] {
  return [
    { kind: "account", id: details.fromAccountId },
    { kind: "account", id: details.toAccountId },
  ];
}

/** A merge of accounts is about the account that went away and the account it went into. */
function accountMergedSubjects(details: HistoryDetails<"account_merged">): HistorySubject[] {
  return [
    { kind: "account", id: details.sourceId },
    { kind: "account", id: details.targetId },
  ];
}

/**
 * For a kind whose entries are about one category, named by `categoryId` in
 * the details: a category added, edited, reordered, moved or deleted, its
 * labels turned on or off, and its labels unified or renamed.
 */
function categorySubject(details: {
  categoryId: HistorySubjectOf<"category">["id"];
}): HistorySubject[] {
  return [{ kind: "category", id: details.categoryId }];
}

/** A merge of categories is about the category that went away and the category it went into. */
function categoryMergedSubjects(details: HistoryDetails<"category_merged">): HistorySubject[] {
  return [
    { kind: "category", id: details.sourceId },
    { kind: "category", id: details.targetId },
  ];
}

/**
 * An assignment of the accounts of a bank is about the accounts of the app
 * chosen before and after it; "not downloaded" names no account.
 */
function bankAccountsAssignedSubjects(
  details: HistoryDetails<"bank_accounts_assigned">,
): HistorySubject[] {
  return details.changes.flatMap((change) =>
    [change.before.accountId, change.after.accountId].flatMap((id) =>
      id === undefined ? [] : [{ kind: "account" as const, id }],
    ),
  );
}

/** A connection to a bank removed is about the accounts of the app its accounts were assigned to. */
function bankConnectionRemovedSubjects(
  details: HistoryDetails<"bank_connection_removed">,
): HistorySubject[] {
  return details.accountIds.map((id) => ({ kind: "account" as const, id }));
}

/** A consent of a connection renewed is about the accounts of the app its accounts are assigned to. */
function bankConnectionRenewedSubjects(
  details: HistoryDetails<"bank_connection_renewed">,
): HistorySubject[] {
  return details.accountIds.map((id) => ({ kind: "account" as const, id }));
}

/** A download from a bank is about the accounts of the app it changed. */
function bankSyncCompletedSubjects(
  details: HistoryDetails<"bank_sync_completed">,
): HistorySubject[] {
  return details.accountIds.map((id) => ({ kind: "account" as const, id }));
}

/** A save of the plan of a month is about the categories of the items it added, removed or changed. */
function budgetSavedSubjects(details: HistoryDetails<"budget_saved">): HistorySubject[] {
  return [
    ...details.added,
    ...details.removed,
    ...details.changed.flatMap((change) => [change.before, change.after]),
  ].map((item) => ({ kind: "category" as const, id: item.categoryId }));
}

/** The category and, when there is one, the account of terms of a fixed item. */
function termSubjects(terms: {
  categoryId: HistorySubjectOf<"category">["id"];
  accountId: HistorySubjectOf<"account">["id"] | null;
}): HistorySubject[] {
  return [
    { kind: "category", id: terms.categoryId },
    ...(terms.accountId === null ? [] : [{ kind: "account" as const, id: terms.accountId }]),
  ];
}

/** The fixed item an entry is about. */
function fixedItemSubject(details: {
  itemId: HistorySubjectOf<"fixed_plan_item">["id"];
}): HistorySubject {
  return { kind: "fixed_plan_item", id: details.itemId };
}

/** A fixed item added is about the item and the category and account of its terms. */
function fixedItemCreatedSubjects(details: HistoryDetails<"fixed_item_created">): HistorySubject[] {
  return [fixedItemSubject(details), ...termSubjects(details.terms)];
}

/**
 * A fixed item changed is about the item and the categories and accounts of
 * its terms before and after the change.
 */
function fixedItemChangedSubjects(details: HistoryDetails<"fixed_item_changed">): HistorySubject[] {
  return [
    fixedItemSubject(details),
    ...termSubjects(details.before),
    ...termSubjects(details.after),
  ];
}

/**
 * A fixed item ended, or one of its occurrences decided, is about the item and
 * the category and account of the terms concerned.
 */
function fixedItemTermSubjects(
  details: HistoryDetails<"fixed_item_ended"> | HistoryDetails<"fixed_occurrence_set">,
): HistorySubject[] {
  return [fixedItemSubject(details), ...termSubjects(details)];
}

/**
 * A match of an occurrence to a transaction, its undoing and a candidate
 * turned down are about the item and the category of the occurrence; the
 * transaction is the transaction of the entry.
 */
function fixedOccurrenceMatchSubjects(
  details: HistoryDetails<"fixed_occurrence_matched"> | HistoryDetails<"fixed_occurrence_unmatched">,
): HistorySubject[] {
  return [fixedItemSubject(details), { kind: "category", id: details.resolved.categoryId }];
}

function fixedCandidateDismissedSubjects(
  details: HistoryDetails<"fixed_candidate_dismissed">,
): HistorySubject[] {
  return [fixedItemSubject(details), { kind: "category", id: details.categoryId }];
}

/** The tags `ids` as subjects. */
function tagSubjects(ids: readonly HistorySubjectOf<"tag">["id"][]): HistorySubject[] {
  return ids.map((id) => ({ kind: "tag" as const, id }));
}

/** For a kind whose entries are about one tag, named by `tagId` in the details. */
function tagSubject(details: { tagId: HistorySubjectOf<"tag">["id"] }): HistorySubject[] {
  return tagSubjects([details.tagId]);
}

/** A change of the tags of a transaction is about the tags put on it and taken off it. */
function transactionTagsSubjects(
  details: HistoryDetails<"transaction_tags_changed">,
): HistorySubject[] {
  return tagSubjects([...details.added, ...details.removed]);
}

/**
 * A transaction deleted by hand is about its account, when it paid an
 * occurrence of a fixed item, about that item too, whose match broke, and
 * about the tags it had.
 */
function transactionDeletedSubjects(
  details: HistoryDetails<"transaction_deleted">,
): HistorySubject[] {
  return [
    ...accountSubject(details),
    ...(details.fixedPlanMatch === undefined ? [] : [fixedItemSubject(details.fixedPlanMatch)]),
    ...tagSubjects(details.tagIds ?? []),
  ];
}

/** A fixed item deleted is about the item and the categories and accounts of all its terms. */
function fixedItemDeletedSubjects(details: HistoryDetails<"fixed_item_deleted">): HistorySubject[] {
  return [fixedItemSubject(details), ...details.terms.flatMap(termSubjects)];
}

/**
 * A rule added or deleted is about the rule, the category it suggests and the
 * account it is narrowed to, if any.
 */
function ruleSubjects(details: HistoryDetails<"rule_created">): HistorySubject[] {
  return [
    { kind: "classification_rule", id: details.ruleId },
    { kind: "category", id: details.categoryId },
    ...(details.accountId === null ? [] : [{ kind: "account" as const, id: details.accountId }]),
  ];
}

export const historyKinds: { [K in HistoryEntryKind]: HistoryKindDefinition<K> } = {
  classification_assigned: { area: "classification", subjects: noSubjects },
  classification_changed: { area: "classification", subjects: noSubjects },
  classification_approved: { area: "classification", subjects: noSubjects },
  legacy_data_migrated: { area: "migration", subjects: noSubjects },
  approval_withdrawn: { area: "classification", subjects: noSubjects },
  split_saved: { area: "classification", subjects: noSubjects },
  person_created: { area: "catalog", subjects: personSubject },
  person_renamed: { area: "catalog", subjects: personSubject },
  person_deleted: { area: "catalog", subjects: personSubject },
  account_created: { area: "catalog", subjects: accountCreatedSubjects },
  account_updated: { area: "catalog", subjects: accountUpdatedSubjects },
  account_deleted: { area: "catalog", subjects: accountSubject },
  transaction_person_changed: { area: "transactions", subjects: transactionPersonSubjects },
  transaction_scope_changed: { area: "transactions", subjects: noSubjects },
  transaction_comment_changed: { area: "transactions", subjects: noSubjects },
  transaction_account_changed: { area: "transactions", subjects: transactionAccountSubjects },
  account_merged: { area: "catalog", subjects: accountMergedSubjects },
  // A transaction added or deleted by hand is about its account (and a
  // deleted one about the fixed item whose match it broke and the tags it
  // had); the transaction itself is the transaction of the entry.
  transaction_created: { area: "transactions", subjects: accountSubject },
  transaction_updated: { area: "transactions", subjects: noSubjects },
  transaction_deleted: { area: "transactions", subjects: transactionDeletedSubjects },
  label_spellings_unified: { area: "catalog", subjects: categorySubject },
  category_created: { area: "catalog", subjects: categorySubject },
  category_updated: { area: "catalog", subjects: categorySubject },
  category_reordered: { area: "catalog", subjects: categorySubject },
  category_labels_enabled: { area: "catalog", subjects: categorySubject },
  category_labels_disabled: { area: "catalog", subjects: categorySubject },
  category_deleted: { area: "catalog", subjects: categorySubject },
  label_renamed: { area: "catalog", subjects: categorySubject },
  category_moved: { area: "catalog", subjects: categorySubject },
  category_merged: { area: "catalog", subjects: categoryMergedSubjects },
  // A decision about an opening balance is about its account.
  opening_balance_set: { area: "balances", subjects: accountSubject },
  opening_balance_computed_accepted: { area: "balances", subjects: accountSubject },
  opening_balance_difference_kept: { area: "balances", subjects: accountSubject },
  opening_balance_deleted: { area: "balances", subjects: accountSubject },
  // A connection is no subject of its own: the entry of a new connection is
  // about no account yet, an assignment about the accounts of the app.
  bank_connected: { area: "bank", subjects: noSubjects },
  bank_accounts_assigned: { area: "bank", subjects: bankAccountsAssignedSubjects },
  bank_sync_completed: { area: "bank", subjects: bankSyncCompletedSubjects },
  // A decision about a transaction of a bank is about the account it is on.
  bank_record_resolved: { area: "bank", subjects: accountSubject },
  bank_connection_removed: { area: "bank", subjects: bankConnectionRemovedSubjects },
  bank_connection_renewed: { area: "bank", subjects: bankConnectionRenewedSubjects },
  budget_saved: { area: "planning", subjects: budgetSavedSubjects },
  fixed_item_created: { area: "planning", subjects: fixedItemCreatedSubjects },
  fixed_item_changed: { area: "planning", subjects: fixedItemChangedSubjects },
  fixed_item_ended: { area: "planning", subjects: fixedItemTermSubjects },
  fixed_item_deleted: { area: "planning", subjects: fixedItemDeletedSubjects },
  fixed_occurrence_set: { area: "planning", subjects: fixedItemTermSubjects },
  // About the transaction of the entry too, which `transaction_id` holds.
  fixed_occurrence_matched: { area: "planning", subjects: fixedOccurrenceMatchSubjects },
  fixed_occurrence_unmatched: { area: "planning", subjects: fixedOccurrenceMatchSubjects },
  fixed_candidate_dismissed: { area: "planning", subjects: fixedCandidateDismissedSubjects },
  rule_created: { area: "rules", subjects: ruleSubjects },
  rule_deleted: { area: "rules", subjects: ruleSubjects },
  tag_created: { area: "catalog", subjects: tagSubject },
  tag_renamed: { area: "catalog", subjects: tagSubject },
  tag_recolored: { area: "catalog", subjects: tagSubject },
  tag_deleted: { area: "catalog", subjects: tagSubject },
  transaction_tags_changed: { area: "transactions", subjects: transactionTagsSubjects },
};

/**
 * The subjects of an entry of kind `K`. Generic in the kind, so the registry
 * entry and the details belong to the same kind.
 */
function subjectsOfKind<K extends HistoryEntryKind>(
  kind: K,
  details: HistoryDetails<K>,
): HistorySubject[] {
  return historyKinds[kind].subjects(details);
}

/**
 * The subjects of `entry`, as the registry derives them from its details, each
 * record once, in the order of its first mention. Details may name a record
 * twice (an account as both the source and the target of a move), while
 * `history_entry_subjects` holds a record once per entry: a repeat would break
 * its primary key and roll back the whole change.
 */
export function subjectsOf(entry: NewHistoryEntry): HistorySubject[] {
  const seen = new Set<string>();
  return subjectsOfKind(entry.kind, entry.details).filter((subject) => {
    const key = `${subject.kind}:${subject.id}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}
