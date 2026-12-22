// What one entry of the history changed, in words. Every kind of entry has its
// renderer in `entryChangeRenderers`, typed over every value of
// `HistoryEntryKind`: a new kind without a way to show it does not compile,
// and there is no fallback for an unknown one. Takes the data as props and
// reads nothing, so the kitchen sink can show it with made-up entries.

import type { ReactNode } from "react";

import { Amount } from "@/components/amount";
import { DateText } from "@/components/date-text";
import {
  accountFieldNames,
  accountTypeNames,
  approvedFromSuggestionText,
  asAccountName,
  bankAccountMappingNames,
  bankConnectionRemovedText,
  bankConnectionRenewedText,
  bankHeldDecisionPhrases,
  bankHeldUnreadableDonePhrase,
  bankHeldReasonNames,
  bankSyncChangeText,
  budgetPlanningMethodText,
  categoryKindNames,
  categoryTypeNames,
  commentChangeNames,
  fixedPlanDirectionNames,
  fixedPlanFrequencyText,
  historyMissingSubjectNames,
  labelReferenceTableName,
  openingBalanceSourceNames,
  reportingClassNames,
  historyReportingScopeNames,
  ruleDirectionText,
  ruleKindNames,
  ruleOriginNames,
  tagColorNames,
  UNLABELED_PART_LABEL,
} from "@/i18n/pl";
import { formatMonthName } from "@/lib/dates/format";
import type {
  BankAccountMappingSnapshot,
  BudgetItemSnapshot,
  FixedOccurrenceState,
  FixedPlanScheduleSnapshot,
  FixedPlanTermsSnapshot,
  HistoryDetails,
  HistoryEntryKind,
  OpeningBalanceChangeDetails,
  OpeningBalanceSnapshot,
  PartSnapshot,
} from "@/lib/history/entries";
import { onePartChangeView } from "@/lib/history/part-change-view";
import type { HistorySubjectItem } from "@/lib/history/queries";
import type { CategoryId, TagId } from "@/lib/ids";

/** The current "Root / Subcategory" name of every category, by ID (`historyCategoryPaths`). */
export type CategoryPaths = ReadonlyMap<CategoryId, string>;

/** What a renderer needs beside the details of its entry. */
type ChangeContext = {
  categoryPaths: CategoryPaths;
  /** The currency of the transaction, or null when it is gone and its amounts cannot be shown. */
  currency: string | null;
  /** The records the entry is about, with the names the query resolved. */
  subjects: readonly HistorySubjectItem[];
};

/** A subject whose name the query resolves as text. */
type NamedSubjectItem = Extract<
  HistorySubjectItem,
  { kind: "account" | "person" | "fixed_plan_item" | "tag" }
>;

/** Whether `item` is the record `id` of the entry, or the record it was merged into. */
function isRecord(item: HistorySubjectItem, id: string): boolean {
  if (item.id === id) {
    return true;
  }
  const mergedIds: readonly string[] =
    item.kind === "account" || item.kind === "category" ? (item.mergedIds ?? []) : [];
  return mergedIds.includes(id);
}

/**
 * The name a record of the entry has now, found by its kind and ID among the
 * subjects; a record merged into another has the name of that other one. A
 * record that is gone, or not among them, was deleted.
 */
function subjectName(
  context: ChangeContext,
  kind: NamedSubjectItem["kind"],
  id: string,
): string {
  const subject = context.subjects.find(
    (item): item is NamedSubjectItem => item.kind === kind && isRecord(item, id),
  );
  const name = subject?.name ?? null;
  return name ?? historyMissingSubjectNames[kind];
}

/**
 * The name a tag of the entry has now, or "Usunięty tag: <name>" with the name
 * the entry of its deletion kept.
 */
function tagName(context: ChangeContext, id: TagId): string {
  const name = subjectName(context, "tag", id);
  const removedName = context.subjects.find(
    (item): item is Extract<HistorySubjectItem, { kind: "tag" }> =>
      item.kind === "tag" && item.id === id,
  )?.removedName;
  return removedName === undefined ? name : `${name}: ${removedName}`;
}

/** The name a category has now; a category that is no longer there was deleted. */
function categoryName(categoryPaths: CategoryPaths, id: CategoryId): string {
  return categoryPaths.get(id) ?? historyMissingSubjectNames.category;
}

/**
 * One part: its category, its label in parentheses, its amount when asked
 * for, its reporting class unless it is the standard one, and "(podpowiedź)"
 * for a part before a decision that was not approved yet, so "A → B" on a
 * transaction to review does not read as a change of an approved category.
 */
function PartText({
  part,
  context,
  showAmount,
  markSuggestion,
}: {
  part: PartSnapshot;
  context: ChangeContext;
  showAmount: boolean;
  markSuggestion: boolean;
}) {
  return (
    <span className="kn-label">
      {categoryName(context.categoryPaths, part.categoryId)}
      {part.label !== null && ` (${part.label})`}
      {showAmount && context.currency !== null && (
        <>
          {" "}
          <Amount amountMinor={part.amountMinor} currency={context.currency} />
        </>
      )}
      {part.reportingClass !== "standard" && (
        <span className="text-muted-foreground"> · {reportingClassNames[part.reportingClass]}</span>
      )}
      {markSuggestion && !part.approved && (
        <span className="text-muted-foreground"> (podpowiedź)</span>
      )}
    </span>
  );
}

/** Said in place of the amounts of a transaction that is gone. */
function AmountsUnknown() {
  return <span className="text-sm text-muted-foreground">Bez kwot: transakcja usunięta.</span>;
}

/** Several parts, one per line, with their amounts. */
function PartList({
  title,
  parts,
  context,
  markSuggestion,
}: {
  title: string;
  parts: readonly PartSnapshot[];
  context: ChangeContext;
  markSuggestion: boolean;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm text-muted-foreground">{title}</span>
      {parts.length === 0 ? (
        <span>—</span>
      ) : (
        <ul className="flex flex-col gap-1">
          {parts.map((part, index) => (
            <li key={index}>
              <PartText part={part} context={context} showAmount markSuggestion={markSuggestion} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One list of parts, titled "Części", and why it has no amounts when the transaction is gone. */
function PartsWithAmounts({
  parts,
  context,
}: {
  parts: readonly PartSnapshot[];
  context: ChangeContext;
}) {
  return (
    <div className="flex flex-col gap-2">
      <PartList title="Części" parts={parts} context={context} markSuggestion={false} />
      {context.currency === null && <AmountsUnknown />}
    </div>
  );
}

/**
 * The parts before and after a decision about the classification. An
 * assignment shows the parts after it only; one part before and one after read
 * "before → after", with the amounts only when they differ (`onePartChangeView`,
 * which also covers a transaction that is gone); any other case lists the
 * parts before and after with their amounts, or says why there are none.
 */
function ClassificationChange({
  details,
  context,
}: {
  details: HistoryDetails<"classification_changed">;
  context: ChangeContext;
}) {
  if (details.suggestion === undefined) {
    return <ClassificationPartsChange details={details} context={context} />;
  }
  // An approval taken from a suggestion of a category names where the suggestion came from.
  return (
    <div className="flex flex-col gap-1">
      <ClassificationPartsChange details={details} context={context} />
      <span className="text-muted-foreground">
        {approvedFromSuggestionText(details.suggestion.source)}
      </span>
    </div>
  );
}

function ClassificationPartsChange({
  details,
  context,
}: {
  details: HistoryDetails<"classification_changed">;
  context: ChangeContext;
}) {
  const { before, after } = details;
  if (before.length === 0) {
    return after.length === 1 ? (
      <PartText part={after[0]} context={context} showAmount={false} markSuggestion={false} />
    ) : (
      <PartsWithAmounts parts={after} context={context} />
    );
  }
  if (before.length === 1 && after.length === 1) {
    const view = onePartChangeView(before[0], after[0], context.currency !== null);
    const showAmount = view.amounts === "shown";
    return (
      <span className="kn-label">
        {view.showBefore && (
          <>
            <PartText part={before[0]} context={context} showAmount={showAmount} markSuggestion />
            {" → "}
          </>
        )}
        <PartText
          part={after[0]}
          context={context}
          showAmount={showAmount}
          markSuggestion={false}
        />
        {view.amounts === "noted" && (
          <span className="text-muted-foreground"> · zmieniono kwotę</span>
        )}
      </span>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <PartList title="Przed" parts={before} context={context} markSuggestion />
      <PartList title="Po" parts={after} context={context} markSuggestion={false} />
      {context.currency === null && <AmountsUnknown />}
    </div>
  );
}

/**
 * The parts whose approval was withdrawn, as they were then. Before and after
 * differ only in the approval, so there is no "before → after" and no
 * "(podpowiedź)": one part with its amount, several as a list.
 */
function WithdrawnApproval({
  details,
  context,
}: {
  details: HistoryDetails<"approval_withdrawn">;
  context: ChangeContext;
}) {
  const { before } = details;
  return before.length === 1 ? (
    <PartText part={before[0]} context={context} showAmount markSuggestion={false} />
  ) : (
    <PartsWithAmounts parts={before} context={context} />
  );
}

/** The fields of an account an edit may record, besides the name. */
type AccountFieldValues = HistoryDetails<"account_updated">["before"];
type AccountField = keyof AccountFieldValues;

/** The value of each field given, in words; a person by the name it has now. */
function accountFieldTexts(
  fields: AccountFieldValues,
  context: ChangeContext,
): Partial<Record<AccountField, string>> {
  return {
    ...(fields.type !== undefined && { type: accountTypeNames[fields.type] }),
    ...(fields.currency !== undefined && { currency: fields.currency }),
    ...(fields.reportingScope !== undefined && {
      reportingScope: historyReportingScopeNames[fields.reportingScope],
    }),
    ...(fields.personId !== undefined && {
      personId: subjectName(context, "person", fields.personId),
    }),
  };
}

const ACCOUNT_FIELDS = Object.keys(accountFieldNames) as AccountField[];

/** "1 część", "3 części": the genitive plural and the plural of "część" are one word. */
function partCount(parts: number): string {
  return `${parts} ${parts === 1 ? "część" : "części"}`;
}

/** Lines of text, one under another. */
function Lines({ lines }: { lines: readonly string[] }) {
  return (
    <ul className="flex flex-col gap-1">
      {lines.map((line) => (
        <li key={line} className="kn-label">
          {line}
        </li>
      ))}
    </ul>
  );
}

/** The tags put on a transaction and taken off it, a line for each. */
function TagsChange({
  details,
  context,
}: {
  details: HistoryDetails<"transaction_tags_changed">;
  context: ChangeContext;
}) {
  return (
    <ul className="flex flex-col gap-1">
      {details.added.map((id) => (
        <li key={id} className="kn-label">
          Dodano: {tagName(context, id)}
        </li>
      ))}
      {details.removed.map((id) => (
        <li key={id} className="kn-label">
          Zdjęto: {tagName(context, id)}
        </li>
      ))}
    </ul>
  );
}

/**
 * An account added: the name it has now (the history keeps no names of the
 * past) and the fields it was added with.
 */
function AccountCreated({
  details,
  context,
}: {
  details: HistoryDetails<"account_created">;
  context: ChangeContext;
}) {
  const texts = accountFieldTexts(details, context);
  return (
    <Lines
      lines={[
        `Nazwa: ${subjectName(context, "account", details.accountId)}`,
        ...ACCOUNT_FIELDS.map((field) => `${accountFieldNames[field]}: ${texts[field] ?? "—"}`),
      ]}
    />
  );
}

/** An account edited: a changed name by the name it has now, and every other field before → after. */
function AccountUpdated({
  details,
  context,
}: {
  details: HistoryDetails<"account_updated">;
  context: ChangeContext;
}) {
  const before = accountFieldTexts(details.before, context);
  const after = accountFieldTexts(details.after, context);
  return (
    <Lines
      lines={[
        ...(details.nameChanged
          ? [`Zmieniono nazwę, obecna: ${subjectName(context, "account", details.accountId)}`]
          : []),
        ...ACCOUNT_FIELDS.flatMap((field) =>
          before[field] === undefined || after[field] === undefined
            ? []
            : [`${accountFieldNames[field]}: ${before[field]} → ${after[field]}`],
        ),
      ]}
    />
  );
}

/** A person set on a transaction by hand, by the name it has now, or "Jak konto" for none. */
function transactionPersonText(id: string | null, context: ChangeContext): string {
  return id === null ? asAccountName : subjectName(context, "person", id);
}

/** A reporting scope set on a transaction by hand, or "Jak konto" for none. */
function transactionScopeText(
  scope: HistoryDetails<"transaction_scope_changed">["before"],
): string {
  return scope === null ? asAccountName : historyReportingScopeNames[scope];
}

/**
 * A transaction added or deleted by hand, as its entry keeps it: its account by
 * the name it has now, its booking date, its amount in its own currency, which
 * the entry carries, so it shows after the transaction is gone too, and its
 * parts, or "Bez kategorii" for none. One part has the amount of the
 * transaction, so only several parts show theirs.
 */
function TransactionSnapshot({
  details,
  context,
}: {
  details: HistoryDetails<"transaction_created" | "transaction_deleted">;
  context: ChangeContext;
}) {
  const own: ChangeContext = { ...context, currency: details.currency };
  const { parts } = details;
  return (
    <div className="flex flex-col gap-1">
      <span className="kn-label">Konto: {subjectName(context, "account", details.accountId)}</span>
      <span>
        Data księgowania: <DateText value={details.bookingDate} />
      </span>
      <span>
        Kwota: <Amount amountMinor={details.amountMinor} currency={details.currency} />
      </span>
      {parts.length === 0 ? (
        <span className="text-muted-foreground">Bez kategorii</span>
      ) : parts.length === 1 ? (
        <span className="kn-label">
          Kategoria:{" "}
          <PartText part={parts[0]} context={own} showAmount={false} markSuggestion={false} />
        </span>
      ) : (
        <PartList title="Części" parts={parts} context={own} markSuggestion={false} />
      )}
    </div>
  );
}

/**
 * A transaction added by hand corrected: the booking date and the amount
 * before → after when they changed (the amounts only while the transaction is
 * there to give their currency), the part the new amount moved with it, and a
 * changed description without its text.
 */
function TransactionUpdated({
  details,
  context,
}: {
  details: HistoryDetails<"transaction_updated">;
  context: ChangeContext;
}) {
  const { before, after, descriptionChanged } = details;
  const { currency } = context;
  return (
    <ul className="flex flex-col gap-1">
      {before.bookingDate !== undefined && after.bookingDate !== undefined && (
        <li>
          Data księgowania: <DateText value={before.bookingDate} /> →{" "}
          <DateText value={after.bookingDate} />
        </li>
      )}
      {before.amountMinor !== undefined && after.amountMinor !== undefined && (
        <li>
          {currency === null ? (
            "Zmieniono kwotę"
          ) : (
            <>
              Kwota: <Amount amountMinor={before.amountMinor} currency={currency} /> →{" "}
              <Amount amountMinor={after.amountMinor} currency={currency} />
            </>
          )}
        </li>
      )}
      {details.parts !== undefined && (
        <li>
          Część: <ClassificationChange details={details.parts} context={context} />
        </li>
      )}
      {descriptionChanged && <li>Zmieniono opis</li>}
    </ul>
  );
}

/** The category of an entry by the name it has now: "Kategoria: Root / Subcategory". */
function categoryLine(context: ChangeContext, id: CategoryId): string {
  return `Kategoria: ${categoryName(context.categoryPaths, id)}`;
}

/**
 * The rows of other areas an entry about labels changed, each column by its
 * name, and only those with a row changed: an entry lists every column, also
 * without one.
 */
function referenceLines(
  references: readonly { table: string; updated: number; merged?: number }[] | undefined,
): string[] {
  return (references ?? []).flatMap((reference) => {
    const merged = reference.merged ?? 0;
    if (reference.updated === 0 && merged === 0) {
      return [];
    }
    const name = labelReferenceTableName(reference.table);
    return [
      reference.merged === undefined
        ? `${name}: ${reference.updated}`
        : `${name}: zmienione ${reference.updated}, połączone ${merged}`,
    ];
  });
}

/**
 * A label renamed: its old spelling → the new one with its parts, or, when it
 * joined another label of the category, both old spellings → the new one with
 * the parts of each; then the rows of other areas that took the new name.
 */
function labelRenamedLines(
  details: HistoryDetails<"label_renamed">,
  context: ChangeContext,
): string[] {
  const { from, to, parts, joined } = details;
  return [
    categoryLine(context, details.categoryId),
    joined === null
      ? `${from} → ${to} (${partCount(parts)})`
      : `${from} i ${joined.label} → ${to} (${parts} + ${joined.parts} części)`,
    ...referenceLines(details.references),
  ];
}

/** Where a category stands in the tree: under a root by its current name, or among the roots. */
function placeName(context: ChangeContext, parentId: CategoryId | null): string {
  return parentId === null
    ? "poziom główny"
    : `pod „${categoryName(context.categoryPaths, parentId)}”`;
}

/**
 * A category merged into another: the name the source had → the target by its
 * name now, the parts and old results moved, the labels the parts got and the
 * kind they took, each when there is any.
 */
function categoryMergedLines(
  details: HistoryDetails<"category_merged">,
  context: ChangeContext,
): string[] {
  const { kindChanged } = details;
  return [
    `Kategoria: ${details.removedName} → ${categoryName(context.categoryPaths, details.targetId)}`,
    `Przeniesione części: ${details.parts}`,
    ...(details.legacyResults > 0
      ? [`Podpowiedzi ze starej wersji: ${details.legacyResults}`]
      : []),
    ...(details.labelsAssigned > 0
      ? [`Etykieta z nazwy kategorii nadana: ${partCount(details.labelsAssigned)}`]
      : []),
    ...(details.labelsUnified > 0
      ? [`Pisownia etykiety kategorii docelowej: ${partCount(details.labelsUnified)}`]
      : []),
    ...(kindChanged === null
      ? []
      : [
          `Rodzaj: ${categoryKindNames[kindChanged.before]} → ${categoryKindNames[kindChanged.after]}`,
        ]),
    // Absent in the entries from before the plan, and for a source without them.
    ...((details.budgetItems ?? 0) > 0
      ? [
          `Pozycje budżetu: ${details.budgetItems}${
            (details.budgetItemsJoined ?? 0) > 0
              ? ` (zsumowane z pozycją kategorii docelowej: ${details.budgetItemsJoined})`
              : ""
          }`,
        ]
      : []),
    ...((details.fixedPlanTerms ?? 0) > 0
      ? [`Warunki stałych pozycji: ${details.fixedPlanTerms}`]
      : []),
    ...((details.fixedPlanMatches ?? 0) > 0
      ? [`Dopasowania stałych pozycji: ${details.fixedPlanMatches}`]
      : []),
    ...((details.classificationRules ?? 0) > 0
      ? [`Reguły: ${details.classificationRules}`]
      : []),
  ];
}

/**
 * A rule added or deleted: the category it suggests by the name it has now,
 * with its label and a class that is not the standard one, its kind, its
 * priority, what it is narrowed to (an account by the name it has now) and
 * where it came from when not by hand. Never its pattern: the rule is a
 * subject of the entry, named by what it matches now.
 */
function ruleLines(details: HistoryDetails<"rule_created">, context: ChangeContext): string[] {
  const narrowing = [
    ...(details.direction === null ? [] : [`kierunek: ${ruleDirectionText(details.direction)}`]),
    ...(details.accountId === null
      ? []
      : [`konto: ${subjectName(context, "account", details.accountId)}`]),
  ];
  return [
    `Cel: ${categoryName(context.categoryPaths, details.categoryId)}` +
      (details.label === null ? "" : ` (${details.label})`) +
      (details.reportingClass === "standard" ? "" : `, ${reportingClassNames[details.reportingClass]}`),
    `Rodzaj: ${ruleKindNames[details.kind]}`,
    `Priorytet: ${details.priority}`,
    `Zawężenia: ${narrowing.length === 0 ? "brak" : narrowing.join(", ")}`,
    ...(details.origin === "manual" ? [] : [`Pochodzenie: ${ruleOriginNames[details.origin]}`]),
  ];
}

/** A stored opening balance on one side of a decision, or "brak" for none. */
function BalanceAmount({
  snapshot,
  currency,
}: {
  snapshot: OpeningBalanceSnapshot | null;
  currency: string;
}) {
  return snapshot === null ? (
    <span className="text-muted-foreground">brak</span>
  ) : (
    <Amount amountMinor={snapshot.amountMinor} currency={currency} />
  );
}

/**
 * A decision about an opening balance: the account by the name it has now,
 * the month, the balance before → after (once when it stayed the same) in the
 * currency of the entry, a change of where it came from, and for a stored
 * balance kept the computed balance it was kept at.
 */
function OpeningBalanceChange({
  details,
  context,
  showKept,
}: {
  details: OpeningBalanceChangeDetails;
  context: ChangeContext;
  showKept: boolean;
}) {
  const { before, after, currency } = details;
  const sameAmount =
    before !== null && after !== null && before.amountMinor === after.amountMinor;
  return (
    <div className="flex flex-col gap-1">
      <span className="kn-label">Konto: {subjectName(context, "account", details.accountId)}</span>
      <span>Miesiąc: {formatMonthName(details.month)}</span>
      <span>
        Saldo: <BalanceAmount snapshot={before} currency={currency} />
        {!sameAmount && (
          <>
            {" → "}
            <BalanceAmount snapshot={after} currency={currency} />
          </>
        )}
      </span>
      {before !== null && after !== null && before.source !== after.source && (
        <span>
          Źródło: {openingBalanceSourceNames[before.source]} →{" "}
          {openingBalanceSourceNames[after.source]}
        </span>
      )}
      {showKept && after !== null && after.keptComputedMinor !== null && (
        <span>
          Wyliczone: <Amount amountMinor={after.keptComputedMinor} currency={currency} />
        </span>
      )}
    </div>
  );
}

/**
 * What was chosen for an account of a bank on one side of a change: the
 * account of the app by the name it has now, with the first day it takes
 * ("od DD.MM.RRRR") when one was set, or the name of the choice.
 */
function BankMappingText({
  snapshot,
  context,
}: {
  snapshot: BankAccountMappingSnapshot;
  context: ChangeContext;
}) {
  if (snapshot.mapping !== "assigned" || snapshot.accountId === undefined) {
    return <>{bankAccountMappingNames[snapshot.mapping]}</>;
  }
  return (
    <>
      {subjectName(context, "account", snapshot.accountId)}
      {snapshot.fetchFrom !== undefined && (
        <>
          , od <DateText value={snapshot.fetchFrom} />
        </>
      )}
    </>
  );
}

/** The accounts of a bank whose choice changed, one per line: before → after. */
function BankAccountsAssigned({
  details,
  context,
}: {
  details: HistoryDetails<"bank_accounts_assigned">;
  context: ChangeContext;
}) {
  return (
    <ul className="flex flex-col gap-1">
      {details.changes.map((change) => (
        <li key={change.connectionAccountId} className="kn-label">
          <BankMappingText snapshot={change.before} context={context} />
          {" → "}
          <BankMappingText snapshot={change.after} context={context} />
        </li>
      ))}
    </ul>
  );
}

/**
 * A decision about a transaction of a bank that waited for one: why it waited
 * and what was decided ("Zmieniona przez bank — przyjęto zmianę"), with what
 * the change of the bank changed (the booking date and the amount before →
 * after, the amounts only while the transaction is there to give their
 * currency, and a changed description or name of the other party without
 * their text), and for a transaction added by hand replaced, the parts the
 * transaction of the bank took from it. Never a description or a name.
 */
function BankRecordResolved({
  details,
  context,
}: {
  details: HistoryDetails<"bank_record_resolved">;
  context: ChangeContext;
}) {
  const { change, parts } = details;
  const { currency } = context;
  const taken = parts?.after ?? [];
  return (
    <ul className="flex flex-col gap-1">
      <li className="kn-label">
        {bankHeldReasonNames[details.reason]} —{" "}
        {details.reason === "unreadable"
          ? bankHeldUnreadableDonePhrase
          : bankHeldDecisionPhrases[details.decision]}
      </li>
      {change?.before.bookingDate !== undefined && change.after.bookingDate !== undefined && (
        <li>
          Data księgowania: <DateText value={change.before.bookingDate} /> →{" "}
          <DateText value={change.after.bookingDate} />
        </li>
      )}
      {change?.before.amountMinor !== undefined && change.after.amountMinor !== undefined && (
        <li>
          {currency === null ? (
            "Zmieniono kwotę"
          ) : (
            <>
              Kwota: <Amount amountMinor={change.before.amountMinor} currency={currency} /> →{" "}
              <Amount amountMinor={change.after.amountMinor} currency={currency} />
            </>
          )}
        </li>
      )}
      {change?.descriptionChanged === true && <li>Zmieniono opis</li>}
      {change?.counterpartyChanged === true && <li>Zmieniono kontrahenta</li>}
      {taken.length === 1 && (
        <li className="kn-label">
          Kategoria z ręcznej:{" "}
          <PartText part={taken[0]} context={context} showAmount={false} markSuggestion={false} />
        </li>
      )}
      {taken.length > 1 && (
        <li>
          <PartList title="Części z ręcznej" parts={taken} context={context} markSuggestion={false} />
        </li>
      )}
    </ul>
  );
}

/**
 * An item of a budget: its category by the name it has now, its label in
 * parentheses, its reporting class unless it is the standard one, and how
 * its amount was worked out unless it was typed by hand.
 */
function budgetItemName(item: BudgetItemSnapshot, context: ChangeContext): string {
  const method = budgetPlanningMethodText(item.planningMethod, item.lookbackMonths);
  return [
    `${categoryName(context.categoryPaths, item.categoryId)}${item.label === null ? "" : ` (${item.label})`}`,
    ...(item.reportingClass === "standard" ? [] : [reportingClassNames[item.reportingClass]]),
    ...(method === null ? [] : [method]),
  ].join(" · ");
}

/**
 * The plan of a month saved: the month and currency (and that the save
 * created the budget), then each item added and removed with its amount, and
 * each changed one with its amount before → after (once when it stayed) and
 * whether its note changed, never the note itself. The amounts have no sign
 * (the kind of the category gives the side), so they keep the text colour.
 */
function BudgetSaved({
  details,
  context,
}: {
  details: HistoryDetails<"budget_saved">;
  context: ChangeContext;
}) {
  const { currency } = details;
  return (
    <ul className="flex flex-col gap-1">
      <li>
        Miesiąc: {formatMonthName(details.month)}, {currency}
        {details.created && <span className="text-muted-foreground"> · nowy budżet</span>}
      </li>
      {details.added.map((item, index) => (
        <li key={`added-${index}`} className="kn-label">
          Dodano: {budgetItemName(item, context)}{" "}
          <Amount amountMinor={item.amountMinor} currency={currency} className="text-foreground" />
        </li>
      ))}
      {details.removed.map((item, index) => (
        <li key={`removed-${index}`} className="kn-label">
          Usunięto: {budgetItemName(item, context)}{" "}
          <Amount amountMinor={item.amountMinor} currency={currency} className="text-foreground" />
        </li>
      ))}
      {details.changed.map(({ before, after, noteChanged }, index) => {
        const name = budgetItemName(before, context);
        const nameAfter = budgetItemName(after, context);
        return (
          <li key={`changed-${index}`} className="kn-label">
            Zmieniono: {name === nameAfter ? name : `${name} → ${nameAfter}`}{" "}
            <Amount amountMinor={before.amountMinor} currency={currency} className="text-foreground" />
            {before.amountMinor !== after.amountMinor && (
              <>
                {" → "}
                <Amount amountMinor={after.amountMinor} currency={currency} className="text-foreground" />
              </>
            )}
            {noteChanged && <span className="text-muted-foreground"> · zmieniono notatkę</span>}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The schedule of a fixed item: how often, from its first due date, and to
 * its end date when it has one.
 */
function ScheduleText({ schedule }: { schedule: FixedPlanScheduleSnapshot }) {
  return (
    <>
      {fixedPlanFrequencyText(schedule.frequency, schedule.interval)},{" "}
      {schedule.frequency === "once" ? "" : "od "}
      <DateText value={schedule.startDate} />
      {schedule.endDate !== null && (
        <>
          {" do "}
          <DateText value={schedule.endDate} />
        </>
      )}
    </>
  );
}

/** Whether two schedules of a fixed item are the same. */
function sameSchedule(a: FixedPlanScheduleSnapshot, b: FixedPlanScheduleSnapshot): boolean {
  return (
    a.frequency === b.frequency &&
    a.interval === b.interval &&
    a.startDate === b.startDate &&
    a.endDate === b.endDate
  );
}

/**
 * The terms of a fixed item, without the month they start in: the category
 * by the name it has now with the label in parentheses, the reporting class
 * unless it is the standard one, the account by the name it has now when
 * there is one, and the amount without a sign (the direction gives it).
 */
function TermsText({
  terms,
  currency,
  context,
}: {
  terms: FixedPlanTermsSnapshot;
  currency: string;
  context: ChangeContext;
}) {
  return (
    <span className="kn-label">
      {categoryName(context.categoryPaths, terms.categoryId)}
      {terms.label !== null && ` (${terms.label})`}{" "}
      <Amount amountMinor={terms.amountMinor} currency={currency} className="text-foreground" />
      {terms.reportingClass !== "standard" && (
        <span className="text-muted-foreground"> · {reportingClassNames[terms.reportingClass]}</span>
      )}
      {terms.accountId !== null && (
        <span className="text-muted-foreground">
          {" "}
          · konto {subjectName(context, "account", terms.accountId)}
        </span>
      )}
    </span>
  );
}

/** Whether two terms of a fixed item plan the same, whatever month they start in. */
function sameTerms(a: FixedPlanTermsSnapshot, b: FixedPlanTermsSnapshot): boolean {
  return (
    a.amountMinor === b.amountMinor &&
    a.categoryId === b.categoryId &&
    a.label === b.label &&
    a.reportingClass === b.reportingClass &&
    a.accountId === b.accountId
  );
}

/** A fixed item added: its direction and currency, its schedule and the terms it starts with. */
function FixedItemCreated({
  details,
  context,
}: {
  details: HistoryDetails<"fixed_item_created">;
  context: ChangeContext;
}) {
  return (
    <ul className="flex flex-col gap-1">
      <li>
        {fixedPlanDirectionNames[details.direction]}, {details.currency},{" "}
        <ScheduleText schedule={details.schedule} />
      </li>
      <li>
        <TermsText terms={details.terms} currency={details.currency} context={context} />
      </li>
    </ul>
  );
}

/**
 * A fixed item changed: the month the change works from, the terms of that
 * month before → after (once when they stayed the same), the later changes it
 * replaced, the schedule before → after when it changed, and whether the name
 * or the note changed, never their text.
 */
function FixedItemChanged({
  details,
  context,
}: {
  details: HistoryDetails<"fixed_item_changed">;
  context: ChangeContext;
}) {
  const { currency, schedule } = details;
  return (
    <ul className="flex flex-col gap-1">
      <li>Od miesiąca: {formatMonthName(details.fromMonth)}</li>
      <li>
        <TermsText terms={details.before} currency={currency} context={context} />
        {!sameTerms(details.before, details.after) && (
          <>
            {" → "}
            <TermsText terms={details.after} currency={currency} context={context} />
          </>
        )}
      </li>
      {schedule !== undefined && !sameSchedule(schedule.before, schedule.after) && (
        <li>
          Harmonogram: <ScheduleText schedule={schedule.before} />
          {" → "}
          <ScheduleText schedule={schedule.after} />
        </li>
      )}
      {details.replacedLaterTerms > 0 && (
        <li className="text-muted-foreground">
          Zastąpione późniejsze zmiany: {details.replacedLaterTerms}
        </li>
      )}
      {details.nameChanged && <li className="text-muted-foreground">Zmieniono nazwę</li>}
      {details.noteChanged && <li className="text-muted-foreground">Zmieniono notatkę</li>}
    </ul>
  );
}

/** What was decided about one occurrence: skipped, another amount, or as the terms say. */
function OccurrenceStateText({
  state,
  currency,
}: {
  state: FixedOccurrenceState;
  currency: string;
}) {
  if (state.skipped) {
    return <>pominięte</>;
  }
  return state.amountMinor === null ? (
    <>kwota z warunków</>
  ) : (
    <>
      inna kwota{" "}
      <Amount amountMinor={state.amountMinor} currency={currency} className="text-foreground" />
    </>
  );
}

/**
 * A match of an occurrence of a fixed item to the transaction of the entry,
 * or its undoing: the due date, the state before → after, and what the match
 * froze (the amount planned, the category with its label, the reporting
 * class unless it is the standard one). The item is a subject of the entry.
 */
function OccurrenceMatchChange({
  details,
  context,
  matched,
}: {
  details: HistoryDetails<"fixed_occurrence_matched" | "fixed_occurrence_unmatched">;
  context: ChangeContext;
  matched: boolean;
}) {
  const { resolved } = details;
  return (
    <ul className="flex flex-col gap-1">
      <li>
        Termin <DateText value={details.dueDate} />:{" "}
        {matched ? "spodziewane → zapłacone" : "zapłacone → spodziewane"}
      </li>
      <li className="kn-label">
        W planie: <Amount amountMinor={resolved.amountMinor} currency={details.currency} />,{" "}
        {categoryName(context.categoryPaths, resolved.categoryId)}
        {resolved.label !== null && ` (${resolved.label})`}
        {resolved.reportingClass !== "standard" &&
          `, ${reportingClassNames[resolved.reportingClass]}`}
      </li>
    </ul>
  );
}

/** How the details of every kind are shown; a kind missing here is a type error. */
const entryChangeRenderers: {
  [K in HistoryEntryKind]: (details: HistoryDetails<K>, context: ChangeContext) => ReactNode;
} = {
  classification_assigned: (details, context) => (
    <ClassificationChange details={details} context={context} />
  ),
  classification_changed: (details, context) => (
    <ClassificationChange details={details} context={context} />
  ),
  classification_approved: (details, context) => (
    <ClassificationChange details={details} context={context} />
  ),
  // An entry written before the migration counted the labels it unified, the
  // people it created, a new name of a built-in category, the opening
  // balances, the budgets or the fixed items it moved has no such field.
  legacy_data_migrated: (details) =>
    `Konta: ${details.accounts}, kategorie: ${details.categories}, transakcje: ${details.transactions}` +
    (details.openingBalances === undefined ? "" : `, salda: ${details.openingBalances}`) +
    (details.budgets === undefined ? "" : `, budżety: ${details.budgets}`) +
    (details.budgetItems === undefined ? "" : `, pozycje budżetu: ${details.budgetItems}`) +
    (details.plannedRefunds === undefined
      ? ""
      : `, planowane zwroty: ${details.plannedRefunds}`) +
    (details.fixedItems === undefined ? "" : `, stałe pozycje: ${details.fixedItems}`) +
    (details.skippedOccurrences === undefined
      ? ""
      : `, pominięte wystąpienia serii: ${details.skippedOccurrences}`) +
    (details.pastOccurrencesMatched === undefined
      ? ""
      : `, wcześniejsze wystąpienia dopasowane: ${details.pastOccurrencesMatched}`) +
    (details.pastOccurrencesSkipped === undefined
      ? ""
      : `, wcześniejsze wystąpienia pominięte: ${details.pastOccurrencesSkipped}`) +
    (details.rules === undefined ? "" : `, reguły: ${details.rules}`) +
    (details.rulesDeleted === undefined ? "" : `, usunięte reguły: ${details.rulesDeleted}`) +
    (details.ruleLabelsDropped === undefined
      ? ""
      : `, porzucone etykiety reguł: ${details.ruleLabelsDropped}`) +
    (details.counterparties === undefined
      ? ""
      : `, transakcje z kontrahentem: ${details.counterparties}`) +
    (details.labelSpellingsUnified === undefined
      ? ""
      : `, ujednolicone etykiety: ${details.labelSpellingsUnified}`) +
    (details.people === undefined ? "" : `, nowe osoby: ${details.people}`) +
    (details.builtinRenamed === true ? ", zmieniona nazwa kategorii wbudowanej" : ""),
  approval_withdrawn: (details, context) => (
    <WithdrawnApproval details={details} context={context} />
  ),
  // Two or more parts on one side at least, so always the lists of parts.
  split_saved: (details, context) => <ClassificationChange details={details} context={context} />,
  // The name a person has now; the history keeps no names of the past.
  person_created: (details, context) => (
    <span className="kn-label">Nazwa: {subjectName(context, "person", details.personId)}</span>
  ),
  person_renamed: (details, context) => (
    <span className="kn-label">
      Obecna nazwa: {subjectName(context, "person", details.personId)}
    </span>
  ),
  // The person is gone, so its entry keeps the name it had.
  person_deleted: (details) => <span className="kn-label">Nazwa: {details.removedName}</span>,
  account_created: (details, context) => <AccountCreated details={details} context={context} />,
  account_updated: (details, context) => <AccountUpdated details={details} context={context} />,
  // The account is gone, so its entry keeps the name it had.
  account_deleted: (details) => <span className="kn-label">Nazwa: {details.removedName}</span>,
  transaction_person_changed: (details, context) => (
    <span className="kn-label">
      Osoba: {transactionPersonText(details.before, context)} →{" "}
      {transactionPersonText(details.after, context)}
    </span>
  ),
  transaction_scope_changed: (details) => (
    <span className="kn-label">
      Zakres: {transactionScopeText(details.before)} → {transactionScopeText(details.after)}
    </span>
  ),
  // Never the text of the comment, only what happened to it.
  transaction_comment_changed: (details) => (
    <span className="kn-label">{commentChangeNames[details.change]}</span>
  ),
  // Both accounts by the names they have now.
  transaction_account_changed: (details, context) => (
    <span className="kn-label">
      Konto: {subjectName(context, "account", details.fromAccountId)} →{" "}
      {subjectName(context, "account", details.toAccountId)}
    </span>
  ),
  // The source is gone, so its entry keeps the name it had; the target by the
  // name it has now. An entry written before the opening balances has no
  // numbers of them.
  account_merged: (details, context) => (
    <Lines
      lines={[
        `Konto: ${details.removedName} → ${subjectName(context, "account", details.targetId)}`,
        `Przeniesione transakcje: ${details.transactions}`,
        ...(details.legacyMapRows > 0
          ? [`Konta ze starej wersji: ${details.legacyMapRows}`]
          : []),
        ...((details.openingBalancesSummed ?? 0) > 0
          ? [`Zsumowane salda otwarcia: ${details.openingBalancesSummed}`]
          : []),
        ...((details.openingBalancesDropped ?? 0) > 0
          ? [`Usunięte salda otwarcia: ${details.openingBalancesDropped}`]
          : []),
        ...((details.bankMappingsMoved ?? 0) > 0
          ? [`Przypisania kont banku: ${details.bankMappingsMoved}`]
          : []),
        ...((details.fixedPlanTerms ?? 0) > 0
          ? [`Warunki stałych pozycji: ${details.fixedPlanTerms}`]
          : []),
        ...((details.classificationRules ?? 0) > 0
          ? [`Reguły: ${details.classificationRules}`]
          : []),
      ]}
    />
  ),
  transaction_created: (details, context) => (
    <TransactionSnapshot details={details} context={context} />
  ),
  transaction_updated: (details, context) => (
    <TransactionUpdated details={details} context={context} />
  ),
  // The transaction is gone, so its entry keeps what it was, without its
  // description and comment.
  transaction_deleted: (details, context) => (
    <div className="flex flex-col gap-1">
      <TransactionSnapshot details={details} context={context} />
      {details.fixedPlanMatch !== undefined && (
        <span className="kn-label">
          Zapłacone wystąpienie stałej pozycji{" "}
          {subjectName(context, "fixed_plan_item", details.fixedPlanMatch.itemId)} z terminem{" "}
          <DateText value={details.fixedPlanMatch.dueDate} /> jest znowu spodziewane
        </span>
      )}
      {details.tagIds !== undefined && (
        <span className="kn-label">
          Tagi: {details.tagIds.map((id) => tagName(context, id)).join(", ")}
        </span>
      )}
    </div>
  ),
  // The category by its current name, then each label: its old spellings → the one it has now.
  label_spellings_unified: (details, context) => (
    <Lines
      lines={[
        `Kategoria: ${categoryName(context.categoryPaths, details.categoryId)}`,
        ...details.labels.map(
          (label) => `${label.from.join(", ")} → ${label.to} (${partCount(label.parts)})`,
        ),
      ]}
    />
  ),
  // The category by the name it has now (the history keeps no names of the
  // past), with the kind and type it was added with.
  category_created: (details, context) => (
    <Lines
      lines={[
        categoryLine(context, details.categoryId),
        `Rodzaj: ${categoryKindNames[details.kind]}`,
        `Typ: ${categoryTypeNames[details.type]}`,
      ]}
    />
  ),
  // A changed name by the name it has now, and the kind before → after.
  category_updated: (details, context) => (
    <Lines
      lines={[
        details.nameChanged
          ? `Zmieniono nazwę, obecna: ${categoryName(context.categoryPaths, details.categoryId)}`
          : categoryLine(context, details.categoryId),
        ...(details.before.kind !== undefined && details.after.kind !== undefined
          ? [`Rodzaj: ${categoryKindNames[details.before.kind]} → ${categoryKindNames[details.after.kind]}`]
          : []),
      ]}
    />
  ),
  // Positions from 1, as a list counts them.
  category_reordered: (details, context) => (
    <Lines
      lines={[
        categoryLine(context, details.categoryId),
        `Pozycja: ${details.fromPosition + 1} → ${details.toPosition + 1}`,
      ]}
    />
  ),
  category_labels_enabled: (details, context) => (
    <Lines
      lines={[
        categoryLine(context, details.categoryId),
        `Etykieta „${UNLABELED_PART_LABEL}” nadana: ${partCount(details.parts)}`,
        ...referenceLines(details.references),
      ]}
    />
  ),
  category_labels_disabled: (details, context) => (
    <Lines
      lines={[
        categoryLine(context, details.categoryId),
        `Etykieta „${UNLABELED_PART_LABEL}” usunięta: ${partCount(details.parts)}`,
        ...referenceLines(details.references),
      ]}
    />
  ),
  // The category is gone, so its entry keeps the name it had.
  category_deleted: (details) => <span className="kn-label">Nazwa: {details.removedName}</span>,
  label_renamed: (details, context) => <Lines lines={labelRenamedLines(details, context)} />,
  // The category and both places by the names they have now.
  category_moved: (details, context) => (
    <Lines
      lines={[
        categoryLine(context, details.categoryId),
        `Miejsce: ${placeName(context, details.fromParentId)} → ${placeName(context, details.toParentId)}`,
      ]}
    />
  ),
  // The source is gone, so its entry keeps the name it had; the target by the
  // name it has now.
  category_merged: (details, context) => <Lines lines={categoryMergedLines(details, context)} />,
  opening_balance_set: (details, context) => (
    <OpeningBalanceChange details={details} context={context} showKept={false} />
  ),
  opening_balance_computed_accepted: (details, context) => (
    <OpeningBalanceChange details={details} context={context} showKept={false} />
  ),
  // The amount stays; the computed balance it was kept at is what changed.
  opening_balance_difference_kept: (details, context) => (
    <OpeningBalanceChange details={details} context={context} showKept />
  ),
  opening_balance_deleted: (details, context) => (
    <OpeningBalanceChange details={details} context={context} showKept={false} />
  ),
  // The bank is no field: only the deletion of a connection keeps its name.
  bank_connected: (details) => (
    <Lines
      lines={[
        `Konta banku: ${details.accounts}`,
        ...(details.businessAccounts > 0
          ? [`Firmowe, niepobierane: ${details.businessAccounts}`]
          : []),
      ]}
    />
  ),
  bank_accounts_assigned: (details, context) => (
    <BankAccountsAssigned details={details} context={context} />
  ),
  // Numbers only: the accounts are the subjects of the entry, and neither a
  // description nor an amount of a transaction of the bank is kept.
  bank_sync_completed: (details) => bankSyncChangeText(details),
  bank_record_resolved: (details, context) => (
    <BankRecordResolved details={details} context={context} />
  ),
  // The accounts are the subjects of the entry; the name of the bank is kept
  // only once the connection is deleted.
  bank_connection_removed: (details) => bankConnectionRemovedText(details),
  // Numbers only: the accounts are the subjects of the entry.
  bank_connection_renewed: (details) => bankConnectionRenewedText(details),
  // The amounts in the currency of the budget, which the entry carries; never a note.
  budget_saved: (details, context) => <BudgetSaved details={details} context={context} />,
  // The item is a subject of the entry, by the name it has now.
  fixed_item_created: (details, context) => (
    <FixedItemCreated details={details} context={context} />
  ),
  fixed_item_changed: (details, context) => (
    <FixedItemChanged details={details} context={context} />
  ),
  fixed_item_ended: (details) => (
    <ul className="flex flex-col gap-1">
      <li>
        Koniec:{" "}
        {details.endDate.before === null ? (
          <span className="text-muted-foreground">brak</span>
        ) : (
          <DateText value={details.endDate.before} />
        )}
        {" → "}
        <DateText value={details.endDate.after} />
      </li>
      {details.removedEvents > 0 && (
        <li className="text-muted-foreground">
          Usunięte decyzje o wystąpieniach po końcu: {details.removedEvents}
        </li>
      )}
    </ul>
  ),
  // The item is gone, so its entry keeps the name it had.
  fixed_item_deleted: (details) => <span className="kn-label">Nazwa: {details.removedName}</span>,
  fixed_occurrence_set: (details) => (
    <span>
      Termin <DateText value={details.dueDate} />:{" "}
      <OccurrenceStateText state={details.before} currency={details.currency} />
      {" → "}
      <OccurrenceStateText state={details.after} currency={details.currency} />
    </span>
  ),
  // The transaction is that of the entry; the item and the category are its subjects.
  fixed_occurrence_matched: (details, context) => (
    <OccurrenceMatchChange details={details} context={context} matched />
  ),
  fixed_occurrence_unmatched: (details, context) => (
    <OccurrenceMatchChange details={details} context={context} matched={false} />
  ),
  fixed_candidate_dismissed: (details) => (
    <span>
      Termin <DateText value={details.dueDate} />: transakcja nie będzie już podpowiadana
    </span>
  ),
  // The rule is a subject of the entry, named by what it matches now.
  rule_created: (details, context) => <Lines lines={ruleLines(details, context)} />,
  rule_deleted: (details, context) => <Lines lines={ruleLines(details, context)} />,
  // The name a tag has now; the history keeps no names of the past.
  tag_created: (details, context) => (
    <Lines
      lines={[
        `Nazwa: ${tagName(context, details.tagId)}`,
        `Kolor: ${tagColorNames[details.color]}`,
      ]}
    />
  ),
  tag_renamed: (details, context) => (
    <span className="kn-label">Obecna nazwa: {tagName(context, details.tagId)}</span>
  ),
  tag_recolored: (details, context) => (
    <Lines
      lines={[
        `Nazwa: ${tagName(context, details.tagId)}`,
        `Kolor: ${tagColorNames[details.before]} → ${tagColorNames[details.after]}`,
      ]}
    />
  ),
  // The tag is gone, so its entry keeps the name it had.
  tag_deleted: (details) => (
    <Lines
      lines={[
        `Nazwa: ${details.removedName}`,
        `Transakcje, z których zdjęto tag: ${details.transactions}`,
      ]}
    />
  ),
  transaction_tags_changed: (details, context) => (
    <TagsChange details={details} context={context} />
  ),
};

/** The change recorded by an entry, by the renderer of its kind. */
export function EntryChange<K extends HistoryEntryKind>({
  entry,
  categoryPaths,
  currency,
  subjects,
}: {
  entry: { kind: K; details: HistoryDetails<K> };
  categoryPaths: CategoryPaths;
  currency: string | null;
  subjects: readonly HistorySubjectItem[];
}) {
  return entryChangeRenderers[entry.kind](entry.details, { categoryPaths, currency, subjects });
}
