// Polish names of the values that the code and the database keep as English
// identifiers. Used only by the presentation layer. Each record is typed from
// the schema enum or the list of values it names, so a new value without a name
// here fails the type check.

import type { OpeningBalanceStatus } from "@/lib/balances/opening-balances";
import type { BankBalanceWarningItem, BankSyncResultCounts } from "@/lib/banking/action-state";
import type { ApplyAllCounts } from "@/lib/budget/apply-suggestions";
import type { SkipReason } from "@/lib/banking/entries";
import type { SyncErrorKind } from "@/lib/banking/sync-error";
import type { ChatProgress, ChatTurnProblem } from "@/lib/chat/conversation";
import { UNLABELED_PART_LABEL } from "@/lib/catalog/labels";
import type { CategoryMoveBlock } from "@/lib/catalog/category-options";
import { formatDateTime, formatMonthGenitiveName } from "@/lib/dates/format";
import type {
  accountType,
  bankAccountMapping,
  bankAccountUsage,
  bankConnectionStatus,
  bankHeldReason,
  bankSyncOutcome,
  bankSyncTrigger,
  budgetPlanningMethod,
  categoryKind,
  categorySuggestionSource,
  categorySuggestionStatus,
  categoryType,
  chatProposalStatus,
  classificationRuleKind,
  classificationRuleOrigin,
  fixedPlanDirection,
  fixedPlanFrequency,
  historyEntryKind,
  historySource,
  historySubjectKind,
  legacySourceKind,
  openingBalanceSource,
  reportingClass,
  reportingScope,
  transactionOrigin,
} from "@/lib/db/schema";
import type { BudgetSide } from "@/lib/budget/budget-groups";
import type { BudgetItemProblem } from "@/lib/budget/month-budget";
import { BUDGET_NOTE_MAX_LENGTH, type PlanItemReason } from "@/lib/budget/plan-rules";
import type { SuggestionMethod } from "@/lib/budget/suggestions";
import type { OccurrenceStatus } from "@/lib/fixed-plan/occurrences";
import type { FixedTermProblem } from "@/lib/fixed-plan/queries";
import {
  FIXED_ITEM_NAME_MAX_LENGTH,
  FIXED_ITEM_NOTE_MAX_LENGTH,
  type FixedItemReason,
} from "@/lib/fixed-plan/rules";
import type { AmountInputProblem } from "@/lib/money/parse";
import type { HistoryArea } from "@/lib/history/areas";
import type {
  AccountUpdatedDetails,
  BankConnectionRemovedDetails,
  BankConnectionRenewedDetails,
  BankHeldDecision,
  CommentChange,
  HistoryReportingScope,
} from "@/lib/history/entries";
import type { AnnualAmounts } from "@/lib/reporting/annual";
import type { ApplySuggestionsSummary } from "@/lib/category-suggestions/apply-write";
import type { RuleMatch, RuleMode } from "@/lib/rules/pattern";
import type { RuleProblem } from "@/lib/rules/rule-problem";
import type { MatrixSide } from "@/lib/reporting/category-totals";
import type { MonthTotals, ReportingView } from "@/lib/reporting/month-totals";
import type { TagColor } from "@/lib/tags/colors";
import type { ClassificationState } from "@/lib/transactions/classification-state";
import type { AttentionFilter, Direction, SuggestionFilter } from "@/lib/transactions/filters";
import type { ManualDirection } from "@/lib/transactions/manual-fields";
import type { SourceTrace } from "@/lib/transactions/queries";

/** The name of the app, in the brand and in the titles of the browser tab. */
export const appName = "Kasa Nostra";

/** What the app is for, under its name in the brand. */
export const appCaption = "Finanse domowe";

type EnumValue<E extends { enumValues: readonly string[] }> = E["enumValues"][number];

/**
 * The label the parts without one get when their category becomes labeled.
 * A value of the data, kept with the rules of labels, which the writes load
 * without this file; shown under this name.
 */
export { UNLABELED_PART_LABEL } from "@/lib/catalog/labels";

/**
 * The amount fields of the month totals that the overview shows as cards; the
 * refunds are a line in the card of the income.
 */
type MonthMetric = Exclude<
  { [K in keyof MonthTotals]: MonthTotals[K] extends bigint ? K : never }[keyof MonthTotals],
  "pendingAmountMinor" | "incomeRefunds"
>;

export const accountTypeNames: Record<EnumValue<typeof accountType>, string> = {
  bank: "Konto bankowe",
  cash: "Gotówka",
  investment: "Inwestycje",
  liability: "Zobowiązanie",
  other: "Inne",
};

export const reportingScopeNames: Record<EnumValue<typeof reportingScope>, string> = {
  personal: "Prywatne",
  business: "Firmowe",
};

/**
 * The names of the reporting scopes an entry of the history may hold: those
 * above, plus the retired scope that old entries still name.
 */
export const historyReportingScopeNames: Record<HistoryReportingScope, string> = {
  ...reportingScopeNames,
  excluded: "Wyłączone",
};

export const categoryKindNames: Record<EnumValue<typeof categoryKind>, string> = {
  income: "Przychód",
  expense: "Wydatek",
  transfer: "Transfer",
};

export const categoryTypeNames: Record<EnumValue<typeof categoryType>, string> = {
  standard: "Zwykła",
  labeled: "Z etykietami",
};

export const reportingClassNames: Record<EnumValue<typeof reportingClass>, string> = {
  standard: "Zwykła",
  business_tax: "Podatek firmowy",
  business_expense: "Koszt firmowy",
  savings_investment: "Oszczędności i inwestycje",
};

export const classificationStateNames: Record<ClassificationState, string> = {
  unclassified: "Niesklasyfikowana",
  needs_review: "Do przeglądu",
  approved: "Zatwierdzona",
};

/** The states as a filter of the transaction list, naming the transactions in each. */
export const classificationStateFilterNames: Record<ClassificationState, string> = {
  unclassified: "Niesklasyfikowane",
  needs_review: "Do przeglądu",
  approved: "Zatwierdzone",
};

/** The column of the transaction list with the classification state of each row. */
export const classificationStateColumnName = "Stan";

/** The sign of an amount as a filter of the transaction list. */
export const directionNames: Record<Direction, string> = {
  income: "Wpływy",
  expense: "Wydatki",
};

/** The direction of one transaction added by hand, in its form. */
export const manualDirectionNames: Record<ManualDirection, string> = {
  expense: "Wydatek",
  income: "Wpływ",
};

/** Where a transaction came from, in its details. */
export const transactionOriginNames: Record<EnumValue<typeof transactionOrigin>, string> = {
  legacy_migration: "Przeniesiona ze starej wersji",
  manual: "Dodana ręcznie",
  bank: "Pobrana z banku",
};

/** The texts of the details of a transaction that are terms of their own. */
export const transactionDetailsTexts = {
  /** The reporting scope set on the transaction by hand. */
  scopeField: "Zakres transakcji",
  sourceTrace: "Ślad źródła",
  parts: "Części",
  /** After the person of the transaction, in brackets: where it comes from. */
  personFromAccount: "jak konto",
  personOverridden: "ustawiona ręcznie",
} as const;

/** What is left of the amount of a transaction for its parts, in the split editor, followed by ":". */
export const splitRemainingName = "Pozostało do podziału";

/** The texts of the fields of a part in the split editor that are terms of their own. */
export const splitEditorTexts = {
  reportingClass: "Klasa",
  /** The toast of a save refused only at the fields of its parts, which say why. */
  partsRefused: "Popraw zaznaczone pola części.",
} as const;

/** The numbers of the reporting scope on the confirmation of a move of transactions to another account. */
export const moveImpactTexts = {
  /** Followed by the name of the scope of the target account in quotes. */
  scopeFollows: "Przyjmą zakres",
  scopeKept: "Zachowają własny zakres",
} as const;

/** The badge of a transaction that may be a duplicate of another one. */
export const possibleDuplicateName = "Możliwy duplikat";

export const legacySourceKindNames: Record<EnumValue<typeof legacySourceKind>, string> = {
  legacy_excel: "Arkusz",
  bank_file: "Plik z banku",
  bank_api: "Połączenie z bankiem",
  manual: "Ręcznie",
};

/**
 * The fields of an account that an edit records in the history besides the
 * name (`account_updated`), in the order the history shows them.
 */
export const accountFieldNames: Record<keyof AccountUpdatedDetails["before"], string> = {
  type: "Typ",
  currency: "Waluta",
  reportingScope: "Zakres",
  personId: "Osoba",
};

/**
 * The fields of the source trace in the details of a transaction. The importer
 * type and version are shown as one field, named by `importerType`.
 */
export const sourceTraceFieldNames: Record<Exclude<keyof SourceTrace, "importerVersion">, string> =
  {
    sourceFileName: "Plik",
    sourceSheet: "Arkusz",
    sourceCell: "Komórka",
    sourceRecordIndex: "Wiersz w pliku",
    rawSourceValue: "Wartość w pliku",
    importerType: "Import",
    bankName: "Bank",
    bankProvider: "Dostawca",
    bankCountry: "Kraj",
    bankSyncStartedAt: "Pobrano",
  };

/** The source of a transaction downloaded from a bank by this version, in its details. */
export const BANK_SOURCE_NAME = "Połączenie z bankiem";

/** The name of the other party of a transaction in its details, as the bank or the old version gave it. */
export const COUNTERPARTY_FIELD_NAME = "Kontrahent";

/** The fields of the trace of a transaction downloaded from a bank by this version. */
export const bankSourceTraceFieldNames = {
  origin: "Pochodzenie",
  bankName: "Bank",
  provider: "Dostawca",
  bankCountry: "Kraj",
  firstSyncedAt: "Pobrano",
  connectionStatus: "Stan połączenia",
} as const;

/** After the name of the bank of a transaction whose connection was deleted: "(usunięte 08.12.2026)". */
export const BANK_SOURCE_DELETED_PREFIX = "usunięte";

/** The trace of a transaction that holds nothing more about its source. */
export const LEGACY_TRACE_EMPTY = "Stara wersja nie zapisała dalszych danych o źródle.";

/** The transactions a filter of the list picks out for a look. */
export const attentionFilterNames: Record<AttentionFilter, string> = {
  "income-in-expense": "Wpływy w kategoriach wydatku",
};

/** The labels of the filters of the transaction list that are terms of their own. */
export const transactionFilterTexts = {
  tags: "Tagi",
  reportingClass: "Klasa raportowania",
  duplicates: "Duplikaty",
  attention: "Do sprawdzenia",
} as const;

/** The sums under the transaction list, one line per currency. */
export const transactionListSumTexts = {
  title: "Suma listy",
  inflow: "Wpływy",
  outflow: "Wydatki",
  total: "Razem",
} as const;

/** The filter of the transaction list by the label of a part, which a link sets. */
export const labelFilterName = "Etykieta";
/** The link that drops the label filter and keeps the others. */
export const removeLabelFilterName = "Usuń filtr etykiety";

/** What an entry of the history of decisions records. */
export const historyEntryKindNames: Record<EnumValue<typeof historyEntryKind>, string> = {
  classification_assigned: "Przypisano kategorię",
  classification_changed: "Zmieniono klasyfikację",
  classification_approved: "Zatwierdzono podpowiedź",
  legacy_data_migrated: "Przeniesiono dane ze starej wersji",
  approval_withdrawn: "Cofnięto zatwierdzenie",
  split_saved: "Zapisano podział",
  person_created: "Dodano osobę",
  person_renamed: "Zmieniono nazwę osoby",
  person_deleted: "Usunięto osobę",
  account_created: "Dodano konto",
  account_updated: "Zmieniono konto",
  account_deleted: "Usunięto konto",
  transaction_person_changed: "Zmieniono osobę transakcji",
  transaction_scope_changed: "Zmieniono zakres transakcji",
  transaction_comment_changed: "Zmieniono komentarz transakcji",
  transaction_account_changed: "Przeniesiono na inne konto",
  account_merged: "Scalono konta",
  transaction_created: "Dodano transakcję",
  transaction_updated: "Poprawiono transakcję",
  transaction_deleted: "Usunięto transakcję",
  label_spellings_unified: "Ujednolicono pisownię etykiet",
  category_created: "Dodano kategorię",
  category_updated: "Zmieniono kategorię",
  category_reordered: "Zmieniono kolejność kategorii",
  category_labels_enabled: "Włączono etykiety kategorii",
  category_labels_disabled: "Wyłączono etykiety kategorii",
  category_deleted: "Usunięto kategorię",
  label_renamed: "Zmieniono nazwę etykiety",
  category_moved: "Przeniesiono kategorię",
  category_merged: "Scalono kategorie",
  opening_balance_set: "Wpisano saldo otwarcia",
  opening_balance_computed_accepted: "Przyjęto wyliczone saldo",
  opening_balance_difference_kept: "Zostawiono wpisane saldo",
  opening_balance_deleted: "Usunięto saldo otwarcia",
  bank_connected: "Połączono bank",
  bank_accounts_assigned: "Przypisano konta banku",
  bank_sync_completed: "Pobrano operacje z banku",
  bank_record_resolved: "Rozstrzygnięto operację z banku",
  bank_connection_removed: "Usunięto połączenie z bankiem",
  bank_connection_renewed: "Odnowiono zgodę banku",
  budget_saved: "Zapisano plan budżetu",
  fixed_item_created: "Dodano stałą pozycję",
  fixed_item_changed: "Zmieniono stałą pozycję",
  fixed_item_ended: "Zakończono stałą pozycję",
  fixed_item_deleted: "Usunięto stałą pozycję",
  fixed_occurrence_set: "Zmieniono wystąpienie stałej pozycji",
  fixed_occurrence_matched: "Dopasowano transakcję do stałej pozycji",
  fixed_occurrence_unmatched: "Cofnięto dopasowanie do stałej pozycji",
  fixed_candidate_dismissed: "Odrzucono podpowiedź do stałej pozycji",
  rule_created: "Dodano regułę",
  rule_deleted: "Usunięto regułę",
  tag_created: "Dodano tag",
  tag_renamed: "Zmieniono nazwę tagu",
  tag_recolored: "Zmieniono kolor tagu",
  tag_deleted: "Usunięto tag",
  transaction_tags_changed: "Zmieniono tagi transakcji",
};

/** Where a stored opening balance came from. */
export const openingBalanceSourceNames: Record<EnumValue<typeof openingBalanceSource>, string> = {
  migrated: "przeniesione",
  manual: "wpisane",
};

/**
 * The state of the opening balance of an account, as its badge on the month
 * overview says it; a computed balance adds the month it is computed from
 * ("wyliczone z marca 2026").
 */
export const openingBalanceStatusNames: Record<OpeningBalanceStatus, string> = {
  migrated: openingBalanceSourceNames.migrated,
  manual: openingBalanceSourceNames.manual,
  computed: "wyliczone",
  missing: "brak salda",
};

/**
 * The month a balance is computed from, after "wyliczone" or "wyliczane":
 * "z marca 2026", and "ze" where Polish needs it, before s, z, ś, ź, ż or w
 * followed by a consonant: "ze stycznia 2026", "ze września 2026".
 */
export function computedFromMonthText(month: string): string {
  const name = formatMonthGenitiveName(month);
  return `${/^[szśźżw][^aąeęioóuy]/.test(name) ? "ze" : "z"} ${name}`;
}

/**
 * The key of a term of the app's own that the user can open an explanation
 * of where it is shown (`Term` and `TermBadge` in `src/components/ui/term.tsx`).
 * A key names a meaning, never the visible word, since one word may mean
 * several things: a family of states is `family.value` over every value of
 * the name map behind its badge, a single term a camel-case name.
 */
export type TermKey =
  | `classificationState.${keyof typeof classificationStateNames}`
  | `chatProposalStatus.${keyof typeof chatProposalStatusNames}`
  | `openingBalanceStatus.${OpeningBalanceStatus}`
  | `occurrenceStatus.${keyof typeof occurrenceStatusNames}`
  | `bankSyncOutcome.${keyof typeof bankSyncOutcomeNames}`
  | `bankConnectionStatus.${keyof typeof bankConnectionStatusNames}`
  | `bankHeldReason.${keyof typeof bankHeldReasonNames}`
  | `reportingScope.${keyof typeof reportingScopeNames}`
  | `reportingClass.${keyof typeof reportingClassNames}`
  | `bankAccountUsage.${keyof typeof bankAccountUsageNames}`
  | `categoryType.${keyof typeof categoryTypeNames}`
  | "possibleDuplicate"
  | "scopeOverridden"
  | "hasComment"
  | "ruleToFix"
  | "builtinCategory"
  | "fixedTermsToFix"
  | "outsidePlan"
  | "overrun"
  | "budgetOverPool"
  | "proposalItemChanged"
  | "bankAccountMissing"
  | "consentExpired"
  | "categorySuggestionPending"
  | "categorySuggestionConflict"
  | "suggestionRuleDeleted"
  | "candidateSameAccount"
  | "candidateSameCategory"
  | "budgetPool"
  | "budgetToAllocate"
  | "heldRecords"
  | `metric.${keyof typeof annualMetricNames}`
  | `suggestionMethod.${SuggestionMethod}`
  | "attentionSection"
  | "classificationCompleteness"
  | "reportingView"
  | "monthPlan"
  | "budgetExecution"
  | "openingBalances"
  | "openingTotal"
  | "openingDifference"
  | "differenceKept"
  | "differencePending"
  | "refundCandidates"
  | "topOverruns"
  | "plannedFixed"
  | "plannedManual"
  | "budgetLeft"
  | "budgetItemToFix"
  | "directInCategory"
  | "budgetSuggestions"
  | "totalWithFixed"
  | "noHistory"
  | "emptyLabel"
  | "fixedItems"
  | "occurrences"
  | "termsHistory"
  | "fixedMatchSuggested"
  | "annualAverage"
  | "noLabel"
  | `transactionOrigin.${keyof typeof transactionOriginNames}`
  | `categoryKind.${keyof typeof categoryKindNames}`
  | `bankSyncTrigger.${keyof typeof bankSyncTriggerNames}`
  | `bankSkipReason.${keyof typeof bankSkipReasonNames}`
  | `ruleOrigin.${keyof typeof ruleOriginNames}`
  | `historySource.${keyof typeof historySourceNames}`
  | "classificationStateColumn"
  | "categorySuggestion"
  | "reportingClassField"
  | "attentionFilter"
  | "reportingScopeField"
  | "personOverridden"
  | "tag"
  | "listSum"
  | "sourceTrace"
  | "parts"
  | "approvedFromProposal"
  | "splitRemaining"
  | "scopeFollowsAccount"
  | "scopeKept"
  | "matchedFixedItem"
  | "modelPending"
  | "builtinRefunds"
  | "consentValidUntil"
  | "nextAutoSync"
  | "bankAmount"
  | "syncFrom"
  | "syncInserted"
  | "syncAlreadyPresent"
  | "syncAlreadyDecided"
  | "syncUnreadable"
  | "syncSkipped"
  | "classificationRules"
  | "rulePattern"
  | "ruleNarrowing"
  | "rulePriority"
  | "ruleUses"
  | "ruleProposals"
  | "rulePreviewMatches"
  | "rulePreviewToCheck"
  | "chatProposals"
  | "history"
  | "historyOperation"
  | "batch";

/**
 * The explanation of each term: plain Polish, at most two sentences and 300
 * characters, ending with a full stop, with made-up examples only
 * (`src/i18n/glossary.test.ts` checks the rules and that each key is used).
 */
export const termGlossary = {
  "classificationState.unclassified":
    "Transakcja nie ma jeszcze żadnej części z kategorią. Nie liczy się w sumach raportów ani w wykonaniu budżetu, dopóki nie zostanie zatwierdzona.",
  "classificationState.needs_review":
    "Transakcja ma części, ale nie wszystkie są zatwierdzone albo nie sumują się dokładnie do jej kwoty. Nie liczy się w sumach, dopóki nie zostanie zatwierdzona.",
  "classificationState.approved":
    "Wszystkie części transakcji są zatwierdzone i sumują się dokładnie do jej kwoty. Tylko takie transakcje liczą się w sumach raportów i w wykonaniu budżetu.",
  "chatProposalStatus.pending":
    "Propozycja czatu czeka na Twoją decyzję: zatwierdzenie zapisze jej kategorię we wszystkich transakcjach naraz, a odrzucenie niczego nie zmienia.",
  "chatProposalStatus.applied":
    "Propozycja została zatwierdzona: jej transakcje dostały proponowaną kategorię i klasę, a każda zmiana jest w historii zmian.",
  "chatProposalStatus.rejected": "Propozycja została odrzucona i niczego nie zmieniła w transakcjach.",
  "chatProposalStatus.superseded":
    "Propozycja była nieaktualna, więc po odświeżeniu zastąpiła ją nowsza, z tymi samymi transakcjami na aktualnych danych.",
  "chatProposalStatus.stale":
    "Od utworzenia propozycji zmieniły się jej transakcje albo kategoria, więc nie można jej zatwierdzić. Gdy zmieniły się transakcje, odśwież ją; gdy kategoria, usuń ją albo odrzuć.",
  "openingBalanceStatus.migrated":
    "Przeniesione ze starej wersji przy migracji; wartość nie była wpisana w tej aplikacji.",
  "openingBalanceStatus.manual":
    "Saldo wpisane ręcznie w tej aplikacji na 1. dzień miesiąca. Salda kolejnych miesięcy liczą się od niego.",
  "openingBalanceStatus.computed":
    "Saldo nie jest zapisane: aplikacja liczy je przy każdym odczycie z najbliższego wcześniejszego salda i transakcji konta między nimi.",
  "openingBalanceStatus.missing":
    "Konto nie ma salda na 1. dzień miesiąca ani wcześniejszego, od którego dałoby się je policzyć. Wpisz saldo, żeby sumy sald i pula były znane.",
  "occurrenceStatus.expected":
    "Wystąpienie stałej pozycji czeka na płatność: nie ma dopasowanej transakcji, a od jego terminu nie minęło więcej niż 14 dni.",
  "occurrenceStatus.overdue":
    "Od terminu wystąpienia minęło ponad 14 dni, a nie ma dopasowanej transakcji i nie zostało pominięte. Dopasuj płatność albo pomiń wystąpienie.",
  "occurrenceStatus.matched":
    "Do wystąpienia dopasowano transakcję, która je zapłaciła. Wystąpienie planuje to, co planowało w chwili potwierdzenia dopasowania.",
  "occurrenceStatus.skipped":
    "Wystąpienie pominięto w tym miesiącu: zostaje na liście, ale niczego nie planuje. Można je przywrócić.",
  "bankSyncOutcome.running": "Pobieranie operacji z banku jeszcze trwa. Gdy się skończy, jego wynik pojawi się w tym miejscu.",
  "bankSyncOutcome.succeeded":
    "Pobieranie skończyło się bez błędu: nowe operacje trafiły na przypisane konta albo do „Do decyzji”.",
  "bankSyncOutcome.rate_limited":
    "Bank odmówił pobrania, bo w krótkim czasie dostał za dużo zapytań. Spróbuj później albo poczekaj na następne automatyczne pobranie.",
  "bankSyncOutcome.reconnect_required":
    "Bank nie pozwolił pobrać operacji, na przykład dlatego, że zgoda wygasła. Połącz bank ponownie; przypisania kont zostaną.",
  "bankSyncOutcome.failed":
    "Pobieranie przerwał błąd. Spróbuj ponownie przyciskiem „Pobierz teraz” albo poczekaj na następne automatyczne pobranie.",
  "bankConnectionStatus.active":
    "Połączenie działa: zgoda banku jest ważna, a operacje pobierają się przyciskiem i automatycznie.",
  "bankConnectionStatus.reconnect_required":
    "Bank nie pozwala już pobierać operacji tym połączeniem. Połącz bank ponownie; przypisania kont zostaną.",
  "bankConnectionStatus.revocation_failed":
    "Usunięcie połączenia nie powiodło się, bo pośrednik nie potwierdził zakończenia zgody. Połączenie nic nie pobiera; spróbuj usunąć je jeszcze raz.",
  "bankConnectionStatus.deleted":
    "Połączenie zostało usunięte i nic już nie pobiera. Pobrane wcześniej transakcje zostały w danych.",
  "bankHeldReason.changed":
    "Bank przysłał inne dane operacji, która jest już zapisana. Zdecyduj, czy przyjąć zmianę banku, czy zostawić zapisaną.",
  "bankHeldReason.uncertain":
    "Aplikacja nie rozpoznała tej operacji, a jest ona nie późniejsza niż ostatnia przeniesiona ze starej wersji, więc mogła już zostać zapisana pod innym identyfikatorem. Zdecyduj, czy to nowa operacja, czy duplikat.",
  "bankHeldReason.manual_match":
    "Operacja ma tę samą kwotę co transakcja dodana ręcznie na tym koncie, z datą księgowania najwyżej 3 dni od niej. Zdecyduj, czy to ta sama transakcja, czy nowa.",
  "bankHeldReason.unreadable":
    "Bank przysłał kwotę, której aplikacja nie umie odczytać, więc operacji nie dodano. Dodaj ją ręcznie na tym koncie, a potem zamknij ją tutaj.",
  "reportingScope.personal":
    "Transakcje tego konta liczą się w ujęciu „Prywatne” i w „Łącznie”. Pojedynczej transakcji można ustawić inny zakres w jej ustawieniach.",
  "reportingScope.business":
    "Transakcje tego konta liczą się w ujęciu „Firmowe” i w „Łącznie”. Pojedynczej transakcji można ustawić inny zakres w jej ustawieniach.",
  "reportingClass.standard": "Zwykły wpływ albo wydatek, bez osobnej sumy w raportach.",
  "reportingClass.business_tax":
    "Wydatek na podatek firmowy: liczy się w wydatkach, a raporty pokazują go też osobno jako podatki firmowe.",
  "reportingClass.business_expense":
    "Wydatek oznaczony jako koszt firmowy. W sumach raportów liczy się jak zwykły wydatek.",
  "reportingClass.savings_investment":
    "Pieniądze odłożone albo zainwestowane: liczą się w wydatkach, a raporty pokazują je też osobno, żeby dało się je odjąć od wydatków.",
  "bankAccountUsage.private":
    "Bank opisuje to konto jako prywatne. Zakres raportów ustawia jednak konto aplikacji, do którego je przypiszesz.",
  "bankAccountUsage.business":
    "Bank opisuje to konto jako firmowe. Zakres raportów ustawia jednak konto aplikacji, do którego je przypiszesz.",
  "bankAccountUsage.unknown":
    "Bank nie podał, czy to konto jest prywatne, czy firmowe. Zakres raportów ustawia konto aplikacji, do którego je przypiszesz.",
  "categoryType.standard": "Zwykła kategoria: może mieć podkategorie, a jej części nie mają etykiet.",
  "categoryType.labeled":
    "Zamiast podkategorii każda część w tej kategorii może mieć etykietę, na przykład „Auto 1” albo „Auto 2” w kategorii „Paliwo”.",
  possibleDuplicate:
    "Inna transakcja może zapisywać ten sam ruch pieniędzy, na przykład tę samą płatność z pliku banku i z arkusza. Obie nadal liczą się w sumach.",
  scopeOverridden:
    "Zakres tej transakcji ustawiono ręcznie w jej ustawieniach, zamiast brać go z konta. Raporty liczą ją w ujęciu tego zakresu.",
  hasComment: "Do transakcji dopisano komentarz. Jego treść jest w szczegółach transakcji.",
  ruleToFix:
    "Kategoria reguły zmieniła się i cel reguły już do niej nie pasuje, na przykład kategoria dostała podkategorie. Usuń regułę i dodaj nową z właściwym celem.",
  builtinCategory:
    "Kategoria, którą ma każda baza aplikacji, na przykład zwroty. Nie można jej usunąć, przenieść, scalić z inną ani zmienić jej rodzaju.",
  fixedTermsToFix:
    "Warunki tej stałej pozycji planują kategorię, która ma teraz podkategorie albo rodzaj niezgodny z kierunkiem pozycji. Wybierz inną kategorię od bieżącego miesiąca.",
  outsidePlan:
    "Wykonanie w kategorii, która w tym miesiącu nie ma planu: ani pozycji wpisanej ręcznie, ani wystąpienia stałej pozycji.",
  overrun:
    "Wydatki tej kategorii w miesiącu są większe niż jej plan. Na przykład plan 500 zł i wykonanie 620 zł to przekroczenie o 120 zł.",
  budgetOverPool:
    "Plan wydatków jest większy niż salda kont na 1. dzień razem z planem wpływów, więc „Do rozdzielenia” jest poniżej zera. Zmniejsz plan wydatków albo sprawdź salda.",
  proposalItemChanged:
    "Ta transakcja zmieniła się od utworzenia propozycji, na przykład dostała inną kategorię. Dlatego propozycja jest nieaktualna.",
  bankAccountMissing:
    "Bank nie udostępnił tego konta przy ostatnim połączeniu, więc operacje z niego się nie pobierają. Przypisanie zostaje na wypadek, gdyby konto wróciło.",
  consentExpired:
    "Zgoda banku na pobieranie operacji minęła, więc połączenie nic nie pobiera. Połącz bank ponownie; przypisania kont zostaną.",
  categorySuggestionPending:
    "Aplikacja podpowiada tę kategorię z reguły, z historii zatwierdzonych transakcji albo z modelu lokalnego. Podpowiedź nie zmienia sum, dopóki jej nie zatwierdzisz.",
  categorySuggestionConflict:
    "Pasuje kilka reguł o tym samym priorytecie, a każda wskazuje inną kategorię. Wybierz kategorię ręcznie albo popraw reguły.",
  suggestionRuleDeleted:
    "Reguła, z której wyszła ta podpowiedź, została usunięta po jej utworzeniu. Podpowiedź można nadal zatwierdzić albo odrzucić.",
  candidateSameAccount:
    "Transakcja jest na koncie, które ma ta stała pozycja. Takie transakcje są na liście najwyżej.",
  candidateSameCategory:
    "Transakcja ma już część w kategorii tej stałej pozycji, z jej etykietą. Na liście jest zaraz po transakcjach z konta pozycji.",
  budgetPool:
    "Rachunek miesiąca w jednej walucie: salda wszystkich kont na 1. dzień, prywatnych i firmowych razem, plus plan wpływów, minus plan wydatków. Pokazuje, czy plan mieści się w pieniądzach, które są.",
  budgetToAllocate:
    "Kwota, która zostaje z puli po planie: saldo na 1. dzień plus plan wpływów minus plan wydatków. Wynik poniżej zera znaczy, że plan wydaje więcej, niż jest.",
  heldRecords:
    "Operacje z banku, których aplikacja nie dodała sama, bo mogą już być zapisane albo mają nieczytelną kwotę. Czekają na Twoją decyzję na stronie połączenia z bankiem.",
  "metric.income":
    "Suma zatwierdzonych części w kategoriach przychodu, razem ze zwrotami. Wpływ zapisany w kategorii wydatku nie jest przychodem, tylko zmniejsza wydatki.",
  "metric.incomeRefunds":
    "Część przychodów z wbudowanej kategorii zwrotów i jej podkategorii, na przykład zwrot za oddany towar. Wpływ zapisany w kategorii wydatku się tu nie liczy, bo zmniejsza wydatki.",
  "metric.expense":
    "Suma zatwierdzonych części w kategoriach wydatku, razem z podatkami firmowymi i oszczędnościami. Wpływ zapisany w kategorii wydatku, na przykład stary zwrot, zmniejsza tę sumę.",
  "metric.net":
    "Przychody minus wydatki z zatwierdzonych transakcji. Wynik poniżej zera znaczy, że wydano więcej, niż wpłynęło.",
  "metric.businessTax":
    "Wydatki z klasą „Podatek firmowy”. Są już w wydatkach, a tu widać je osobno.",
  "metric.savingsInvestment":
    "Wydatki z klasą „Oszczędności i inwestycje”, czyli pieniądze odłożone albo zainwestowane. Są już w wydatkach, a tu widać je osobno.",
  "metric.expenseWithoutBusinessTax":
    "Wydatki minus podatki firmowe. Na przykład wydatki 5000 zł i podatki firmowe 800 zł dają 4200 zł.",
  "metric.expenseWithoutBusinessTaxAndSavings":
    "Wydatki minus podatki firmowe i minus oszczędności i inwestycje. Na przykład 5000 zł − 800 zł − 1000 zł daje 3200 zł.",
  "metric.incomeAfterBusinessTax":
    "Przychody minus podatki firmowe. Na przykład przychody 9000 zł i podatki firmowe 800 zł dają 8200 zł.",
  "suggestionMethod.median":
    "Środkowa kwota wykonania z wybranych miesięcy ułożonych od najmniejszej, a przy parzystej liczbie miesięcy średnia dwóch środkowych. Jeden nietypowy miesiąc zmienia ją mniej niż średnią.",
  "suggestionMethod.average":
    "Suma wykonania z wybranych miesięcy podzielona przez ich liczbę; miesiąc bez transakcji liczy się jako 0. Na przykład 300, 0 i 600 zł dają 300 zł.",
  attentionSection:
    "Sprawy, które czekają na Ciebie, na przykład transakcje do przeglądu, brak salda otwarcia albo stałe pozycje po terminie. Przycisk przy każdej sprawie prowadzi tam, gdzie ją załatwisz.",
  classificationCompleteness:
    "Jaka część transakcji wybranego okresu, waluty i ujęcia jest zatwierdzona. Sumy liczą tylko zatwierdzone, więc przy niepełnej kompletności są niepełne.",
  reportingView:
    "Które transakcje liczy raport: „Prywatne” te z zakresem prywatnym, „Firmowe” te z firmowym, a „Łącznie” wszystkie. Zakres transakcji to zakres jej konta, chyba że ustawiono go ręcznie.",
  monthPlan:
    "Plan budżetu miesiąca w tej walucie obok jego wykonania, osobno dla wpływów i wydatków, po kategoriach głównych. Plan jest wspólny dla całego gospodarstwa, a wykonanie liczy wybrane ujęcie.",
  budgetExecution:
    "Suma zatwierdzonych transakcji miesiąca w kategorii, w walucie planu. Na stronie budżetu liczy prywatne i firmowe razem, a na pulpicie tylko wybrane ujęcie.",
  openingBalances:
    "Stan każdego konta tej waluty i ujęcia na 1. dzień miesiąca, przed jego transakcjami. Saldo jest zapisane albo wyliczone z wcześniejszego salda i transakcji konta.",
  openingTotal:
    "Suma sald kont tej waluty na 1. dzień miesiąca. Na pulpicie liczy znane salda kont wybranego ujęcia, a w puli budżetu wszystkie konta i jest nieznana, gdy któremuś brakuje salda.",
  openingDifference:
    "Zapisane saldo minus saldo wyliczone z wcześniejszego salda i transakcji, na przykład 1000 zł minus 950 zł daje 50 zł. Może wynikać z brakującej albo zdublowanej transakcji.",
  differenceKept:
    "Zapisane saldo zostaje mimo różnicy, bo tak zdecydowano albo tak przeniesiono je ze starej wersji. Gdy wyliczone saldo się zmieni, różnica znów czeka na decyzję.",
  differencePending:
    "Zapisane saldo różni się od wyliczonego i nikt jeszcze nie wybrał, które jest dobre. Zdecyduj w puli budżetu; do tego czasu pula liczy z zapisanego salda.",
  refundCandidates:
    "Transakcje z dodatnią częścią w kategorii wydatku, na przykład zwrot zapisany w „Zakupach”. Zmniejszają wydatki zamiast liczyć się jako przychód; zwrot przepnij do kategorii zwrotów.",
  topOverruns:
    "Najwyżej trzy kategorie główne wydatków, których wykonanie najbardziej przekracza plan miesiąca. Przy każdej widać, o ile wydano więcej.",
  plannedFixed:
    "Część planu z wystąpień stałych pozycji w tym miesiącu, na przykład czynszu. Zmienia się ją na stronie „Stałe pozycje”, a pominięte wystąpienie nic nie planuje.",
  plannedManual:
    "Część planu z pozycji budżetu wpisanej w edytorze planu, kwotą albo z podpowiedzi z historii. Plan wiersza to suma „Stałe” i „Ręcznie”.",
  budgetLeft:
    "Plan minus wykonanie. Przy wydatkach kwota poniżej zera to przekroczenie, na przykład plan 500 zł i wykonanie 620 zł dają −120 zł.",
  budgetItemToFix:
    "Pozycja planu, której kategorii nie można już planować (to przelew albo ma podkategorie) albo której brakuje etykiety. Nie wchodzi do planu ani do sum, dopóki jej nie poprawisz w edytorze.",
  directInCategory:
    "Części zapisane na samej kategorii głównej, która ma też podkategorie. Na przykład wydatek na „Dom”, a nie na „Dom / Czynsz”.",
  budgetSuggestions:
    "Kwoty do planu z wykonania tej samej kategorii i etykiety w ostatnich 3, 6 albo 12 pełnych miesiącach, jako mediana albo średnia. Od wyniku odejmuje się stałe pozycje tego miesiąca, nigdy poniżej zera.",
  totalWithFixed:
    "Plan sekcji wpisany ręcznie razem z wystąpieniami stałych pozycji w tym miesiącu. Tyle sekcja zaplanuje po zapisie.",
  noHistory:
    "W wybranych miesiącach ta kategoria i etykieta nie miały wykonania, więc podpowiedź to 0. „Zastosuj do wszystkich” pomija takie pozycje, a „Zastosuj” przy pozycji wpisze 0.",
  emptyLabel:
    "Pozycja jest w kategorii z etykietami, ale nie ma jeszcze etykiety, więc nie wiadomo, której historii użyć. Wpisz etykietę, a podpowiedź się pojawi.",
  fixedItems:
    "Wpływ albo wydatek, który wraca co tydzień, co miesiąc albo co rok albo zdarza się raz, na przykład czynsz. Jego wystąpienia aplikacja sama wpisuje do planu budżetu.",
  occurrences:
    "Terminy stałych pozycji w wybranym miesiącu, każdy ze swoją kwotą i stanem. Wystąpienie można pominąć, dać mu inną kwotę albo dopasować do transakcji, która je zapłaciła.",
  termsHistory:
    "Kwota, kategoria, konto i klasa pozycji, każde warunki od pierwszego dnia miesiąca do następnej zmiany. Zmiana od miesiąca dodaje tu wiersz, a wcześniejsze miesiące zostają, jak były.",
  fixedMatchSuggested:
    "Transakcja, która najlepiej pasuje do wystąpienia: w walucie i kierunku pozycji, do 14 dni od terminu, najpierw z konta i kategorii pozycji. Nic się nie zmieni, dopóki jej nie potwierdzisz.",
  annualAverage:
    "Suma roku podzielona przez 12, a w bieżącym roku przez numer bieżącego miesiąca. Na przykład 6000 zł do końca marca daje średnią 2000 zł.",
  noLabel:
    "Części, które nie miały etykiety, gdy ich kategoria dostała etykiety. Tę etykietę można zmienić albo połączyć z inną na stronie etykiet kategorii.",
  classificationStateColumn:
    "Stan klasyfikacji transakcji: niesklasyfikowana, do przeglądu albo zatwierdzona. W sumach raportów i budżetu liczą się tylko zatwierdzone.",
  categorySuggestion:
    "Kategoria, którą aplikacja proponuje transakcji bez części: z reguły, z historii zatwierdzonych transakcji albo z modelu lokalnego. Filtr pokazuje transakcje z podpowiedzią albo ze sprzecznymi regułami.",
  reportingClassField:
    "Mówi raportom, czy część jest zwykła, czy to podatek firmowy, koszt firmowy albo oszczędności i inwestycje. Podatki firmowe oraz oszczędności i inwestycje raporty pokazują też osobno.",
  attentionFilter:
    "Transakcje, które warto przejrzeć, nawet zatwierdzone, na przykład wpływ zapisany w kategorii wydatku. Taki wpływ zmniejsza wydatki, zamiast liczyć się jako przychód.",
  reportingScopeField:
    "Czy transakcje liczą się w ujęciu „Prywatne”, czy „Firmowe”; oba liczą się w „Łącznie”. Transakcja bierze zakres swojego konta, chyba że ustawiono jej inny ręcznie.",
  personOverridden:
    "Osobę transakcji ustawiono ręcznie w jej ustawieniach, zamiast brać ją z konta. Filtr osoby na liście transakcji liczy transakcję przy tej osobie.",
  tag: "Własne oznaczenie całej transakcji, jak „wyjazd A”; jedna transakcja może mieć wiele tagów. Tag nie należy do kategorii jak etykieta i nie zmienia sum w raportach.",
  listSum:
    "Suma pełnych kwot wszystkich transakcji z listy, ze wszystkich jej stron, także niezatwierdzonych i przelewów między własnymi kontami. Dlatego może się różnić od sum w raportach.",
  "transactionOrigin.legacy_migration":
    "Transakcja przeniesiona ze starej wersji aplikacji, razem z częściami i notatką jako komentarzem. To nazwa jej źródła w starej wersji, a szczegóły są w „Szczegółach technicznych”.",
  "transactionOrigin.manual":
    "Transakcja dodana ręcznie w tej aplikacji. Tylko taką można poprawić, czyli zmienić jej datę, kierunek, kwotę i opis, albo usunąć.",
  "transactionOrigin.bank":
    "Transakcja pobrana z banku przez połączenie w tej aplikacji, przyciskiem „Pobierz teraz” albo automatycznie. Jej dane z banku są w „Szczegółach technicznych”.",
  sourceTrace:
    "Gdzie transakcja jest w swoim źródle: plik, arkusz i komórka starej wersji albo bank i pośrednik, z którego ją pobrano. Pomaga odnaleźć ją tam, skąd przyszła.",
  parts:
    "Kwota transakcji rozdzielona na kategorie, każda część z etykietą i klasą. Transakcja liczy się w sumach, gdy wszystkie części są zatwierdzone i sumują się dokładnie do jej kwoty.",
  approvedFromProposal:
    "Ostatnią decyzję o kategorii tej transakcji zapisało zatwierdzenie propozycji czatu. Link obok prowadzi do tej propozycji.",
  splitRemaining:
    "Kwota transakcji minus suma części. Podział da się zapisać dopiero wtedy, gdy części sumują się dokładnie do kwoty, czyli gdy zostaje 0.",
  scopeFollowsAccount:
    "Przenoszone transakcje bez zakresu ustawionego ręcznie, które na nowym koncie dostaną jego zakres, inny niż miały. Zatwierdzone z nich przejdą do sum innego ujęcia.",
  scopeKept:
    "Przenoszone transakcje z zakresem ustawionym ręcznie. Zachowają go na nowym koncie, więc ich ujęcie w raportach się nie zmieni.",
  matchedFixedItem:
    "Wystąpienie stałej pozycji, które ta transakcja zapłaciła, wybrane przez potwierdzenie dopasowania. Wystąpienie planuje to, co planowało w chwili potwierdzenia.",
  modelPending:
    "Aplikacja pyta teraz model lokalny o kategorię tej transakcji. Jeśli model ją wskaże, pojawi się tu jako podpowiedź do zatwierdzenia.",
  "categoryKind.income":
    "Kategoria przychodu: jej części liczą się w przychodach raportów. W budżecie planuje się ją wśród wpływów.",
  "categoryKind.expense":
    "Kategoria wydatku: jej części liczą się w wydatkach, a wpływ zapisany w niej zmniejsza wydatki. W budżecie planuje się ją wśród wydatków.",
  "categoryKind.transfer":
    "Przelew między własnymi kontami, na przykład na konto oszczędnościowe. Nie liczy się ani w przychodach, ani w wydatkach i nie można go planować w budżecie.",
  builtinRefunds:
    "Wbudowana kategoria przychodu na zwroty pieniędzy, na przykład za oddany towar, z etykietami zamiast podkategorii. Raporty pokazują jej sumę osobno jako „w tym zwroty”.",
  consentValidUntil:
    "Do tego dnia bank pozwala aplikacji pobierać operacje. Przed tym dniem połącz bank ponownie, a przypisania kont zostaną.",
  nextAutoSync:
    "Kiedy aplikacja sama pobierze operacje tego połączenia; robi to codziennie o 8:00, 15:30 i 23:00. Godziny, w której aplikacja nie działała, nie nadrabia.",
  bankAmount:
    "Kwota dokładnie taka, jaką przysłał bank, bo aplikacja nie umie odczytać jej jako liczby. Na przykład „12.345” w walucie, która ma dwa miejsca po przecinku.",
  syncFrom:
    "Pierwszy dzień, od którego aplikacja bierze operacje tego konta banku; wcześniejsze pomija. Puste pole znaczy wszystko, co bank udostępnia.",
  "bankSyncTrigger.manual": "Pobieranie uruchomione przyciskiem „Pobierz teraz”.",
  "bankSyncTrigger.scheduled":
    "Pobieranie uruchomione samo przez aplikację o jednej ze stałych godzin: 8:00, 15:30 albo 23:00.",
  syncInserted:
    "Operacje z banku, których konto jeszcze nie miało. Aplikacja dodała je jako nowe transakcje na przypisanym koncie.",
  syncAlreadyPresent:
    "Operacje, które konto już ma z tymi samymi danymi, pobrane wcześniej albo przeniesione ze starej wersji. Aplikacja nie dodaje ich drugi raz.",
  syncAlreadyDecided:
    "Operacje, o których już zdecydowano w „Do decyzji”, przysłane przez bank znowu w tej samej postaci. Aplikacja nie pyta o nie drugi raz.",
  syncUnreadable:
    "Operacje, których kwoty aplikacja nie umie odczytać, więc ich nie dodała. Czekają w „Do decyzji”, żeby dodać je ręcznie.",
  syncSkipped:
    "Operacje, których aplikacja nie bierze, na przykład jeszcze niezaksięgowane, w innej walucie niż konto albo sprzed „Pobieraj od”.",
  "bankSkipReason.pending":
    "Bank jeszcze nie zaksięgował tej operacji. Aplikacja weźmie ją przy pobraniu po zaksięgowaniu.",
  "bankSkipReason.no_reference":
    "Bank nie podał identyfikatora operacji, więc przy następnym pobraniu nie dałoby się jej rozpoznać. Aplikacja jej nie dodaje, żeby nie zapisać jej dwa razy.",
  "bankSkipReason.no_date": "Bank nie podał żadnej daty operacji: ani księgowania, ani waluty, ani transakcji.",
  "bankSkipReason.currency":
    "Operacja jest w innej walucie niż konto aplikacji, do którego przypisano konto banku.",
  "bankSkipReason.zero_amount": "Operacja ma kwotę 0, więc nic nie zmienia w saldach ani w sumach.",
  "bankSkipReason.before_start":
    "Operacja jest zaksięgowana przed dniem z pola „Pobieraj od” tego konta.",
  classificationRules:
    "Wzorce opisu albo nazwy kontrahenta, z których aplikacja podpowiada kategorię, etykietę i klasę transakcjom bez części. Podpowiedź nic nie zmienia w sumach, dopóki jej nie zatwierdzisz.",
  rulePattern:
    "Co musi mieć transakcja, żeby reguła ją dopasowała: fragment opisu, cały opis, wyrażenie regularne albo całą nazwę kontrahenta. Wielkość liter nie ma znaczenia.",
  ruleNarrowing:
    "Kierunek i konto, do których reguła się ogranicza, na przykład tylko wydatki z konta „bank 1”. „brak” znaczy, że reguła sprawdza każdą transakcję.",
  rulePriority:
    "Liczba od 0 do 10 000: gdy pasuje kilka reguł, podpowiada ta z najniższą liczbą. Kilka pasujących reguł z tą samą liczbą i różnymi celami daje sprzeczne reguły.",
  ruleUses:
    "Ile razy reguła dała transakcji nową podpowiedź kategorii, razem z licznikiem przeniesionym ze starej wersji. Liczy się podpowiedź, nawet niezatwierdzona.",
  "ruleOrigin.manual": "Regułę dodano ręcznie na stronie reguł.",
  "ruleOrigin.transaction":
    "Regułę zapisano z zatwierdzonej transakcji przyciskiem „Zapamiętaj jako regułę”.",
  "ruleOrigin.history_proposal":
    "Regułę dodano z propozycji z historii, czyli z opisu zatwierdzonego co najmniej dwa razy z tym samym celem.",
  "ruleOrigin.legacy": "Regułę przeniesiono ze starej wersji aplikacji razem z jej licznikiem użyć.",
  ruleProposals:
    "Opisy zatwierdzone co najmniej dwa razy z tym samym celem i nigdy z innym, których nie obejmuje jeszcze żadna reguła. Przyjęta propozycja staje się regułą „opis jest równy”.",
  rulePreviewMatches:
    "Ile transakcji, w każdym stanie, pasuje do wzorca i zawężeń reguły. Podgląd niczego nie zapisuje.",
  rulePreviewToCheck:
    "Dopasowane transakcje, które mają części, ale nie są zatwierdzone. Reguła im nie podpowie, bo podpowiedzi dostają tylko transakcje bez części.",
  chatProposals:
    "Zmiany kategorii, które zaproponował czat, każda dla grupy transakcji. Nic się nie zmienia, dopóki propozycji nie zatwierdzisz, a zatwierdzenie zapisuje wszystkie jej transakcje albo żadnej.",
  history:
    "Każda decyzja o danych, od najnowszej: Twoja, pobierania z banku, czatu albo migracji. Wpisów nie da się zmienić ani usunąć.",
  "historySource.manual":
    "Decyzję podjąłeś Ty w aplikacji, na przykład zatwierdzając kategorię albo decydując o operacji z banku.",
  "historySource.migration":
    "Wpis zapisało jednorazowe polecenie porządkujące dane, na przykład przeniesienie danych ze starej wersji.",
  "historySource.bank": "Wpis zapisało pobieranie operacji z banku, uruchomione przyciskiem albo automatycznie.",
  "historySource.chat":
    "Wpis zapisało zatwierdzenie propozycji czatu, po jednym wpisie na każdą zmienioną transakcję.",
  historyOperation:
    "Rodzaj decyzji zapisanej we wpisie, na przykład „Zatwierdzono podpowiedź”. Można wybrać jeden rodzaj albo cały obszar, na przykład „Klasyfikacja”.",
  batch:
    "Wpisy jednej decyzji o wielu transakcjach naraz, na przykład o zatwierdzeniu kilku podpowiedzi albo przeniesieniu transakcji na inne konto. Każda transakcja ma w partii swój wpis.",
} satisfies Record<TermKey, string>;

/** The explanation of a term, as its panel and its accessible description give it. */
export function termExplanation(term: TermKey): string {
  return termGlossary[term];
}

/**
 * The read-only part of the row of an account's opening balance, on the
 * month overview and in the pool of the budget.
 */
export const openingBalanceRowTexts = {
  /** In place of the amount of an account without a balance. */
  missingAmount: "brak",
  computed: "Wyliczone:",
  /** Followed by ":" and the amount, as its own term. */
  difference: "różnica",
  /** Followed by ".", as its own term. */
  differenceKept: "Różnica zostawiona",
  /** Before `differenceWaiting`: "Różnica czeka na decyzję." */
  differenceWaitingSubject: "Różnica",
  /** Followed by ".", as its own term. */
  differenceWaiting: "czeka na decyzję",
  possibleDuplicates: (count: number) =>
    `Transakcje z możliwym duplikatem w okresie wyliczenia: ${count}`,
  showDuplicates: "Pokaż duplikaty z okresu wyliczenia",
} as const;

/** The section "Salda otwarcia" of the month overview, read only. */
export const openingBalancesSectionTexts = {
  title: "Salda otwarcia",
  description:
    "Saldo każdego konta tej waluty i ujęcia na 1. dzień miesiąca: zapisane albo wyliczone z wcześniejszego salda i transakcji konta.",
  noAccounts: "Brak kont w tej walucie i ujęciu — nie ma sald do pokazania.",
  total: "Suma sald na 1. dzień",
  accounts: "Konta",
  editInBudget: "Edytuj salda w budżecie",
} as const;

/**
 * The items of the opening balances in "Wymaga uwagi" of the month overview,
 * which lead to the pool of the budget.
 */
export const balanceAttentionTexts = {
  missing: "Brak salda otwarcia",
  enterInBudget: "Wpisz w budżecie",
  stored: "zapisane",
  computed: "wyliczone",
  decideInBudget: (accountName: string) => `Rozstrzygnij w budżecie: ${accountName}`,
} as const;

/** The forms of an opening balance: entering, correcting, deleting, and the decision about a difference. */
export const openingBalanceFormTexts = {
  /** The name of a button or form with the account it is for: "Popraw: bank 1". */
  forAccount: (name: string, accountName: string) => `${name}: ${accountName}`,
  formName: (accountName: string) => `Saldo otwarcia: ${accountName}`,
  amountLabel: (currency: string) => `Saldo na 1. dzień miesiąca (${currency})`,
  amountNote: "Salda wyliczone kolejnych miesięcy liczą się od tego salda.",
  save: "Zapisz",
  saving: "Zapisywanie…",
  cancel: "Anuluj",
  enter: "Wpisz saldo",
  correct: "Popraw",
  askDelete: "Usuń saldo",
  deleteQuestion: "Usunąć wpisane saldo?",
  afterDeleteNone: "Konto będzie bez salda.",
  afterDeleteComputed: (computedFrom: string) => `Saldo będzie wyliczane ${computedFrom}.`,
  delete: "Usuń",
  deleting: "Usuwanie…",
  accept: "Przyjmij wyliczone",
  keep: "Zostaw wpisane",
} as const;

/** The messages of the opening balance actions, for their forms. */
export const balanceActionMessages = {
  saved: {
    set: "Zapisano saldo otwarcia.",
    accept: "Przyjęto wyliczone saldo.",
    keep: "Zostawiono wpisane saldo.",
    delete: "Usunięto wpisane saldo otwarcia.",
  },
  unchanged: "Bez zmian: saldo jest już takie.",
  amountInvalid: "Wpisz kwotę salda, np. 1 234,56 albo -250,00.",
  amountTooPrecise: "Kwota ma za dużo miejsc po przecinku.",
  amountOutOfRange: "Kwota salda jest za duża.",
  stale: "Wyliczone saldo zmieniło się — odśwież stronę.",
  currencyChanged: "Waluta konta zmieniła się — odśwież stronę i wpisz saldo jeszcze raz.",
  accountNotFound: "Nie ma już tego konta.",
  noStored: "To konto nie ma już zapisanego salda w tym miesiącu — odśwież stronę.",
  noComputed: "To konto nie ma wyliczonego salda w tym miesiącu — odśwież stronę.",
  migrated: "Saldo przeniesione ze starej wersji można poprawić, ale nie usunąć.",
  formInvalid: "Nie udało się odczytać formularza — odśwież stronę.",
} as const;

/** What happened to the comment of a transaction, as the history says it. */
export const commentChangeNames: Record<CommentChange, string> = {
  added: "Dodano komentarz",
  changed: "Zmieniono treść komentarza",
  removed: "Usunięto komentarz",
};

/**
 * A person or reporting scope that a transaction takes from its account,
 * rather than one set on the transaction: "Jak konto (Prywatne)".
 */
export const asAccountName = "Jak konto";

/** A transaction whose reporting scope was set by hand, as its badge on the list says. */
export const scopeOverriddenName = "Zakres zmieniony";

/** A transaction with a comment, as the mark on the list names it. */
export const hasCommentName = "Ma komentarz";

/** What the history shows as the operation of an entry this version cannot read. */
export const unreadableHistoryEntryName = "Nie można odczytać wpisu";

/** Where a decision in the history came from. */
export const historySourceNames: Record<EnumValue<typeof historySource>, string> = {
  manual: "Ręcznie",
  migration: "Migracja",
  bank: "Bank",
  chat: "Czat",
};

/**
 * The state of a proposal of the chat as the proposals page shows it: its
 * status, or `stale` for a pending one that no longer matches its transactions
 * or its category (derived on every read). A deleted proposal is never shown.
 */
export const chatProposalStatusNames: Record<
  Exclude<EnumValue<typeof chatProposalStatus>, "deleted"> | "stale",
  string
> = {
  pending: "Czeka",
  applied: "Zatwierdzona",
  rejected: "Odrzucona",
  superseded: "Zastąpiona",
  stale: "Nieaktualna",
};

/** The form of the accounts of a connection whose bank gave no account. */
export const BANK_NO_ACCOUNTS =
  "Bank nie udostępnił w tym połączeniu żadnego konta, więc nie ma czego przypisać.";

/** The names of the intermediaries of banks, by the code a connection stores. */
const bankProviderNames: Partial<Record<string, string>> = {
  enable_banking: "Enable Banking",
};

/** The name of the intermediary `provider`, or its code when it has no name here. */
export function bankProviderName(provider: string): string {
  return bankProviderNames[provider] ?? provider;
}

/** The state of a connection to a bank. */
export const bankConnectionStatusNames: Record<EnumValue<typeof bankConnectionStatus>, string> = {
  active: "Aktywne",
  reconnect_required: "Wymaga ponownego połączenia",
  revocation_failed: "Odwołanie zgody nie powiodło się",
  deleted: "Usunięte",
};

/** An active connection whose consent ended, as its badge says it. */
export const consentExpiredName = "Zgoda wygasła";

/** What started a download from a bank. */
export const bankSyncTriggerNames: Record<EnumValue<typeof bankSyncTrigger>, string> = {
  manual: "Przycisk",
  scheduled: "Automat",
};

/** How a download from a bank ended. */
export const bankSyncOutcomeNames: Record<EnumValue<typeof bankSyncOutcome>, string> = {
  running: "W toku",
  succeeded: "Udane",
  rate_limited: "Bank chwilowo odmawia pobrań",
  reconnect_required: "Wymaga ponownego połączenia",
  failed: "Nieudane",
};

/** Why a transaction of a bank waits for a decision. */
export const bankHeldReasonNames: Record<EnumValue<typeof bankHeldReason>, string> = {
  changed: "Zmieniona przez bank",
  uncertain: "Niepewna",
  manual_match: "Podobna do ręcznej",
  unreadable: "Nieczytelna kwota",
};

/** The buttons of a decision about a transaction of a bank that waits for one. */
export const bankHeldDecisionNames: Record<BankHeldDecision, string> = {
  add: "Dodaj jako nową",
  skip: "To duplikat — pomiń",
  replace: "Zastąp ręczną",
  apply: "Przyjmij zmianę banku",
  keep: "Zostaw zapisaną",
};

/** The texts of "Do decyzji" on the page of a connection. */
export const bankHeldRecordsTexts = {
  title: "Do decyzji",
  description: "Operacje z banku, które czekają na Twoją decyzję, zanim trafią do danych.",
  bank: "Bank",
  saved: "Zapisana",
  manual: "Dodana ręcznie",
  bookingDate: "Data księgowania",
  amount: "Kwota",
  descriptionField: "Opis",
  counterparty: "Kontrahent",
  account: "Konto",
  details: "Szczegóły transakcji",
  explanations: {
    changed: "Bank podał inne dane operacji, która jest już zapisana.",
    uncertain:
      "Nie rozpoznano tej operacji, a jest nie późniejsza niż ostatnia przeniesiona ze starej wersji — mogła już zostać zapisana pod innym identyfikatorem.",
    manual_match:
      "Ta sama kwota co transakcja dodana ręcznie na tym koncie, z datą księgowania najwyżej 3 dni od niej.",
    unreadable:
      "Bank przysłał kwotę, której aplikacja nie umie odczytać, więc tej operacji nie dodano. Dodaj ją ręcznie na tym koncie z danymi poniżej, a potem zamknij ją tutaj.",
  },
  manualGone: "Ręcznej transakcji, do której była podobna, już nie ma.",
  /** The amount of an unreadable one, exactly as the bank sent it. */
  amountAsSent: "Kwota od banku",
  /** The one button of an unreadable one, which closes it. */
  unreadableDone: "Dodałem ręcznie / pomiń",
} as const;

/** The decision about an unreadable transaction of a bank, as its entry of the history says it. */
export const bankHeldUnreadableDonePhrase = "zamknięto (dodana ręcznie albo pominięta)";

/** A decision about a transaction of a bank, as its entry of the history says it. */
export const bankHeldDecisionPhrases: Record<BankHeldDecision, string> = {
  add: "dodano jako nową",
  skip: "pominięto jako duplikat",
  replace: "zastąpiono ręczną",
  apply: "przyjęto zmianę",
  keep: "zostawiono zapisaną",
};

/** What is chosen for an account of a bank. */
export const bankAccountMappingNames: Record<EnumValue<typeof bankAccountMapping>, string> = {
  unassigned: "Nie przypisano",
  assigned: "Pobieraj na konto",
  ignored: "Nie pobieraj",
};

/** Whom an account of a bank is for, as the bank says. */
export const bankAccountUsageNames: Record<EnumValue<typeof bankAccountUsage>, string> = {
  private: "Prywatne",
  business: "Firmowe",
  unknown: "Nieznane",
};

/** The field of the first day an account of a bank is downloaded from. */
export const syncFromFieldName = "Pobieraj od";

/** Why a download skipped a transaction of a bank, in its summary. */
export const bankSkipReasonNames: Record<SkipReason, string> = {
  pending: "Oczekujące",
  no_reference: "Bez identyfikatora",
  no_date: "Bez daty",
  currency: "Inna waluta",
  zero_amount: "Kwota 0",
  before_start: "Sprzed „Pobieraj od”",
};

/**
 * The types of balance a bank gives, as the line "W banku" of an account of
 * the bank names them; every other type is "inne" (`bankBalanceTypeName`).
 */
export const bankBalanceTypeNames: Readonly<Record<string, string>> = {
  CLBD: "księgowe",
  CLAV: "dostępne",
};

/** The name of the type of a balance: `bankBalanceTypeNames`, else "inne". */
export function bankBalanceTypeName(balanceType: string): string {
  return Object.hasOwn(bankBalanceTypeNames, balanceType)
    ? bankBalanceTypeNames[balanceType]
    : "inne";
}

/** The balance of an account of a bank next to it: "W banku: 1 234,56 zł z dnia 31.03.2025 (księgowe)". */
export const bankBalanceTexts = {
  label: "W banku:",
  dated: "z dnia",
} as const;

/** The name of an account of a bank in a message; the bank may give none. */
export function bankAccountTitle(name: string | null): string {
  return name ?? "Konto bez nazwy";
}

/** A balance of an account of the bank that a download started by the user did not keep. */
export function bankBalanceWarningText(warning: BankBalanceWarningItem): string {
  const account = `„${bankAccountTitle(warning.accountName)}”`;
  return warning.reason === "other_currency"
    ? `Konto banku ${account}: pominięto saldo w ${warning.currencies.join(", ")}, bo konto jest w ${warning.accountCurrency}.`
    : `Konto banku ${account}: nie udało się odczytać salda. Operacje pobrano.`;
}

/** The areas of the app whose decisions the history shows, as groups of the "Operacja" field. */
export const historyAreaNames: Record<HistoryArea, string> = {
  classification: "Klasyfikacja",
  catalog: "Konta i kategorie",
  transactions: "Transakcje",
  rules: "Reguły",
  bank: "Połączenie z bankiem",
  balances: "Salda",
  planning: "Planowanie",
  chat: "Czat",
  migration: "Migracja",
};

/** The first choice of an area in the "Operacja" field: every kind of that area. */
export const wholeHistoryAreaName = "Wszystkie w tym obszarze";

/** What a record an entry is about is, before its name: "Konto: bank 1". */
export const historySubjectKindNames: Record<EnumValue<typeof historySubjectKind>, string> = {
  account: "Konto",
  category: "Kategoria",
  person: "Osoba",
  fixed_plan_item: "Stała pozycja",
  classification_rule: "Reguła",
  tag: "Tag",
};

/** What the history shows for a record an entry is about that was deleted since. */
export const historyMissingSubjectNames: Record<EnumValue<typeof historySubjectKind>, string> = {
  account: "Usunięte konto",
  category: "Usunięta kategoria",
  person: "Usunięta osoba",
  fixed_plan_item: "Usunięta stała pozycja",
  classification_rule: "Usunięta reguła",
  tag: "Usunięty tag",
};

/** The colours of the tags, in the order of the palette. */
export const tagColorNames: Record<TagColor, string> = {
  tag_1: "Żółty",
  tag_2: "Niebieski",
  tag_3: "Różowy",
  tag_4: "Zielony",
  tag_5: "Fioletowy",
  tag_6: "Rudy",
  tag_7: "Błękitny",
  tag_8: "Miętowy",
  tag_9: "Wrzosowy",
  tag_10: "Oliwkowy",
  tag_11: "Lawendowy",
  tag_12: "Pomarańczowy",
  tag_13: "Szmaragdowy",
  tag_14: "Liliowy",
  tag_15: "Pudrowy",
  tag_16: "Szary",
};

/**
 * The tags of a transaction: the card and the editor, the field with its
 * suggestions, and the answer of each change.
 */
export const tagTexts = {
  cardTitle: "Tagi",
  cardDescription: "Każda zmiana tagów zapisuje się od razu.",
  /** The side panel of a row of the list. */
  panelTitle: "Tagi transakcji",
  /** The button of a row that opens it, named by the description and the date. */
  rowButtonName: (rowName: string) => `Tagi: ${rowName}`,
  /** The name of the list of the tags a transaction has. */
  listName: "Tagi transakcji",
  empty: "Transakcja nie ma tagów.",
  addLabel: "Dodaj tag",
  addPlaceholder: "Fragment nazwy albo nowy tag",
  remove: (name: string) => `Zdejmij tag „${name}”`,
  create: (name: string) => `Utwórz tag „${name}”`,
  /** In the chip of a chosen tag that is made only with the save. */
  newTag: "nowy",
  /** The field of the filters of the list, which makes no tag. */
  filterPlaceholder: "Fragment nazwy",
  /** The name of the list of the tags chosen in the filter. */
  filterListName: "Wybrane tagi",
  /** The button of a chip in the filter, which changes no transaction. */
  removeFromFilter: (name: string) => `Usuń z filtra tag „${name}”`,
  suggestionsName: "Podpowiedzi tagów",
  /** Said politely to a screen reader when the suggestions change. */
  suggestionCount: (count: number) => `Podpowiedzi: ${count}`,
  noMatch: "Brak pasujących tagów do wyboru.",
  alreadyChosen: "Ten tag jest już wybrany.",
  added: (name: string) => `Dodano tag „${name}”.`,
  addUnchanged: (name: string) => `Bez zmian: transakcja ma już tag „${name}”.`,
  removed: (name: string) => `Zdjęto tag „${name}”.`,
  removeUnchanged: (name: string) => `Bez zmian: transakcja nie ma tagu „${name}”.`,
  missing: "Wybierz tag z listy albo wpisz nazwę nowego.",
  nameRequired: "Podaj nazwę tagu.",
  nameTooLong: (limit: number) => `Nazwa tagu może mieć najwyżej ${limit} znaków.`,
  notFound: "Nie ma już tego tagu. Odśwież stronę.",
} as const;

/** The change of the tags of many chosen transactions: its link on the bar of the list and its page. */
export const bulkTagsTexts = {
  link: "Tagi…",
  title: "Tagi wybranych transakcji",
  description: "Wybierz tagi do dodania albo zdjęcia i potwierdź.",
  back: "← Transakcje",
  chosen: (count: number) => `Wybrano ${transactionCountName(count)}`,
  effect:
    "Tagi nie zmieniają sum w raportach ani stanu transakcji. Historia zmian zapisze każdą zmienioną transakcję, a kilka razem jako jedną partię.",
  changeLegend: "Co zrobić z tagami",
  change: { add: "Dodaj", remove: "Zdejmij" },
  field: { add: "Tagi do dodania", remove: "Tagi do zdjęcia" },
  placeholder: { add: "Fragment nazwy albo nowy tag", remove: "Fragment nazwy" },
  note: {
    add: "Nowy tag powstanie i dostanie kolor dopiero po potwierdzeniu.",
    remove: "Do wyboru są tylko tagi, które ma któraś z wybranych transakcji.",
  },
  nothingToRemove: "Żadna z wybranych transakcji nie ma tagu, więc nie ma czego zdjąć.",
  /** The name of the list of the chosen tags. */
  listName: "Wybrane tagi",
  /** Next to a chosen tag: how many of the chosen transactions have it. */
  haveTag: (count: number, total: number) => `Z tym tagiem: ${count} z ${total}`,
  /** The button of a chip, which changes no transaction. */
  removeFromChoice: (name: string) => `Usuń z wyboru tag „${name}”`,
  submit: { add: "Dodaj tagi", remove: "Zdejmij tagi" },
  pending: { add: "Dodawanie…", remove: "Zdejmowanie…" },
  cancel: "Anuluj",
  nothingTitle: "Nie ma transakcji do zmiany tagów",
  nothingDescription:
    "Zaznacz transakcje na liście albo wybierz wszystkie z filtra i wróć tu przyciskiem „Tagi…”.",
  nothingBack: "Wróć do listy",
  loading: "Ładowanie tagów wybranych transakcji",
  /** What a change did; "do" and "z" take the genitive, "transakcji" for every number. */
  notice: {
    add: (changed: number, unchanged: number) =>
      changed === 0
        ? "Nic się nie zmieniło: wybrane transakcje mają już te tagi."
        : `Dodano tagi do ${changed} transakcji.${
            unchanged === 0 ? "" : ` Pominięto ${transactionCountName(unchanged)} już z tymi tagami.`
          }`,
    remove: (changed: number, unchanged: number) =>
      changed === 0
        ? "Nic się nie zmieniło: wybrane transakcje nie mają już tych tagów."
        : `Zdjęto tagi z ${changed} transakcji.${
            unchanged === 0 ? "" : ` Pominięto ${transactionCountName(unchanged)} bez tych tagów.`
          }`,
  },
  /** Why a change wrote nothing. */
  changeMissing: "Wybierz, czy dodać tagi, czy je zdjąć.",
  noTags: "Wybierz co najmniej jeden tag.",
  tooManyTags: (limit: number) => `Naraz można wybrać najwyżej ${limit} tagów.`,
  tagGone:
    "Któregoś z wybranych tagów już nie ma, więc zniknął z wyboru. Sprawdź pozostałe i potwierdź jeszcze raz.",
  countChanged:
    "Liczba transakcji zmieniła się od otwarcia tej strony. Sprawdź nową liczbę i potwierdź jeszcze raz.",
  nothingSelected: "Nie ma transakcji do zmiany tagów.",
} as const;

/** The page "Tagi" and the page of one tag, with its name, its colour and its deletion. */
export const tagPageTexts = {
  description: "Tagi, którymi oznaczasz transakcje, i liczba transakcji każdego z nich.",
  /** The columns of the list. */
  nameColumn: "Tag",
  countColumn: "Transakcje",
  actionsColumn: "Działania",
  listName: "Tagi",
  loadingList: "Ładowanie tagów",
  /** The number of transactions of a tag: "Bez transakcji", "1 transakcja", "2 transakcje". */
  count: (count: number) =>
    count === 0 ? "Bez transakcji" : pluralForm(count, "transakcja", "transakcje", "transakcji"),
  /** The link from that number to the list, for a screen reader. */
  countLinkName: (count: number, name: string) =>
    `${pluralForm(count, "transakcja", "transakcje", "transakcji")} z tagiem „${name}”`,
  edit: "Edytuj",
  editName: (name: string) => `Edytuj: ${name}`,
  emptyTitle: "Nie ma jeszcze żadnych tagów",
  emptyDescription:
    "Tag powstaje na transakcji: dodasz go na jej stronie albo przyciskiem „Tagi” na liście transakcji.",
  emptyAction: "Przejdź do transakcji",
  /** The page of one tag. */
  editTitle: "Tag",
  back: "← Tagi",
  loadingTag: "Ładowanie tagu",
  notFoundTitle: "Nie znaleziono tagu",
  notFoundDescription: "Nie ma takiego tagu. Link może być niepełny albo tag został usunięty.",
  notFoundBack: "Wróć do listy tagów",
  nameTitle: "Nazwa tagu",
  nameLabel: "Nazwa",
  saveName: "Zapisz nazwę",
  cancel: "Anuluj",
  saving: "Zapisywanie…",
  colorTitle: "Kolor tagu",
  colorsFree: "Wybrać można kolor, którego nie ma inny tag.",
  noColorFree: "Każdy kolor ma już jakiś tag, więc można wybrać dowolny.",
  /** Under a colour other tags have: the first of them, and how many more. */
  colorTaken: (names: readonly string[]) =>
    names.length > 1
      ? `Ma go tag „${names[0]}” i ${pluralForm(names.length - 1, "inny", "inne", "innych")}`
      : `Ma go tag „${names[0]}”`,
  saveColor: "Zapisz kolor",
  deleteTitle: "Usuń tag",
  deleteDescription: "Transakcje zostaną, stracą tylko ten tag. Tego nie można cofnąć.",
  ask: "Usuń",
  /** "Z" takes the genitive, "transakcji" for every number. */
  question: (count: number) =>
    count === 0
      ? "Żadna transakcja nie ma tego tagu. Usunąć go?"
      : `Tag zniknie z ${count} transakcji. Usunąć go?`,
  confirm: "Tak, usuń tag",
  takeBack: "Nie usuwaj",
  deleting: "Usuwanie…",
  nameTaken: "Jest już tag o tej nazwie. Wielkość liter i polskie znaki nie mają znaczenia.",
  colorMissing: "Wybierz kolor z listy.",
  colorRefused: "Ten kolor ma już inny tag. Wybierz wolny.",
  countChanged:
    "Liczba transakcji z tym tagiem zmieniła się od otwarcia tej strony. Sprawdź nową liczbę i potwierdź jeszcze raz.",
} as const;

/** The title of the history page. */
export const historyPageTitle = "Historia zmian";

/** The field of the history filters for the area or kind of an entry. */
export const historyOperationFieldName = "Operacja";

/** The card of the batch the history is narrowed to, followed by ":" and its number of entries. */
export const historyBatchFieldName = "Partia";

/** The link from an entry to every entry of its batch, followed by their number. */
export const historyBatchLinkName = "Cała partia";

/** The source field of the history filters and its empty choice. */
export const historySourceFieldName = "Źródło";
export const allHistorySourcesName = "Wszystkie źródła";

export const reportingViewNames: Record<ReportingView, string> = {
  all: "Łącznie",
  personal: "Prywatne",
  business: "Firmowe",
};

/** The field of the reporting view in the selection forms of the reports. */
export const reportingViewFieldName = "Ujęcie";

/** The texts of the month overview of the home page that are not names of values. */
export const monthOverviewTexts = {
  completenessTitle: "Kompletność klasyfikacji",
  attentionTitle: "Wymaga uwagi",
  /** The share of refunds under the income, followed by ":" and the amount. */
  incomeRefunds: "w tym zwroty",
} as const;

/** In the order the overview lists them. */
export const monthMetricNames: Record<MonthMetric, string> = {
  income: "Przychody",
  expense: "Wydatki",
  businessTax: "Podatki firmowe",
  savingsInvestment: "Oszczędności i inwestycje",
  expenseWithoutBusinessTax: "Wydatki bez podatków firmowych",
  expenseWithoutBusinessTaxAndSavings: "Wydatki bez podatków firmowych i oszczędności",
  net: "Wynik",
};

/**
 * The amount columns of the annual report, in the order it shows them: the
 * result right after income and expense, so it stays in view at a laptop
 * width, and the completeness column after it (`annual-report.tsx`).
 */
export const annualMetricNames: Record<keyof AnnualAmounts, string> = {
  income: "Przychody",
  incomeRefunds: "W tym zwroty",
  expense: "Wydatki",
  net: "Wynik",
  businessTax: "Podatki firmowe",
  savingsInvestment: "Oszczędności i inwestycje",
  expenseWithoutBusinessTax: "Wydatki bez podatków firmowych",
  expenseWithoutBusinessTaxAndSavings: "Wydatki bez podatków firmowych i oszczędności",
  incomeAfterBusinessTax: "Przychody po podatkach firmowych",
};

/** The texts of the table of the months of the annual report that are not names of values. */
export const annualReportTexts = {
  completeness: "Kompletność",
  average: "Średnia",
} as const;

/** The category matrices of the annual report: the title, and what an empty one says. */
export const categoryMatrixTexts: Record<MatrixSide, { title: string; empty: string }> = {
  expense: {
    title: "Wydatki według kategorii",
    empty: "Brak zatwierdzonych wydatków w tym roku.",
  },
  income: {
    title: "Wpływy według kategorii",
    empty: "Brak zatwierdzonych wpływów w tym roku.",
  },
};

/** The row of a category matrix with the parts booked on a root that has subcategories. */
export const categoryMatrixDirectRowName = "Bezpośrednio w kategorii";

/** The sections of the budget of a month, by the kind of their categories. */
export const budgetSectionNames: Record<BudgetSide, string> = {
  income: "Wpływy",
  expense: "Wydatki",
};

/** How the amount of an item of a budget was worked out. */
export const budgetPlanningMethodNames: Record<EnumValue<typeof budgetPlanningMethod>, string> = {
  manual: "Ręcznie",
  historical_average: "Średnia",
  historical_median: "Mediana",
};

/**
 * The method of an item planned from history, with its months: "mediana z 12
 * mies."; null for an amount entered by hand.
 */
export function budgetPlanningMethodText(
  method: EnumValue<typeof budgetPlanningMethod>,
  lookbackMonths: number | null,
): string | null {
  if (method === "manual") {
    return null;
  }
  const name = budgetPlanningMethodNames[method].toLocaleLowerCase("pl");
  return lookbackMonths === null ? name : `${name} z ${lookbackMonths} mies.`;
}

/** Whether a fixed item of the plan is money in or money out. */
export const fixedPlanDirectionNames: Record<EnumValue<typeof fixedPlanDirection>, string> = {
  income: "wpływ",
  expense: "wydatek",
};

/** How often a fixed item comes back: "jednorazowo", "co miesiąc", "co 3 miesiące". */
export function fixedPlanFrequencyText(
  frequency: EnumValue<typeof fixedPlanFrequency>,
  interval: number,
): string {
  switch (frequency) {
    case "once":
      return "jednorazowo";
    case "weekly":
      return interval === 1
        ? "co tydzień"
        : `co ${pluralForm(interval, "tydzień", "tygodnie", "tygodni")}`;
    case "monthly":
      return interval === 1
        ? "co miesiąc"
        : `co ${pluralForm(interval, "miesiąc", "miesiące", "miesięcy")}`;
    case "yearly":
      return interval === 1 ? "co rok" : `co ${pluralForm(interval, "rok", "lata", "lat")}`;
  }
}

/** How often a fixed item comes back, as a choice of its form. */
export const fixedPlanFrequencyNames: Record<EnumValue<typeof fixedPlanFrequency>, string> = {
  once: "Jednorazowo",
  weekly: "Co tydzień",
  monthly: "Co miesiąc",
  yearly: "Co rok",
};

/** The state of an occurrence of a fixed item on a day. */
export const occurrenceStatusNames: Record<OccurrenceStatus, string> = {
  expected: "spodziewane",
  overdue: "po terminie",
  matched: "zapłacone",
  skipped: "pominięte",
};

/** Why the terms of a fixed item are to be fixed, next to it. */
export const fixedTermProblemTexts: Record<FixedTermProblem, string> = {
  "category-not-plannable":
    "Kategorii tej pozycji nie można już planować: jest przelewem albo ma podkategorie. Wybierz inną kategorię od bieżącego miesiąca.",
  "category-kind-mismatch":
    "Rodzaj kategorii nie pasuje do kierunku pozycji, więc jej wystąpienia liczą się w planie po drugiej stronie. Wybierz kategorię zgodną z kierunkiem od bieżącego miesiąca.",
};

/** The texts of the pages of fixed items that are not names of values. */
export const fixedItemTexts = {
  pageTitle: "Stałe pozycje",
  pageDescription:
    "Wpływy i wydatki, które wracają co tydzień, co miesiąc albo co rok, albo zdarzą się raz. Ich wystąpienia wchodzą do planu budżetu.",
  itemTitle: "Stała pozycja",
  backToList: "← Stałe pozycje",
  add: "Dodaj stałą pozycję",
  addTitle: "Nowa stała pozycja",
  addDescription:
    "Termin każdego wystąpienia wynika z daty „od”: co miesiąc ten sam dzień (w krótszym miesiącu ostatni), co rok ten sam dzień i miesiąc.",
  adding: "Dodawanie…",
  cancel: "Anuluj",
  direction: "Kierunek",
  name: "Nazwa",
  amount: "Kwota",
  amountNote: "Bez znaku; o tym, czy to wydatek, czy wpływ, decyduje kierunek.",
  currency: "Waluta",
  category: "Kategoria",
  chooseCategory: "Wybierz kategorię",
  label: "Etykieta",
  account: "Konto (opcjonalnie)",
  noAccount: "Bez konta",
  reportingClass: "Klasa",
  frequency: "Częstotliwość",
  interval: "Co ile",
  intervalNote: "Na przykład 3 przy „co miesiąc” to co 3 miesiące.",
  startDate: "Od (pierwszy termin)",
  endDate: "Do (opcjonalnie)",
  endDateNote: "Ostatni dzień, w którym może wypaść termin.",
  note: "Notatka (opcjonalnie)",
  overdueTitle: "Po terminie",
  overdueDescription:
    "Wystąpienia ze wszystkich miesięcy, które nie są pominięte, a od ich terminu minęło ponad 14 dni.",
  monthTitle: "Wystąpienia miesiąca",
  noOccurrences: "W tym miesiącu nie ma wystąpień stałych pozycji w tej walucie.",
  skip: "Pomiń",
  skipMonth: "Pomiń w tym miesiącu",
  otherAmount: "Inna kwota w tym miesiącu",
  amountInMonth: "Kwota w tym miesiącu",
  saveAmount: "Zapisz kwotę",
  restore: "Przywróć",
  insteadOf: "zamiast",
  dueDate: "Termin",
  listTitle: "Pozycje",
  active: "Aktywne",
  ended: "Zakończone",
  noActive: "Nie ma aktywnych stałych pozycji.",
  noActiveNote: "Dodaj pierwszą, na przykład czynsz co miesiąc albo ubezpieczenie co rok.",
  noEnded: "Nie ma zakończonych stałych pozycji.",
  noEndedNote: "Pozycja jest tu, gdy nie ma już żadnego terminu od dziś.",
  nextDue: "Najbliższy termin",
  lastDue: "Do",
  toFix: "Do poprawy",
  history: "Historia zmian",
  schedule: "Harmonogram",
  from: "Od",
  to: "Do",
  noEnd: "bez końca",
  none: "—",
  changeTitle: "Zmień od miesiąca",
  changeDescription:
    "Zmiana działa od wybranego miesiąca. Wcześniejsze miesiące zostają, jak były zaplanowane, a zmiany zaplanowane na później zostają zastąpione tą.",
  fromMonth: "Od miesiąca",
  fromMonthNote: "Najwcześniej bieżący miesiąc.",
  scheduleLocked:
    "Harmonogramu (częstotliwości i dat) nie można już zmienić, bo pozycja miała wystąpienie przed bieżącym miesiącem albo ma zapisane decyzje o wystąpieniach. Żeby go zmienić, zakończ pozycję i dodaj nową.",
  save: "Zapisz zmianę",
  saving: "Zapisywanie…",
  termsTitle: "Historia warunków",
  termsDescription: "Każde warunki obowiązują od pierwszego dnia miesiąca do następnej zmiany.",
  endTitle: "Zakończ",
  endDescription:
    "Ostatni dzień, w którym może wypaść termin: najwcześniej ostatni dzień poprzedniego miesiąca. Decyzje o wystąpieniach po tej dacie zostaną usunięte.",
  endField: "Data końca",
  end: "Zakończ pozycję",
  onceNoEnd: "Pozycja jednorazowa ma jeden termin i nie ma daty końca.",
  deleteTitle: "Usuń pozycję",
  deleteDescription:
    "Usunąć można pozycję bez wystąpienia przed bieżącym miesiącem. Wpisy o niej zostaną w historii zmian.",
  deleteNotAllowed:
    "Tej pozycji nie można usunąć, bo miała wystąpienia przed bieżącym miesiącem albo ma zapłacone wystąpienie. Można ją zakończyć.",
  delete: "Usuń pozycję",
  confirmDelete: "Tak, usuń pozycję",
  keep: "Nie usuwaj",
  deleting: "Usuwanie…",
} as const;

/** The texts of matching an occurrence of a fixed item to the transaction that paid it. */
export const fixedMatchTexts = {
  /** Followed by ":" and the suggested transaction. */
  suggestion: "Pasuje",
  confirm: "Potwierdź",
  other: "Inna…",
  dismiss: "Odrzuć",
  choose: "Dopasuj",
  more: "więcej",
  less: "mniej",
  sameAmount: "ta sama kwota",
  paid: "zapłacone",
  paidNote: "Zapłacone — kwota jest już w wykonaniu, jeśli transakcja jest zatwierdzona.",
  undo: "Cofnij dopasowanie",
  undoing: "Cofanie…",
  noDescription: "Bez opisu",
  noCategory: "Bez kategorii",
  sameAccount: "konto pozycji",
  sameCategory: "kategoria pozycji",
  candidatesTitle: "Transakcje do dopasowania",
  candidatesDescription:
    "W walucie i kierunku pozycji, do 14 dni od terminu, jeszcze niedopasowane. Najpierw te z konta pozycji, potem z jej kategorią, potem najbliższe kwotą i datą.",
  candidatesLabel: "Transakcje do dopasowania",
  noCandidates: "Nie ma transakcji, które pasują do tego wystąpienia.",
  itemOccurrencesTitle: "Ostatnie wystąpienia",
  itemOccurrencesDescription:
    "Do końca bieżącego miesiąca, najnowsze na górze. Dopasuj transakcję, która zapłaciła wystąpienie.",
  noItemOccurrences: "Pozycja nie ma jeszcze wystąpień.",
  cardTitle: "Stała pozycja",
  cardDescription: "Ta transakcja zapłaciła wystąpienie stałej pozycji.",
  dueDate: "Termin",
  planned: "W planie",
  difference: "Różnica",
  classificationHint: "podpowiedź ze stałej pozycji",
} as const;

/** How far a booking date is from a due date: "w terminie", "3 dni po terminie", "1 dzień przed terminem". */
export function dayDifferenceText(days: number): string {
  if (days === 0) {
    return "w terminie";
  }
  const count = pluralForm(Math.abs(days), "dzień", "dni", "dni");
  return days > 0 ? `${count} po terminie` : `${count} przed terminem`;
}

/** The question before a fixed item is deleted. */
export function deleteFixedItemQuestion(name: string): string {
  return `Usunąć stałą pozycję „${name}”? Tego nie można cofnąć.`;
}

/** The answers to the writes of a fixed item, above its form. */
export const fixedItemMessages = {
  changed: "Zmiana zapisana.",
  unchanged: "Bez zmian: pozycja jest już taka.",
  ended: "Data końca zapisana.",
  endUnchanged: "Bez zmian: pozycja ma już tę datę końca.",
  invalid: "Popraw zaznaczone pola.",
  stale: "Pozycja zmieniła się w międzyczasie. Odśwież stronę, żeby zobaczyć aktualną.",
  notFound: "Nie ma już takiej stałej pozycji.",
  scheduleLocked:
    "Harmonogramu tej pozycji nie można już zmienić. Odśwież stronę, żeby zobaczyć aktualną.",
  hasHistory:
    "Tej pozycji nie można usunąć, bo miała wystąpienia przed bieżącym miesiącem albo ma zapłacone wystąpienie.",
  formInvalid: "Nie udało się odczytać formularza. Odśwież stronę i spróbuj ponownie.",
} as const;

/**
 * Why a field of a fixed item was refused, next to it; a label that is too
 * long and an amount with too many decimal places have shared messages.
 */
export const fixedItemFieldMessages: Record<
  Exclude<FixedItemReason | AmountInputProblem, "label-too-long" | "amount-too-precise">,
  string
> = {
  "name-required": "Podaj nazwę.",
  "name-too-long": `Nazwa może mieć najwyżej ${FIXED_ITEM_NAME_MAX_LENGTH} znaków.`,
  "currency-invalid": "Wybierz walutę z listy.",
  "interval-invalid": "Wpisz liczbę od 1 do 120 (przy pozycji jednorazowej 1).",
  "date-invalid": "Wpisz poprawną datę.",
  "end-before-start": "Data końca nie może być przed datą początku.",
  "end-not-allowed": "Pozycja jednorazowa nie ma daty końca.",
  "end-too-early": "Data końca może być najwcześniej ostatnim dniem poprzedniego miesiąca.",
  "ended-in-past":
    "Ta pozycja zakończyła się przed poprzednim miesiącem i nie wraca do planu. Dodaj nową pozycję od bieżącego miesiąca.",
  "matched-after-end":
    "Po tej dacie jest zapłacone wystąpienie. Cofnij jego dopasowanie albo wybierz późniejszą datę.",
  "start-before-current-month":
    "Nowy harmonogram może zacząć się najwcześniej w bieżącym miesiącu.",
  "note-too-long": `Notatka może mieć najwyżej ${FIXED_ITEM_NOTE_MAX_LENGTH} znaków.`,
  "from-month-past": "Zmiana może działać najwcześniej od bieżącego miesiąca.",
  "amount-missing": "Wpisz kwotę, np. 250,00.",
  "amount-invalid": "Wpisz kwotę większą od zera, bez znaku, np. 250,00.",
  "category-not-plannable": "Wybierz z listy kategorię wpływu albo wydatku.",
  "category-kind-mismatch": "Wybierz kategorię zgodną z kierunkiem: wpływu albo wydatku.",
  "label-required": "Podaj etykietę.",
  "account-not-found": "Wybierz konto z listy.",
  "account-currency-mismatch": "Wybierz konto w walucie pozycji.",
};

/** The answers to a decision about one occurrence, next to it. */
export const occurrenceMessages = {
  saved: "Zapisano.",
  unchanged: "Bez zmian.",
  notFound: "Nie ma już takiej stałej pozycji. Odśwież stronę.",
  notDueDate: "To nie jest termin tej pozycji. Odśwież stronę.",
  formInvalid: "Nie udało się odczytać formularza. Odśwież stronę i spróbuj ponownie.",
  matched:
    "To wystąpienie jest już zapłacone. Najpierw cofnij jego dopasowanie. Odśwież stronę, jeśli tego nie widać.",
  skipped: "To wystąpienie jest pominięte. Najpierw przywróć je w planie.",
  transactionTaken: "Ta transakcja jest już dopasowana do innego wystąpienia. Odśwież stronę.",
  notCandidate:
    "Ta transakcja nie pasuje już do tego wystąpienia (zmieniła się, zniknęła albo została odrzucona). Odśwież stronę.",
  notMatched: "To wystąpienie nie jest już dopasowane do tej transakcji. Odśwież stronę.",
  matchConfirmed: "Dopasowano. Wystąpienie jest zapłacone.",
  matchUndone: "Cofnięto dopasowanie.",
  candidateDismissed: "Odrzucono. Ta transakcja nie będzie już podpowiadana do tego wystąpienia.",
} as const;

/** Why an item of the budget is in the group "Do poprawy", next to it. */
export const budgetItemProblemTexts: Record<BudgetItemProblem, string> = {
  "category-not-plannable":
    "Tej kategorii nie można planować: jest przelewem albo ma podkategorie. Pozycję trzeba przenieść do innej kategorii albo usunąć.",
  "label-required":
    "Kategoria ma etykiety, a pozycja nie ma etykiety. Pozycja potrzebuje etykiety.",
};

/** The texts of the budget page that are not names of values. */
export const budgetTexts = {
  plan: "Plan",
  executed: "Wykonanie",
  left: "Zostało",
  category: "Kategoria",
  total: "Razem",
  outsidePlan: "poza planem",
  overrun: "Przekroczenie",
  unknownCategory: "Nieznana kategoria",
  executionNote:
    "Wykonanie liczy zatwierdzone transakcje miesiąca w tej walucie, prywatne i firmowe razem.",
  noLines: "Brak pozycji i wykonania.",
  toFixTitle: "Do poprawy",
  toFixDescription:
    "Te pozycje nie wchodzą do planu ani do sum sekcji, dopóki nie zostaną poprawione.",
  noPlanOutsideNote: "Wykonanie tego miesiąca jest poniżej jako „poza planem”.",
  noPlanNoExecution: "W tym miesiącu nie ma też zatwierdzonych transakcji w tej walucie.",
  plannedFixed: "Stałe",
  plannedManual: "Ręcznie",
  fixedOccurrences: "Stałe pozycje",
  fixedNote:
    "Plan to pozycje wpisane ręcznie i wystąpienia stałych pozycji; stałe zmienia się na stronie „Stałe pozycje”.",
} as const;

/** The link to the occurrences of the month still expected: "Spodziewane jeszcze w tym miesiącu: 2". */
export function expectedFixedText(count: number): string {
  return `Spodziewane jeszcze w tym miesiącu: ${count}`;
}

/** The texts of the section "Plan miesiąca" of the month overview and of its attention items. */
export const monthPlanTexts = {
  title: "Plan miesiąca",
  description: "Plan budżetu i jego wykonanie w kategoriach głównych.",
  sharedPlanNote:
    "Plan budżetu jest wspólny dla całego gospodarstwa; wykonanie dotyczy wybranego ujęcia.",
  openBudget: "Otwórz budżet",
  noPlan: "Ten miesiąc nie ma planu budżetu w tej walucie.",
  noRows: "Brak planu i wykonania.",
  ofPlan: "z planu",
  progressName: (name: string) => `${name}: wykonanie planu`,
  overrunBy: "o",
  noBudget: "Brak budżetu na ten miesiąc",
  planBudget: "Zaplanuj budżet",
  topOverruns: "Największe przekroczenia planu",
  showBudget: "Pokaż budżet",
  showOverdue: "Pokaż po terminie",
  showExpected: "Pokaż spodziewane",
} as const;

/** The overdue occurrences of fixed items: "1 stała pozycja po terminie", "2 stałe pozycje…", "5 stałych pozycji…". */
export function overdueFixedText(count: number): string {
  const forms: Partial<Record<Intl.LDMLPluralRule, string>> = {
    one: "stała pozycja",
    few: "stałe pozycje",
  };
  return `${count} ${forms[polishPlural.select(count)] ?? "stałych pozycji"} po terminie`;
}

/**
 * The overdue occurrences the page of fixed items leaves out, after the
 * newest `shown`: "Tu jest 20 najnowszych; 3 starsze wystąpienia znajdziesz…".
 */
export function olderOverdueText(shown: number, older: number): string {
  const forms: Partial<Record<Intl.LDMLPluralRule, string>> = {
    one: "starsze wystąpienie",
    few: "starsze wystąpienia",
  };
  return (
    `Tu jest ${shown} najnowszych; ${older} ` +
    `${forms[polishPlural.select(older)] ?? "starszych wystąpień"} ` +
    "znajdziesz, wybierając ich miesiąc poniżej."
  );
}

/** The occurrences of fixed items of the month still expected, on the month overview: "Spodziewane jeszcze: 2". */
export function expectedFixedShortText(count: number): string {
  return `Spodziewane jeszcze: ${count}`;
}

/** The answers to a save of the plan of a month, above the editor. */
export const budgetPlanMessages = {
  saved: "Plan zapisany.",
  unchanged: "Bez zmian: plan jest już taki.",
  stale: "Plan zmienił się w międzyczasie. Odśwież stronę, żeby zobaczyć aktualny.",
  invalid: "Popraw zaznaczone pola i zapisz plan jeszcze raz.",
  formInvalid: "Nie udało się odczytać planu. Odśwież stronę i spróbuj ponownie.",
} as const;

/**
 * Why a field of an item of the plan was refused, next to it; an amount with
 * too many decimal places is said with the decimal places of the currency.
 */
export const budgetPlanFieldMessages: Record<
  Exclude<PlanItemReason, "label-too-long"> | "amount-missing",
  string
> = {
  "category-not-plannable": "Wybierz z listy kategorię wpływu albo wydatku.",
  "label-required": "Podaj etykietę.",
  "duplicate-item": "Ta kategoria z tą etykietą jest już w planie. Zmień tamtą pozycję.",
  "amount-missing": "Wpisz kwotę planu, np. 250,00.",
  "amount-invalid": "Wpisz kwotę planu bez znaku, np. 250,00.",
  "lookback-invalid": "Ta pozycja ma niepoprawną liczbę miesięcy historii. Wpisz kwotę ręcznie.",
  "note-too-long": `Notatka może mieć najwyżej ${BUDGET_NOTE_MAX_LENGTH} znaków.`,
};

/** The texts of the editor of the plan of a month. */
export const budgetEditorTexts = {
  edit: "Edytuj plan",
  start: "Zaplanuj",
  save: "Zapisz plan",
  saving: "Zapisywanie…",
  cancel: "Anuluj",
  add: "Dodaj pozycję",
  remove: "Usuń pozycję",
  category: "Kategoria",
  chooseCategory: "Wybierz kategorię",
  label: "Etykieta",
  amount: "Kwota planu",
  reportingClass: "Klasa",
  method: "Sposób",
  note: "Notatka",
  editorTitle: "Edycja planu",
  editorNote:
    "Zmiany są tylko w szkicu, dopóki nie zapiszesz planu. Wykonanie miesiąca pokazuje strona po zapisie.",
  noItems: "Brak pozycji w tej sekcji.",
  sectionTotal: "Plan razem",
  methodChangedNote: "Po zmianie kwoty pozycja będzie wpisana ręcznie.",
  unsavedWarning: "Plan ma niezapisane zmiany. Opuścić stronę bez zapisu?",
  amountUnread: "Kwoty, której nie da się odczytać, nie ma w sumie.",
  /** Followed by `fixedPlanNote`: "Stałe pozycje (bez edycji tutaj)". */
  fixedPlan: "Stałe pozycje",
  fixedPlanNote: "(bez edycji tutaj)",
  totalWithFixed: "Plan razem ze stałymi",
} as const;

/** The texts of the suggestions of the editor of the plan, from the history of execution. */
export const budgetSuggestionTexts = {
  title: "Podpowiedzi z historii",
  note: "Podpowiedź to mediana albo średnia wykonania z wybranych pełnych miesięcy przed miesiącem planu, osobno dla każdej kategorii, a w kategorii z etykietami dla każdej etykiety; miesiąc bez transakcji liczy się jako 0. Od wyniku odejmowane są stałe pozycje tej samej kategorii i etykiety w tym miesiącu, nigdy poniżej zera.",
  example:
    "Przykład: mediana z 6 miesięcy 410, 380, 0, 450, 400, 395 zł to 397,50 zł; minus stałe 100,00 zł daje 297,50 zł.",
  method: "Metoda",
  period: "Okres",
  applyAll: "Zastosuj do wszystkich",
  applyAllNote:
    "„Zastosuj do wszystkich” wpisuje podpowiedź w każdej pozycji, także z etykietą. Pomija pozycje bez historii w wybranym okresie, bez kategorii, z pustą etykietą i do poprawy. Potem pod przyciskiem widać, ile pozycji zmieniono, ile zostało bez zmian i ile pominięto.",
  apply: "Zastosuj",
  suggestion: "Podpowiedź",
  history: "historia",
  fixed: "stałe",
  noHistory: "brak historii w wybranym okresie",
  labelNeeded: "Wpisz etykietę, aby zobaczyć podpowiedź.",
  emptyDraft: "Szkic nie ma pozycji. Dodaj pozycje, a potem zastosuj podpowiedzi.",
} as const;

/** A piece of a sentence, which is a term with its explanation when it has a `term`. */
export type TermSentencePart = { text: string; term?: TermKey };

/** Why "Zastosuj do wszystkich" skipped items, in the order of its report, each a term but one. */
const applyAllSkipParts: Record<keyof ApplyAllCounts["skipped"], TermSentencePart> = {
  noHistory: { text: "brak historii", term: "noHistory" },
  noLabel: { text: "pusta etykieta", term: "emptyLabel" },
  noCategory: { text: "bez kategorii" },
  toFix: { text: "do poprawy", term: "budgetItemToFix" },
};

/**
 * What "Zastosuj do wszystkich" did, as the parts of its sentence, the reasons
 * of a skip as their terms: "Zmieniono 24 pozycje. Bez zmian, bo kwota już
 * jest równa podpowiedzi: 3. Pominięto 6: brak historii (4), pusta etykieta
 * (1), do poprawy (1)." The parts without items are left out, but the changed
 * ones always say their number.
 */
export function applyAllReportParts(counts: ApplyAllCounts): ReadonlyArray<TermSentencePart> {
  const parts: TermSentencePart[] = [
    { text: `Zmieniono ${pluralForm(counts.changed, "pozycję", "pozycje", "pozycji")}.` },
  ];
  if (counts.unchanged > 0) {
    parts.push({ text: ` Bez zmian, bo kwota już jest równa podpowiedzi: ${counts.unchanged}.` });
  }
  const reasons = (["noHistory", "noLabel", "noCategory", "toFix"] as const).filter(
    (reason) => counts.skipped[reason] > 0,
  );
  const skipped = reasons.reduce((sum, reason) => sum + counts.skipped[reason], 0);
  if (skipped > 0) {
    parts.push({ text: ` Pominięto ${skipped}: ` });
    reasons.forEach((reason, index) => {
      const end = index === reasons.length - 1 ? "." : ", ";
      parts.push(applyAllSkipParts[reason], { text: ` (${counts.skipped[reason]})${end}` });
    });
  }
  return parts;
}

/** What "Zastosuj do wszystkich" did, as one text: the parts of `applyAllReportParts` joined. */
export function applyAllReportText(counts: ApplyAllCounts): string {
  return applyAllReportParts(counts)
    .map((part) => part.text)
    .join("");
}

/** The texts of the pool of the budget page, "Pula", above the plan. */
export const budgetPoolTexts = {
  title: "Pula",
  description:
    "Saldo kont tej waluty na 1. dzień miesiąca, prywatnych i firmowych razem, plus plan wpływów, minus plan wydatków.",
  draftNote: "Liczona ze szkicu: zmienia się w trakcie pisania, zanim plan zostanie zapisany.",
  accounts: "Salda kont na 1. dzień",
  noAccounts: "Brak kont w tej walucie: saldo na 1. dzień to 0.",
  openingTotal: "Saldo na 1. dzień",
  plannedIncome: "Plan wpływów",
  plannedExpense: "Plan wydatków",
  toAllocate: "Do rozdzielenia",
  unknown: "—",
  unknownNote:
    "Do rozdzielenia da się policzyć, gdy każde konto ma saldo na 1. dzień. Wpisz saldo konta powyżej.",
  negative: "Plan ponad pulę",
  draftUnread: "Kwot szkicu, których nie da się odczytać, nie ma w planie.",
} as const;

/**
 * The accounts without a balance on the first day, in the pool: "Brak salda
 * na 1. dzień: konto bank 1", "…: konta bank 1, Dom".
 */
export function missingPoolBalanceText(names: readonly string[]): string {
  return `Brak salda na 1. dzień: ${names.length === 1 ? "konto" : "konta"} ${names.join(", ")}`;
}

/**
 * The accounts whose stored balance waits for a decision about its
 * difference from the computed one: "1 konto ma nierozstrzygniętą różnicę
 * salda", "2 konta mają…", "5 kont ma…".
 */
export function unresolvedBalanceDifferenceText(count: number): string {
  switch (polishPlural.select(count)) {
    case "one":
      return `${count} konto ma nierozstrzygniętą różnicę salda`;
    case "few":
      return `${count} konta mają nierozstrzygniętą różnicę salda`;
    default:
      return `${count} kont ma nierozstrzygniętą różnicę salda`;
  }
}

/** What the pool counts from while a difference waits, under the warning. */
export const unresolvedBalanceDifferenceNote =
  "Pula liczy z zapisanego salda. Zdecyduj przy koncie powyżej: przyjmij wyliczone albo zostaw wpisane.";

/** How a suggestion sums up the months of history, in its list. */
export const suggestionMethodNames: Record<SuggestionMethod, string> = {
  median: "Mediana",
  average: "Średnia",
};

/** The months of history a suggestion takes, in its list: "3 miesiące", "12 miesięcy". */
export function suggestionPeriodText(months: number): string {
  return pluralForm(months, "miesiąc", "miesiące", "miesięcy");
}

/**
 * The chosen method and period of the suggestions, in the header of the
 * folded card, the method as its term: "Mediana, 12 miesięcy".
 */
export function suggestionChoiceParts(
  method: SuggestionMethod,
  months: number,
): ReadonlyArray<TermSentencePart> {
  return [
    { text: suggestionMethodNames[method], term: `suggestionMethod.${method}` },
    { text: `, ${suggestionPeriodText(months)}` },
  ];
}

/**
 * The toggles that fold and unfold a part of the budget page (the pool, the
 * suggestions card), where a screen reader hears the name of the part after
 * the verb, and the one that hides or shows the lists of fixed occurrences
 * under the rows of the plan.
 */
export const budgetFoldTexts = {
  collapse: "Zwiń",
  expand: "Rozwiń",
  hideFixed: "Ukryj stałe pozycje pod wierszami",
  showFixed: "Pokaż stałe pozycje pod wierszami",
} as const;

/** The button that applies the suggestion of one item: "Zastosuj podpowiedź: Pozycja 3". */
export function applySuggestionLabel(itemName: string): string {
  return `Zastosuj podpowiedź: ${itemName}`;
}

/** "Skopiuj z lutego 2026": the button that copies the plan of the month before into the draft. */
export function copyPlanFromText(previousMonth: string): string {
  return `Skopiuj z ${formatMonthGenitiveName(previousMonth)}`;
}

/** The name of an item of the draft, for its buttons and its group: "Pozycja 3". */
export function planItemName(number: number): string {
  return `Pozycja ${number}`;
}

/** The empty state of a month without items: "Brak planu na marzec 2026". */
export function noBudgetPlanText(monthName: string): string {
  return `Brak planu na ${monthName}`;
}

/**
 * The transactions of the month that are not approved, before their sum:
 * "1 transakcja nie jest zatwierdzona", "2 transakcje nie są zatwierdzone",
 * "5 transakcji nie jest zatwierdzonych".
 */
export function unapprovedTransactionsText(count: number): string {
  switch (polishPlural.select(count)) {
    case "one":
      return `${count} transakcja nie jest zatwierdzona`;
    case "few":
      return `${count} transakcje nie są zatwierdzone`;
    default:
      return `${count} transakcji nie jest zatwierdzonych`;
  }
}

/** What the transactions that are not approved mean for the budget. */
export function unapprovedTransactionsNote(count: number): string {
  return `${count === 1 ? "Nie wchodzi" : "Nie wchodzą"} do wykonania budżetu, które liczy tylko transakcje zatwierdzone.`;
}

const polishPlural = new Intl.PluralRules("pl");

/** "1 podkategoria", "2 podkategorie", "5 podkategorii", "22 podkategorie". */
export function subcategoryCountName(count: number): string {
  if (count === 0) {
    return "Bez podkategorii";
  }
  const forms: Partial<Record<Intl.LDMLPluralRule, string>> = {
    one: "podkategoria",
    few: "podkategorie",
  };
  return `${count} ${forms[polishPlural.select(count)] ?? "podkategorii"}`;
}

/** "1 wpis", "2 wpisy", "5 wpisów", "12 wpisów", "22 wpisy". */
export function historyEntryCountName(count: number): string {
  const forms: Partial<Record<Intl.LDMLPluralRule, string>> = {
    one: "wpis",
    few: "wpisy",
  };
  return `${count} ${forms[polishPlural.select(count)] ?? "wpisów"}`;
}

/** The number of accounts of a person: "Bez kont", "1 konto", "2 konta", "5 kont", "22 konta". */
export function accountCountName(count: number): string {
  if (count === 0) {
    return "Bez kont";
  }
  const forms: Partial<Record<Intl.LDMLPluralRule, string>> = {
    one: "konto",
    few: "konta",
  };
  return `${count} ${forms[polishPlural.select(count)] ?? "kont"}`;
}

/**
 * The accounts left out of the sum of the opening balances, after the sum:
 * "bez 1 konta bez salda", "bez 2 kont bez salda". "Bez" takes the genitive.
 */
export function accountsWithoutBalanceText(count: number): string {
  return `bez ${count === 1 ? "1 konta" : `${count} kont`} bez salda`;
}

/**
 * The number of transactions a person was set on by hand: "1 transakcja z
 * osobą ustawioną ręcznie", "2 transakcje…", "5 transakcji…".
 */
export function personOverrideCountName(count: number): string {
  const forms: Partial<Record<Intl.LDMLPluralRule, string>> = {
    one: "transakcja",
    few: "transakcje",
  };
  return `${count} ${forms[polishPlural.select(count)] ?? "transakcji"} z osobą ustawioną ręcznie`;
}

/**
 * Why a person cannot be deleted: its accounts ("Osoba jest przypisana do 1
 * konta…", "…do 2 kont…") and the transactions it was set on by hand ("…do 3
 * transakcji…"). "Do" takes the genitive.
 */
export function personInUseText(accountCount: number, overrideCount = 0): string {
  const uses = [
    ...(accountCount > 0 ? [accountCount === 1 ? "1 konta" : `${accountCount} kont`] : []),
    ...(overrideCount > 0 ? [`${overrideCount} transakcji`] : []),
  ].join(" i ");
  return `Osoba jest przypisana do ${uses}, więc nie można jej usunąć. Usunąć można osobę bez kont i bez transakcji z osobą ustawioną ręcznie.`;
}

/** The number of transactions as an object: "1 transakcję", "2 transakcje", "5 transakcji". */
export function transactionCountName(count: number): string {
  const forms: Partial<Record<Intl.LDMLPluralRule, string>> = {
    one: "transakcję",
    few: "transakcje",
  };
  return `${count} ${forms[polishPlural.select(count)] ?? "transakcji"}`;
}

/**
 * What a change of the reporting scope of an account does to its transactions
 * that follow it (`count`, those without a scope set by hand). "Dotyczy" takes
 * the genitive, whose plural is "transakcji" for every number.
 */
export function accountScopeImpactText(count: number): string {
  if (count === 0) {
    return "Zakres konta nie dotyczy dziś żadnej transakcji: konto nie ma transakcji albo każda ma zakres ustawiony ręcznie.";
  }
  return `Zmiana zakresu dotyczy ${count} transakcji tego konta (poza tymi z zakresem ustawionym ręcznie) i przelicza sumy wszystkich miesięcy, także minionych.`;
}

/**
 * What a change of the person of an account does to its transactions that
 * follow it (`count`, those without a person set by hand).
 */
export function accountPersonImpactText(count: number): string {
  if (count === 0) {
    return "Osoba konta nie dotyczy dziś żadnej transakcji: konto nie ma transakcji albo każda ma osobę ustawioną ręcznie.";
  }
  return `Zmiana osoby dotyczy ${count} transakcji tego konta (poza tymi z osobą ustawioną ręcznie), także z minionych miesięcy.`;
}

/**
 * Why an account cannot be deleted: its transactions, or, with none, its
 * stored opening balances, or, with neither, the rows that tie it to the old
 * version.
 */
export function accountInUseText(
  transactionCount: number,
  openingBalanceCount = 0,
  fixedPlanTermCount = 0,
): string {
  const reason =
    transactionCount > 0
      ? `Konto ma ${transactionCountName(transactionCount)}`
      : openingBalanceCount > 0
        ? "Konto ma zapisane saldo otwarcia"
        : fixedPlanTermCount > 0
          ? "Konto jest wybrane w stałej pozycji planu"
          : "Konto pochodzi ze starej wersji";
  return `${reason}, więc nie można go usunąć.`;
}

/**
 * Why the currency of an account cannot change: its transactions, or, with
 * none, its stored opening balances, or the fixed items of the plan that
 * name it, all amounts in that currency.
 */
export function accountCurrencyLockedText(
  transactionCount: number,
  openingBalanceCount = 1,
  fixedPlanTermCount = 0,
): string {
  if (transactionCount > 0) {
    return "Konto ma transakcje, więc waluty nie można zmienić.";
  }
  return openingBalanceCount === 0 && fixedPlanTermCount > 0
    ? "Konto jest wybrane w stałej pozycji planu, więc waluty nie można zmienić."
    : "Konto ma zapisane saldo otwarcia, więc waluty nie można zmienić.";
}

/**
 * The stored opening balances in the preview of a merge of accounts: the
 * names of the two numbers, and what happens to those balances. No amounts.
 */
export const accountMergeBalanceNames = {
  summed: "Salda otwarcia do zsumowania",
  dropped: "Salda otwarcia do usunięcia",
};

/**
 * The terms of fixed items of the plan in the preview of a merge of accounts
 * (a fixed item has one for each month its amount, category or account
 * changed from): the name of their number. They move to the other account.
 */
export const accountMergeFixedPlanTermsName = "Warunki stałych pozycji do przeniesienia";

/**
 * The classification rules narrowed to the account merged away, in the
 * preview of a merge of accounts: the name of their number. They are narrowed
 * to the other account from then on.
 */
export const accountMergeClassificationRulesName = "Reguły do przeniesienia";

/**
 * What a merge into the account `targetName` does to the stored opening
 * balances of the account merged away: summed in the months both accounts
 * have one (`summed`), deleted in the others (`dropped`); one sentence for
 * each number that is not zero.
 */
export function accountMergeBalancesText(
  counts: { summed: number; dropped: number },
  targetName: string,
): string {
  return [
    counts.summed > 0
      ? `W miesiącach z saldem otwarcia na obu kontach saldo konta „${targetName}” będzie sumą obu sald.`
      : null,
    counts.dropped > 0
      ? `Salda otwarcia z miesięcy, w których konto „${targetName}” nie ma salda, zostaną usunięte i nie przejdą na nie.`
      : null,
  ]
    .filter((sentence) => sentence !== null)
    .join(" ");
}

/** The checkbox of a root category whose parts take labels instead of subcategories. */
export const labeledCategoryFieldName = "Etykiety zamiast podkategorii";

/** The mark of a built-in category, which keeps its kind and labels and is not deleted. */
export const builtinCategoryName = "Wbudowana";

/** "1 część", "2 części", "5 części": the nominative, also the accusative. */
export function partCountName(count: number): string {
  return `${count} ${count === 1 ? "część" : "części"}`;
}

/**
 * What a change of the kind of a category does to the month totals: its
 * approved transactions count on the other side from then on.
 */
export function categoryKindImpactText(approvedTransactions: number): string {
  if (approvedTransactions === 0) {
    return "Kategoria nie ma zatwierdzonych transakcji, więc zmiana rodzaju nie zmieni sum miesięcy.";
  }
  // "Dotyczy" takes the genitive.
  const transactions =
    approvedTransactions === 1
      ? "1 zatwierdzonej transakcji"
      : `${approvedTransactions} zatwierdzonych transakcji`;
  return `Zmiana rodzaju przelicza sumy wszystkich miesięcy z częściami tej kategorii, także minionych: dotyczy ${transactions}.`;
}

/**
 * The kinds a category cannot take because approved transactions would then
 * have a split that mixes kinds, or null when there are none: "Na rodzaj
 * „Przychód” nie można jej zmienić: podział 2 zatwierdzonych transakcji
 * mieszałby wtedy rodzaje."
 */
export function categoryKindMixedSplitsText(
  mixedSplits: Partial<Record<keyof typeof categoryKindNames, number>>,
): string | null {
  const refused = (Object.keys(categoryKindNames) as (keyof typeof categoryKindNames)[]).flatMap(
    (kind) => {
      const transactions = mixedSplits[kind] ?? 0;
      if (transactions === 0) {
        return [];
      }
      const genitive =
        transactions === 1
          ? "1 zatwierdzonej transakcji"
          : `${transactions} zatwierdzonych transakcji`;
      return [
        `Na rodzaj „${categoryKindNames[kind]}” nie można jej zmienić: podział ${genitive} mieszałby wtedy rodzaje.`,
      ];
    },
  );
  return refused.length === 0 ? null : refused.join(" ");
}

/**
 * What turning the labels of a category on does to its parts without a label,
 * and to its items of the plan without one (items of budgets, terms of fixed
 * items).
 */
export function labelsOnImpactText(unlabeledParts: number, unlabeledPlanRows = 0): string {
  const plan =
    unlabeledPlanRows === 0
      ? ""
      : ` Dostaną ją też pozycje planu bez etykiety (pozycje budżetu i stałe pozycje): ${unlabeledPlanRows}.`;
  if (unlabeledParts === 0) {
    return `Kategoria nie ma części bez etykiety, więc włączenie etykiet nie zmieni żadnej transakcji.${plan}`;
  }
  const parts = unlabeledParts === 1 ? "1 części" : `${unlabeledParts} częściom`;
  return `Włączenie etykiet nada etykietę „${UNLABELED_PART_LABEL}” ${parts} tej kategorii.${plan}`;
}

/**
 * What turning the labels of a category off does: takes the label of parts
 * and items of the plan without one away, unless parts or items of the plan
 * have other labels, which stops it.
 */
export function labelsOffImpactText(
  unlabeledParts: number,
  otherLabelParts: number,
  unlabeledPlanRows = 0,
  otherLabelPlanRows = 0,
): string {
  if (otherLabelPlanRows > 0) {
    const holders = [
      otherLabelParts > 0 ? `części (${otherLabelParts})` : null,
      `pozycje planu (${otherLabelPlanRows})`,
    ]
      .filter((text) => text !== null)
      .join(" i ");
    return `Etykiety inne niż „${UNLABELED_PART_LABEL}” mają ${holders}, więc etykiet nie można wyłączyć. Najpierw zmień ich nazwę na „${UNLABELED_PART_LABEL}” na stronie etykiet tej kategorii.`;
  }
  if (otherLabelParts > 0) {
    return `Części tej kategorii mają etykiety inne niż „${UNLABELED_PART_LABEL}” (${otherLabelParts}), więc etykiet nie można wyłączyć. Najpierw zmień ich nazwę na „${UNLABELED_PART_LABEL}”.`;
  }
  const plan =
    unlabeledPlanRows === 0
      ? ""
      : ` Usunie ją też z pozycji planu (pozycji budżetu i stałych pozycji): ${unlabeledPlanRows}.`;
  if (unlabeledParts === 0) {
    return `Kategoria nie ma części z etykietami, więc wyłączenie etykiet nie zmieni żadnej transakcji.${plan}`;
  }
  // "Z" takes the genitive: "z 1 części", "z 5 części".
  return `Wyłączenie etykiet usunie etykietę „${UNLABELED_PART_LABEL}” z ${unlabeledParts} części tej kategorii.${plan}`;
}

/**
 * The items of the plan in a category, in the accusative after "ma": "2
 * pozycje budżetu i 1 stałą pozycję", "5 pozycji budżetu", "3 stałe pozycje".
 */
export function planItemsAccusative(counts: { budgetItems: number; fixedItems: number }): string {
  return [
    counts.budgetItems > 0
      ? pluralForm(counts.budgetItems, "pozycję budżetu", "pozycje budżetu", "pozycji budżetu")
      : null,
    counts.fixedItems > 0
      ? pluralForm(counts.fixedItems, "stałą pozycję", "stałe pozycje", "stałych pozycji")
      : null,
  ]
    .filter((text) => text !== null)
    .join(" i ");
}

/**
 * The items of the plan in a category, in the genitive after "dotyczy": "2
 * pozycji budżetu i 1 stałej pozycji".
 */
function planItemsGenitive(counts: { budgetItems: number; fixedItems: number }): string {
  return [
    counts.budgetItems > 0 ? `${counts.budgetItems} pozycji budżetu` : null,
    counts.fixedItems > 0
      ? `${counts.fixedItems} ${counts.fixedItems === 1 ? "stałej pozycji" : "stałych pozycji"}`
      : null,
  ]
    .filter((text) => text !== null)
    .join(" i ");
}

/**
 * What a new kind of a category does to its items of the plan, or null when it
 * has none: they stay, and one that can no longer be planned there shows in
 * the group "Do poprawy" of its budget.
 */
export function categoryKindPlanItemsText(counts: {
  budgetItems: number;
  fixedItems: number;
}): string | null {
  if (counts.budgetItems === 0 && counts.fixedItems === 0) {
    return null;
  }
  return `Zmiana rodzaju dotyczy ${planItemsGenitive(counts)}. Pozycja w kategorii przelewu trafi w budżecie do grupy „Do poprawy”; stała pozycja o kierunku innym niż rodzaj kategorii będzie oznaczona „Do poprawy” na stronie „Stałe pozycje”.`;
}

/** A root refused as the place of a new subcategory because it holds items of the plan. */
export function parentHasPlanItemsText(counts: { budgetItems: number; fixedItems: number }): string {
  return `Ta kategoria ma w planie ${planItemsAccusative(counts)}, więc nie może mieć podkategorii: tych pozycji nie dałoby się już wybrać. Najpierw zmień ich kategorię na stronach „Budżet” i „Stałe pozycje” albo scal tę kategorię z inną.`;
}

/** A root refused as the place of a move because it holds items of the plan. */
export function moveParentHasPlanItemsText(counts: {
  budgetItems: number;
  fixedItems: number;
}): string {
  return `Wybrana kategoria główna ma w planie ${planItemsAccusative(counts)}, więc nie może mieć podkategorii. Wybierz inne miejsce albo najpierw zmień kategorię tych pozycji na stronach „Budżet” i „Stałe pozycje”.`;
}

/** What each reason a root takes no subcategory names, in the list of places of a move. */
const moveParentBlockNames: Record<CategoryMoveBlock, string> = {
  labeled: "etykiety",
  "has-parts": "własne transakcje",
  "has-plan-items": "pozycje planu",
};

/** The fixed order of the reasons in the text. */
const moveParentBlockOrder: readonly CategoryMoveBlock[] = [
  "labeled",
  "has-parts",
  "has-plan-items",
];

/**
 * Why a root in the list of places of a move cannot take the category, under
 * its name: "ma etykiety", "ma etykiety i własne transakcje", "ma etykiety,
 * własne transakcje i pozycje planu", the reasons always in that order; empty
 * for a root that can.
 */
export function moveParentUnavailableText(blocks: readonly CategoryMoveBlock[]): string {
  const names = moveParentBlockOrder
    .filter((block) => blocks.includes(block))
    .map((block) => moveParentBlockNames[block]);
  if (names.length === 0) {
    return "";
  }
  const list =
    names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} i ${names[names.length - 1]}`;
  return `ma ${list}`;
}

/** The texts of the move of a category that name what keeps a root from taking it. */
export const categoryMoveTexts = {
  /** The empty choice of a subcategory: the level of the roots. */
  rootLevel: "Poziom główny",
  /** The note under the field "Nowe miejsce" of a subcategory. */
  subcategoryNote:
    "„Poziom główny” robi z niej kategorię główną. Pod kategorią główną z etykietami, z własnymi transakcjami albo z pozycjami planu nie może być podkategorii.",
  /** The note under the field "Nowe miejsce" of a root. */
  rootNote:
    "Kategorie główne bez etykiet, bez własnych transakcji i bez pozycji planu: tylko pod nimi mogą być podkategorie.",
  /** Why a root with no place to go cannot move. */
  noPlacesDescription:
    "Podkategorie mogą być tylko pod kategorią główną bez etykiet, bez własnych transakcji i bez pozycji planu. Dodaj taką kategorię albo wróć do listy kategorii.",
} as const;

/**
 * The names of the columns of other areas that hold labels of a category
 * (`LABEL_REFERENCES`), by their table, as the history and the refusals name
 * them. A table without a name here shows as it is.
 */
export const labelReferenceTableNames: Readonly<Record<string, string>> = {
  budget_items: "Pozycje budżetu",
  fixed_plan_item_terms: "Warunki stałych pozycji",
  fixed_plan_matches: "Dopasowania stałych pozycji",
  chat_proposals: "Propozycje czatu",
  classification_rules: "Reguły",
  category_suggestions: "Podpowiedzi kategorii",
};

/** The name of the column of labels of the table `table`. */
export function labelReferenceTableName(table: string): string {
  return labelReferenceTableNames[table] ?? table;
}

/**
 * Labels turned off while rows still have labels other than the label of
 * parts without one: "Etykiet nie można wyłączyć: etykiety inne niż „Bez
 * etykiety” mają części (2) i pozycje budżetu (1). …"
 */
export function labelsInUseText(
  parts: number,
  references: readonly { table: string; rows: number }[],
): string {
  const holders = [
    ...(parts > 0 ? [`części (${parts})`] : []),
    ...references
      .filter((reference) => reference.rows > 0)
      .map(
        (reference) =>
          `${labelReferenceTableName(reference.table).toLocaleLowerCase("pl")} (${reference.rows})`,
      ),
  ];
  const list =
    holders.length <= 1
      ? holders.join("")
      : `${holders.slice(0, -1).join(", ")} i ${holders[holders.length - 1]}`;
  return `Etykiet nie można wyłączyć: etykiety inne niż „${UNLABELED_PART_LABEL}” mają ${list}. Najpierw zmień ich nazwę na „${UNLABELED_PART_LABEL}” na stronie etykiet tej kategorii.`;
}

/** The rows of a label in the plan: "1 pozycja planu", "2 pozycje planu", "5 pozycji planu". */
export function planRowCountName(count: number): string {
  return pluralForm(count, "pozycja planu", "pozycje planu", "pozycji planu");
}

/**
 * What a label has in a category, on the page of its labels: its parts, and
 * its rows in the plan when there are any: "2 części · 1 pozycja planu".
 */
export function labelUsageText(group: { parts: number; planRows: number }): string {
  return group.planRows === 0
    ? partCountName(group.parts)
    : `${partCountName(group.parts)} · ${planRowCountName(group.planRows)}`;
}

/**
 * The items of the plan in the preview of a merge of categories: the names of
 * their numbers. Items of budgets that meet an item of the target on one label
 * of one budget are summed into it.
 */
export const categoryMergePlanNames = {
  budgetItems: "Pozycje budżetu do przeniesienia",
  budgetItemsJoined: "Pozycje budżetu do zsumowania",
  fixedPlanTerms: "Warunki stałych pozycji do przeniesienia",
  fixedPlanMatches: "Dopasowania stałych pozycji do przeniesienia",
  classificationRules: "Reguły do przeniesienia",
};

/**
 * What a merge of categories does to the items of budgets that meet an item of
 * the target on one label of one budget, or null when none does.
 */
export function categoryMergeBudgetJoinText(joined: number): string | null {
  if (joined === 0) {
    return null;
  }
  return `${pluralForm(joined, "pozycja budżetu trafi", "pozycje budżetu trafią", "pozycji budżetu trafi")} na etykietę, którą kategoria docelowa ma już w tym samym miesiącu: ${joined === 1 ? "jej kwota zostanie dodana" : "ich kwoty zostaną dodane"} do tamtej pozycji, a notatka dopisana.`;
}

/** Why a category cannot be deleted, or null when it can. */
export function categoryUndeletableText(category: {
  builtin: boolean;
  children: number;
  /** The rules not deleted that suggest the category; absent counts as none. */
  rules?: number;
  references: number;
}): string | null {
  if (category.builtin) {
    return "Kategorii wbudowanej nie można usunąć.";
  }
  if (category.children > 0) {
    return "Kategoria ma podkategorie, więc nie można jej usunąć. Najpierw usuń je.";
  }
  if ((category.rules ?? 0) > 0) {
    return categoryHasRulesText(category.rules ?? 0);
  }
  if (category.references > 0) {
    return "Kategoria ma transakcje albo pochodzi ze starej wersji, więc nie można jej usunąć.";
  }
  return null;
}

/**
 * What a rename of a label to the name of another label of the category does:
 * the parts of both, and the rows of the plan of the other one when it has any.
 */
export function labelJoinText(
  joined: { label: string; parts: number; planRows?: number },
  parts: number,
): string {
  const usage = labelUsageText({ parts: joined.parts, planRows: joined.planRows ?? 0 });
  return `Połączy z etykietą „${joined.label}” (${usage}) — razem ${parts} + ${joined.parts}.`;
}

/**
 * What an account of the app holds from a bank, in the form of a connection:
 * "Ma 1 przeniesioną operację z tego banku (ostatnia 10.03.2025)", "Ma 2
 * przeniesione operacje…", "Ma 5 przeniesionych operacji…". `lastDate` is
 * already formatted.
 */
export function bankOperationsHintText(count: number, lastDate: string | null): string {
  const forms: Partial<Record<Intl.LDMLPluralRule, string>> = {
    one: "przeniesioną operację",
    few: "przeniesione operacje",
  };
  const operations = `${count} ${forms[polishPlural.select(count)] ?? "przeniesionych operacji"}`;
  return `Ma ${operations} z tego banku${lastDate === null ? "" : ` (ostatnia ${lastDate})`}.`;
}

/**
 * The accounts of a bank in the list of connections: "1 konto", "2 konta",
 * "5 kont", with how many wait for a choice.
 */
export function bankAccountsSummaryText(accounts: number, unassigned: number): string {
  const forms: Partial<Record<Intl.LDMLPluralRule, string>> = { one: "konto", few: "konta" };
  const total = `${accounts} ${forms[polishPlural.select(accounts)] ?? "kont"}`;
  return unassigned === 0 ? total : `${total}, ${unassigned} do przypisania`;
}

/** `count` with the form of its noun phrase for one, a few (2–4, 22–24…) and many. */
function pluralForm(count: number, one: string, few: string, many: string): string {
  const rule = polishPlural.select(count);
  return `${count} ${rule === "one" ? one : rule === "few" ? few : many}`;
}

/** How a download was started, in the entry of the history: "uruchomione przyciskiem". */
export const bankSyncTriggerPhrases: Record<EnumValue<typeof bankSyncTrigger>, string> = {
  manual: "uruchomione przyciskiem",
  scheduled: "uruchomione automatycznie",
};

/**
 * What a download changed, in its entry of the history: "3 nowe, 1 uzupełniony
 * kontrahent, 2 do decyzji; uruchomione przyciskiem".
 */
export function bankSyncChangeText(change: {
  inserted: number;
  counterpartiesFilled: number;
  held: number;
  trigger: EnumValue<typeof bankSyncTrigger>;
}): string {
  return [
    pluralForm(change.inserted, "nowa", "nowe", "nowych"),
    pluralForm(
      change.counterpartiesFilled,
      "uzupełniony kontrahent",
      "uzupełnieni kontrahenci",
      "uzupełnionych kontrahentów",
    ),
    `${change.held} do decyzji`,
  ].join(", ") + `; ${bankSyncTriggerPhrases[change.trigger]}`;
}

/** The transactions skipped for any reason. */
export function skippedTotal(skipped: Record<SkipReason, number>): number {
  return Object.values(skipped).reduce((sum, count) => sum + count, 0);
}

/** The word of a count in its plural form: "nowa", "nowe", "nowych". */
function pluralWord(count: number, one: string, few: string, many: string): string {
  const rule = polishPlural.select(count);
  return rule === "one" ? one : rule === "few" ? few : many;
}

/** The words of the numbers of a download in the plural form of their count, each its term. */
const syncNumberWords = {
  inserted: (count: number): TermSentencePart => ({
    text: pluralWord(count, "nowa", "nowe", "nowych"),
    term: "syncInserted",
  }),
  alreadyPresent: (count: number): TermSentencePart => ({
    text: pluralWord(count, "już była", "już były", "już było"),
    term: "syncAlreadyPresent",
  }),
  alreadyDecided: (count: number): TermSentencePart => ({
    text: pluralWord(
      count,
      "rozstrzygnięta wcześniej",
      "rozstrzygnięte wcześniej",
      "rozstrzygniętych wcześniej",
    ),
    term: "syncAlreadyDecided",
  }),
  held: (): TermSentencePart => ({ text: "do decyzji", term: "heldRecords" }),
  unreadable: (): TermSentencePart => ({ text: "z nieczytelną kwotą", term: "syncUnreadable" }),
  skipped: (count: number): TermSentencePart => ({
    text: pluralWord(count, "pominięta", "pominięte", "pominiętych"),
    term: "syncSkipped",
  }),
};

/** One number of a download: the count, then its word as its term ("3 " and "nowe"). */
function syncNumberParts(
  count: number,
  word: (count: number) => TermSentencePart,
): TermSentencePart[] {
  return [{ text: `${count} ` }, word(count)];
}

/** "1 z nieczytelną kwotą" when a download met transactions whose amount it cannot read. */
function unreadableParts(count: number): TermSentencePart[][] {
  return count > 0 ? [syncNumberParts(count, syncNumberWords.unreadable)] : [];
}

/**
 * The numbers of a download joined by `separator` after `lead`, each plain
 * text next to plain text merged into one part.
 */
function joinSyncNumbers(
  lead: string,
  numbers: readonly TermSentencePart[][],
  separator: string,
): TermSentencePart[] {
  const parts: TermSentencePart[] = [];
  const push = (part: TermSentencePart) => {
    const last = parts.at(-1);
    if (part.term === undefined && last !== undefined && last.term === undefined) {
      parts[parts.length - 1] = { text: last.text + part.text };
    } else if (part.text !== "") {
      parts.push(part);
    }
  };
  push({ text: lead });
  numbers.forEach((number, index) => {
    if (index > 0) {
      push({ text: separator });
    }
    number.forEach(push);
  });
  return parts;
}

/** Joins the parts of a sentence into its text. */
function joinedText(parts: ReadonlyArray<TermSentencePart>): string {
  return parts.map((part) => part.text).join("");
}

/**
 * The result of "Pobierz teraz" as the parts of its sentence, each name of a
 * number as its term: "Pobrano: 3 nowe, 2 już były, 1 do decyzji, 2
 * pominięte", with those decided on before when there are any.
 */
export function bankSyncResultParts(counts: BankSyncResultCounts): ReadonlyArray<TermSentencePart> {
  const words = syncNumberWords;
  return joinSyncNumbers(
    "Pobrano: ",
    [
      syncNumberParts(counts.inserted, words.inserted),
      syncNumberParts(counts.alreadyPresent, words.alreadyPresent),
      ...(counts.alreadyDecided > 0
        ? [syncNumberParts(counts.alreadyDecided, words.alreadyDecided)]
        : []),
      syncNumberParts(counts.held, words.held),
      ...unreadableParts(counts.unreadable ?? 0),
      syncNumberParts(skippedTotal(counts.skipped), words.skipped),
    ],
    ", ",
  );
}

/** The result of "Pobierz teraz" as one text: the parts of `bankSyncResultParts` joined. */
export function bankSyncResultText(counts: BankSyncResultCounts): string {
  return joinedText(bankSyncResultParts(counts));
}

/**
 * The one line of the toast of "Pobierz teraz" that went through: the new
 * transactions it added, "Pobrano 12 operacji.".
 */
export function bankSyncSummaryText(inserted: number): string {
  return `Pobrano ${pluralForm(inserted, "operację", "operacje", "operacji")}.`;
}

/** The summary that opens the list of skipped transactions by reason. */
export const BANK_SYNC_SKIPPED_DETAILS = "Pominięte według powodu";

/** The new suggestions of categories after "Pobierz teraz": "Nowe podpowiedzi: 2". */
export function bankSyncSuggestionsText(count: number): string {
  return `Nowe podpowiedzi: ${count}`;
}

/**
 * The new transactions of "Pobierz teraz" sent to the local model just now:
 * "Model lokalny sprawdza teraz: 3.", saying that the scheduler asks about the
 * others when more waited.
 */
export function bankSyncModelText(queued: number, more: boolean): string {
  const now = `Model lokalny sprawdza teraz: ${queued}.`;
  return more
    ? `${now} Pozostałe zapyta przy najbliższym automatycznym pobieraniu z banków.`
    : now;
}

/** After "Pobierz teraz", when the suggestions of categories could not be counted. */
export const BANK_SYNC_SUGGESTIONS_FAILED =
  "Podpowiedzi kategorii nie udało się policzyć. Policzy je następne pobranie albo „Zastosuj reguły” na stronie reguł.";

/**
 * A refusal of the bank for now (429), with the time of the next automatic
 * try, "jutro" when it is on the next day.
 */
export function bankSyncRateLimitedText(nextAttemptAt: Date, tomorrow: boolean): string {
  return `Bank chwilowo nie pozwala na kolejne pobranie. Automat spróbuje ${tomorrow ? "jutro " : ""}o ${formatDateTime(nextAttemptAt).slice(-5)}.`;
}

export const BANK_SYNC_CONSENT_EXPIRED = "Zgoda wygasła — połącz bank ponownie.";
export const BANK_SYNC_RUNNING = "Pobieranie już trwa.";
export const BANK_SYNC_NOT_ACTIVE = "To połączenie nie pobiera operacji. Odśwież stronę.";
export const BANK_SYNC_PSU_HEADERS_MISSING =
  "Nie udało się przekazać bankowi wszystkich danych o tym, że jesteś przy komputerze, więc bank mógł potraktować pobranie jak automatyczne.";

/** Two transactions of one account of the app hold the same entry of the bank. */
export function bankSyncConflictText(accountName: string): string {
  return `Ta sama operacja z banku jest zapisana dwa razy na koncie ${accountName} — pobieranie tego połączenia jest wstrzymane.`;
}

/** A download that failed for another reason, with its code. */
export function bankSyncFailedText(errorCode: string | null): string {
  const reasons: Record<string, string> = {
    time_budget: "trwało zbyt długo",
    lock_lost: "zostało przejęte przez inne pobieranie",
    assignment_changed: "w trakcie zmieniło się przypisanie kont",
  };
  const reason = errorCode === null ? undefined : reasons[errorCode];
  if (reason !== undefined) {
    return `Pobieranie nie powiodło się: ${reason}. Spróbuj ponownie.`;
  }
  return errorCode === null
    ? "Pobieranie nie powiodło się. Spróbuj ponownie za chwilę."
    : `Pobieranie nie powiodło się (kod: ${errorCode}). Spróbuj ponownie za chwilę.`;
}

/**
 * A connection to a bank removed, in its entry of the history: deleted, with
 * the name of its bank, or kept unused when the consent was not revoked.
 */
export function bankConnectionRemovedText(details: BankConnectionRemovedDetails): string {
  return details.consentRevoked
    ? `Usunięto połączenie z bankiem: ${details.bankName}`
    : "Nie udało się odwołać zgody — połączenie nie jest używane";
}

/**
 * A consent renewed by a new sign-in at the bank, in its entry of the
 * history: how the accounts of the bank of the new session matched.
 */
export function bankConnectionRenewedText(details: BankConnectionRenewedDetails): string {
  return `Odnowiono zgodę. Konta banku: bez zmian ${details.accountsKept}, nowe ${details.accountsNew}, brak w banku ${details.accountsMissing}`;
}

/**
 * The consent of a connection on the page of banks: the warning before it
 * ends, the state that needs a new sign-in, and "Połącz ponownie", which
 * sends the user to the bank again for the same connection.
 */
export const bankConsentTexts = {
  /** Before the day the consent ends: "Zgoda wygasa 08.12.2026 — połącz ponownie". */
  expiringBefore: "Zgoda wygasa",
  expiringAfter: "— połącz ponownie",
  reconnectDescription:
    "Bank nie pozwala już pobierać operacji. Połącz bank ponownie — przypisania kont zostaną.",
  reconnect: "Połącz ponownie",
  reconnecting: "Przechodzenie do banku…",
} as const;

/** An account of a bank the last session of its connection no longer had. */
export const bankAccountMissingTexts = {
  badge: "Brak w banku",
  note: "Bank nie udostępnił tego konta przy ostatnim połączeniu, więc nie pobieramy z niego operacji. Przypisanie zostaje na wypadek, gdyby konto wróciło.",
} as const;

/** The items of the connections to banks in "Wymaga uwagi" of the month overview. */
export const bankAttentionTexts = {
  heldRecords: "Operacje z banku do decyzji",
  expiringConsents: (days: number) => `Zgody banków wygasające w ciągu ${days} dni`,
  reconnectRequired: "Banki do ponownego połączenia",
  link: "Pokaż banki",
} as const;

/** The removal of a connection on its page, asked first and confirmed by a second button. */
export const bankDisconnectTexts = {
  title: "Usuń połączenie",
  description:
    "Aplikacja odwoła zgodę u pośrednika banków i przestanie pobierać operacje z tego banku.",
  ask: "Usuń połączenie",
  question: (bankName: string) => `Usunąć połączenie z bankiem „${bankName}”?`,
  dataStays: "Transakcje i ich kategorie zostaną.",
  confirm: "Tak, usuń połączenie",
  cancel: "Nie usuwaj",
  pending: "Usuwanie…",
  failedDescription:
    "Pośrednik banków nie potwierdził odwołania zgody. Połączenie nie jest już używane — spróbuj ponownie, żeby je usunąć. Transakcje i ich kategorie zostaną.",
  retry: "Spróbuj ponownie",
  retrying: "Ponawianie…",
} as const;

/** The section of the page of banks with the connections removed, folded by default. */
export const bankDeletedConnectionsTexts = {
  title: "Usunięte",
  description: "Połączenia usunięte. Transakcje pobrane przez nie zostały w danych.",
  deletedOn: "Usunięte",
  details: "Szczegóły",
} as const;

/** The transactions of a connection, or a deleted one, that wait for a decision: "2 do decyzji". */
export function bankHeldOnDeletedText(count: number): string {
  return `${count} do decyzji`;
}

/** The terms of a connection in the list of the page of banks. */
export const bankConnectionListTexts = {
  consentValidUntil: "Zgoda ważna do",
  lastError: "Ostatni błąd",
  nextSync: "Następne automatyczne pobranie",
} as const;

/** The last error of a connection, by its kind, without the code or anything technical. */
export const bankSyncErrorNames: Record<SyncErrorKind, string> = {
  rate_limited: "Bank chwilowo nie pozwolił na kolejne pobranie",
  reconnect: "Bank wymaga ponownego połączenia",
  unavailable: "Pośrednik banków nie odpowiedział",
  invalid_response: "Pośrednik banków odpowiedział w nieoczekiwany sposób",
  too_many_transactions: "Bank podał zbyt wiele operacji naraz",
  time_budget: "Pobieranie trwało zbyt długo",
  lock_lost: "Pobieranie zostało przejęte przez inne pobieranie",
  assignment_changed: "W trakcie pobierania zmieniło się przypisanie kont",
  entry_conflict: "Ta sama operacja z banku jest zapisana dwa razy na jednym koncie",
  other: "Nieoczekiwany błąd",
};

/** The headings of the list of the last downloads of a connection. */
export const bankSyncRunListTexts = {
  title: "Ostatnie pobrania",
  empty: "Nie było jeszcze pobrań z tego połączenia.",
  errorCode: (code: string) => `Kod: ${code}`,
} as const;

/** The numbers of a download in the list of the last downloads. */
type BankSyncRunNumbers = {
  inserted: number;
  alreadyPresent: number;
  held: number;
  unreadable?: number;
  skipped: number;
};

/**
 * The numbers of a download in the list of the last downloads as the parts
 * of their line, each name of a number as its term: "2 nowe · 5 już było · 0
 * do decyzji · 1 pominięta".
 */
export function bankSyncRunNumbersParts(run: BankSyncRunNumbers): ReadonlyArray<TermSentencePart> {
  const words = syncNumberWords;
  return joinSyncNumbers(
    "",
    [
      syncNumberParts(run.inserted, words.inserted),
      syncNumberParts(run.alreadyPresent, words.alreadyPresent),
      syncNumberParts(run.held, words.held),
      ...unreadableParts(run.unreadable ?? 0),
      syncNumberParts(run.skipped, words.skipped),
    ],
    " · ",
  );
}

/** The numbers of a download as one text: the parts of `bankSyncRunNumbersParts` joined. */
export function bankSyncRunNumbersText(run: BankSyncRunNumbers): string {
  return joinedText(bankSyncRunNumbersParts(run));
}

/** The texts of the chat page that are not names of values. */
export const chatTexts = {
  title: "Czat",
  description: "Pytania o dane gospodarstwa. Rozmowa zostaje tylko w tej karcie przeglądarki.",
  questionLabel: "Pytanie",
  questionNote: "Enter wysyła, Shift+Enter dodaje nową linię.",
  send: "Wyślij",
  sending: "Wysyłanie…",
  abort: "Przerwij",
  newConversation: "Nowa rozmowa",
  conversationName: "Rozmowa",
  emptyTitle: "Zapytaj o swoje dane",
  emptyDescription:
    "Czat liczy z tych samych danych co raporty i pokazuje zapytania, z których policzył odpowiedź. Na przykład:",
  howCounted: "Jak policzono",
  queryName: (index: number) => `Zapytanie ${index}`,
  queryFailed: "Zapytanie się nie udało, model je poprawił albo pominął:",
  noRows: "Zapytanie nie zwróciło wierszy.",
  truncated: (count: number) => `Wynik ma więcej wierszy; pokazano: ${count}.`,
  totalsName: "Sumy miesięcy",
  totalsColumns: {
    month: "Miesiąc",
    currency: "Waluta",
    view: "Ujęcie",
    income: "Przychody",
    expense: "Wydatki",
    net: "Wynik",
    approved: "Zatwierdzone",
  },
  approvedOf: (approved: number, total: number) => `${approved} z ${total}`,
  /** The row of the totals of a range of months, per view and currency. */
  totalsRangeRow: "Razem",
  showSql: "Pokaż SQL",
  hideSql: "Ukryj SQL",
  /** Above a table of "Jak policzono" wider than its box. */
  tableScrolls: "Tabela jest szersza niż ekran — przesuń ją w bok, by zobaczyć resztę kolumn.",
  /** The warning under an answer whose amounts are not in its results. */
  amountMismatch: "Liczby w odpowiedzi różnią się od wyników:",
  amountMismatchHint: "sprawdź „Jak policzono”.",
  sessionExpired: "Sesja wygasła — zaloguj się ponownie",
  signIn: "Zaloguj się",
  notConfiguredTitle: "Czat nie jest skonfigurowany",
  notConfiguredDescription:
    "Ustaw te zmienne środowiska serwera i uruchom go ponownie, żeby włączyć czat:",
} as const;

/**
 * The Polish headings of the columns of a query result in "Jak policzono":
 * every column of the views of `chat` and the aliases of the examples of the
 * system prompt. A column missing here is shown as the model named it.
 */
export const chatColumnNames: Readonly<Record<string, string>> = {
  id: "ID",
  name: "Nazwa",
  type: "Typ",
  currency: "Waluta",
  reporting_scope: "Zakres",
  person_id: "ID osoby",
  person_name: "Osoba",
  person: "Osoba",
  parent_id: "ID nadrzędnej",
  path: "Ścieżka",
  kind: "Rodzaj",
  selectable: "Do wyboru",
  is_refunds: "Zwroty",
  account_id: "ID konta",
  account_name: "Konto",
  account: "Konto",
  booking_date: "Data księgowania",
  operation_date: "Data operacji",
  month: "Miesiąc",
  amount_minor: "Kwota",
  description: "Opis",
  effective_scope: "Zakres",
  effective_person_id: "ID osoby",
  effective_person_name: "Osoba",
  classification_state: "Stan klasyfikacji",
  part_count: "Liczba części",
  has_possible_duplicate: "Możliwy duplikat",
  transaction_id: "ID transakcji",
  category_id: "ID kategorii",
  category_path: "Kategoria",
  category_kind: "Rodzaj kategorii",
  label: "Etykieta",
  label_key: "Klucz etykiety",
  counted_label: "Etykieta w raportach",
  reporting_class: "Klasa",
  approved: "Zatwierdzona",
  transaction_approved: "Transakcja zatwierdzona",
  income_minor: "Przychody",
  expense_minor: "Wydatki",
  refunds_income_minor: "Zwroty",
  business_tax_minor: "Podatek firmowy",
  savings_investment_minor: "Oszczędności i inwestycje",
  view: "Ujęcie",
  root_id: "ID kategorii głównej",
  root_name: "Kategoria główna",
  transaction_count: "Transakcje",
  approved_count: "Zatwierdzone",
  needs_review_count: "Do przeglądu",
  unclassified_count: "Niesklasyfikowane",
  pending_amount_minor: "Kwota niezatwierdzonych",
};

/** Example questions of an empty conversation; one of them asks about people. */
export const chatExampleQuestions: readonly string[] = [
  "Ile wydaliśmy w marcu 2026?",
  "Na co poszło najwięcej pieniędzy w tym roku?",
  "Ile wydała każda osoba w ostatnim miesiącu?",
];

/** What a question waits for while its answer comes: "Czekam w kolejce (2)", "Liczę". */
export function chatProgressText(progress: ChatProgress): string {
  switch (progress.kind) {
    case "sending":
      return "Wysyłam pytanie";
    case "accepted":
      return "Pytanie przyjęte";
    case "queued":
      return `Czekam w kolejce (${progress.position})`;
    case "busy":
      return "Model zajęty w tle — czekam, aż skończy";
    case "model":
      return "Model pisze zapytanie";
    case "query":
    case "totals":
      return "Liczę";
    case "answer":
      return "Model pisze odpowiedź";
    case "check":
      return "Sprawdzam kwoty i waluty odpowiedzi";
  }
}

/** Why a question got no answer, or not all of it. */
export const chatProblemTexts: Record<ChatTurnProblem, string> = {
  "not-configured":
    "Czat nie jest skonfigurowany: brakuje ustawień modelu albo bazy danych czatu.",
  "chat-role-missing":
    "Czat nie może odczytać danych: rola bazy danych czatu nie istnieje, nie przyjmuje hasła albo nie ma dostępu do widoków czatu. Trzeba ją ustawić poleceniem „npm run db:chat-role”.",
  "chat-role-unsafe":
    "Czat jest wyłączony: rola bazy danych czatu ma więcej uprawnień, niż powinna.",
  "model-not-local":
    "Czat jest wyłączony: model nie działa w sieci domowej, a dane nie mogą jej opuścić.",
  "model-cloud-tag":
    "Czat jest wyłączony: wybrany model działa w chmurze Ollama, a dane nie mogą opuścić sieci domowej.",
  "model-unavailable":
    "Model niedostępny: nie odpowiada albo nie można się z nim połączyć. Spróbuj ponownie później.",
  "model-auth": "Model odrzucił klucz dostępu. Trzeba sprawdzić ustawienie klucza.",
  "out-of-credits": "Skończyły się tokeny lub środki u dostawcy modelu.",
  "time-limit": "Odpowiedź trwała zbyt długo i została przerwana. Spróbuj zadać prostsze pytanie.",
  failed: "Nie udało się odpowiedzieć na pytanie. Spróbuj ponownie.",
  "session-expired": "Sesja wygasła — zaloguj się ponownie",
  aborted: "Przerwano odpowiedź.",
};


/** "2 transakcje": how many transactions a proposal holds. */
export function proposalItemCountText(count: number): string {
  return pluralForm(count, "transakcja", "transakcje", "transakcji");
}

/** "zawiera 2 zatwierdzone": how many items of a proposal were approved when it was made. */
export function proposalApprovedText(count: number): string {
  return `zawiera ${pluralForm(count, "zatwierdzoną", "zatwierdzone", "zatwierdzonych")}`;
}

/** The texts of the proposals pages, their decisions, the menu and the marker of a transaction. */
export const proposalTexts = {
  title: "Propozycje",
  description:
    "Propozycje kategorii z czatu. Każdą zatwierdzasz albo odrzucasz w całości; do tego czasu nic się nie zmienia.",
  itemTitle: "Propozycja",
  backToList: "← Propozycje",
  filterName: "Które propozycje",
  filterOpen: "Otwarte",
  filterFinished: "Zakończone",
  listName: "Propozycje",
  emptyTitle: "Brak propozycji — poproś czat o propozycję kategorii",
  emptyDescription:
    "Czat zapisuje tu propozycje kategorii dla grup transakcji, na przykład: „zaproponuj kategorię dla niesklasyfikowanych transakcji z marca”.",
  openChat: "Otwórz czat",
  emptyFinishedTitle: "Brak zakończonych propozycji",
  emptyFinishedDescription:
    "Tu pojawią się propozycje zatwierdzone, odrzucone i zastąpione nowszymi.",
  olderFinishedHidden: "Pokazano tylko najnowsze zakończone propozycje; starszych tu nie widać.",
  columns: {
    created: "Utworzona",
    category: "Kategoria",
    items: "Transakcje",
    total: "Suma",
    status: "Stan",
  },
  loading: "Ładowanie propozycji",
  loadingOne: "Ładowanie propozycji",
  summaryName: "Podsumowanie propozycji",
  fields: {
    category: "Proponowana kategoria",
    label: "Etykieta",
    created: "Utworzona",
    decided: "Decyzja",
    items: "Transakcje",
    total: "Suma",
    model: "Model",
  },
  noLabel: "—",
  staleItemsTitle: "Propozycja jest nieaktualna",
  staleItemsDescription:
    "Transakcje oznaczone jako zmienione zmieniły się od utworzenia propozycji. Odśwież ją, żeby zobaczyć ją na aktualnych danych, albo usuń.",
  staleCategoryTitle: "Kategoria się zmieniła: nie przyjmuje już tej propozycji",
  staleCategoryDescription:
    "Kategoria ma teraz podkategorie albo zmieniono jej etykiety. Takiej propozycji nie można zatwierdzić ani odświeżyć — usuń ją albo odrzuć.",
  appliedHistory: "Zobacz wpisy w historii zmian",
  supersededBy: "Zastąpiona nowszą propozycją",
  openNewer: "Otwórz nowszą propozycję",
  decisionTitle: "Decyzja",
  decisionDescription: (count: number) =>
    `Zatwierdzenie zapisze proponowaną kategorię i klasę naraz dla wszystkich (${proposalItemCountText(count)}) albo dla żadnej. Odrzucenie niczego nie zmienia.`,
  staleDecisionDescription:
    "Odświeżenie tworzy nową propozycję z tymi samymi transakcjami na ich aktualnych danych; ta zostaje zastąpiona. Usunięcie niczego nie zmienia w transakcjach.",
  staleCategoryDecisionDescription:
    "Usunięcie i odrzucenie niczego nie zmieniają w transakcjach.",
  confirmApproved: (count: number) =>
    `Tak, zmień także ${pluralForm(count, "zatwierdzoną transakcję", "zatwierdzone transakcje", "zatwierdzonych transakcji")}`,
  confirmApprovedNote:
    "Te transakcje mają już zatwierdzoną kategorię. Po zatwierdzeniu propozycji dostaną proponowaną kategorię i klasę.",
  apply: "Zatwierdź",
  applying: "Zatwierdzanie…",
  reject: "Odrzuć",
  rejecting: "Odrzucanie…",
  /** The toast of an apply that went through. */
  appliedAnswer: "Propozycja została zatwierdzona.",
  /** The toast of a reject that went through. */
  rejectedAnswer: "Propozycja została odrzucona.",
  refresh: "Odśwież",
  refreshing: "Odświeżanie…",
  remove: "Usuń",
  removing: "Usuwanie…",
  itemsTitle: "Transakcje propozycji",
  itemsName: "Transakcje propozycji",
  itemsDescription:
    "Przy każdej transakcji kategoria i klasa, które ma teraz, a po strzałce te, które zapisze zatwierdzenie.",
  itemsEmpty: "Transakcje tej propozycji zostały usunięte.",
  itemColumns: {
    date: "Data",
    description: "Opis",
    account: "Konto",
    amount: "Kwota",
    state: "Stan",
    category: "Kategoria",
    reportingClass: "Klasa",
  },
  noDescription: "Bez opisu",
  noCategory: "—",
  split: (count: number) => `Podzielona (${count})`,
  changed: "zmieniona",
  arrow: "→",
  /** What a screen reader hears in place of the arrow. */
  arrowName: "zmieni się na",
  openCount: (count: number) => `, otwarte: ${count}`,
  chatApproved: "Zatwierdzono z propozycji czatu",
  chatApprovedLink: "Zobacz propozycję",
} as const;

/** The card of a proposal the chat stored, under its answer. */
export const proposalCardTexts = {
  title: "Propozycja zapisana",
  items: proposalItemCountText,
  approved: (count: number) => `Już zatwierdzone: ${count}`,
  skippedSplit: (count: number) => `Pominięte, bo podzielone na części: ${count}`,
  skippedUnchanged: (count: number) => `Pominięte, bo już są w tej kategorii: ${count}`,
  note: "Nic się nie zmieni, dopóki nie zatwierdzisz propozycji.",
  link: "Zobacz i zatwierdź",
} as const;

/** The 404 of the page of a proposal: a malformed or unknown ID, or a deleted proposal. */
export const proposalNotFoundTexts = {
  title: "Nie ma takiej propozycji",
  description:
    "Propozycja nie istnieje albo została usunięta. Link może być też niepełny.",
  back: "Wróć do listy propozycji",
} as const;

/** "1 reguła", "2 reguły", "5 reguł". */
export function ruleCountName(count: number): string {
  return pluralForm(count, "reguła", "reguły", "reguł");
}

/**
 * Why a category that rules suggest cannot be deleted: "Kategorię wskazują 2
 * reguły, więc nie można jej usunąć. Najpierw usuń te reguły."
 */
export function categoryHasRulesText(rules: number): string {
  const verb = polishPlural.select(rules) === "few" ? "wskazują" : "wskazuje";
  return `Kategorię ${verb} ${ruleCountName(rules)}, więc nie można jej usunąć. Najpierw usuń te reguły.`;
}

/** The link from the refusal to delete a category to the list of its rules. */
export const categoryRulesLinkName = "Pokaż reguły";

/** What a classification rule matches. */
export const ruleKindNames: Record<EnumValue<typeof classificationRuleKind>, string> = {
  description_pattern: "Wzorzec opisu",
  counterparty_exact: "Dokładny kontrahent",
};

/** Where a classification rule came from. */
export const ruleOriginNames: Record<EnumValue<typeof classificationRuleOrigin>, string> = {
  manual: "dodana ręcznie",
  transaction: "z transakcji",
  history_proposal: "z propozycji z historii",
  legacy: "ze starej wersji",
};

/** How the form of a rule says what it matches. */
export const rulePatternModeNames: Record<RuleMode, string> = {
  contains: "opis zawiera",
  equals: "opis jest równy",
  regex: "wyrażenie regularne (zaawansowane)",
  counterparty: "kontrahent jest równy",
};

/**
 * What a rule matches, in words: "opis zawiera „Sklep 1”", "opis jest równy
 * „Sklep 1”", "wyrażenie ^sklep \d+", "kontrahent jest równy „Sklep 1”".
 */
export function ruleMatchText(match: RuleMatch): string {
  switch (match.mode) {
    case "contains":
      return `opis zawiera „${match.text}”`;
    case "equals":
      return `opis jest równy „${match.text}”`;
    case "regex":
      return `wyrażenie ${match.text}`;
    case "counterparty":
      return `kontrahent jest równy „${match.text}”`;
  }
}

/** A rule as the history names it: what it matches → its category (label). */
export function ruleSubjectText(
  match: RuleMatch,
  categoryName: string,
  label: string | null,
): string {
  return `${ruleMatchText(match)} → ${categoryName}${label === null ? "" : ` (${label})`}`;
}

/** Why a rule is marked "Do poprawy": its target no longer fits its category. */
export const ruleProblemNames: Record<RuleProblem, string> = {
  "category-not-selectable": "Kategoria ma teraz podkategorie. Wybierz jedną z nich.",
  "label-missing": "Kategoria ma teraz etykiety, a reguła nie ma etykiety.",
  "label-not-allowed": "Kategoria nie ma już etykiet, a reguła ma etykietę.",
};

/** The mark of a rule whose target no longer fits its category. */
export const ruleProblemBadgeName = "Do poprawy";

/** The direction a rule is narrowed to, or any. */
export function ruleDirectionText(direction: EnumValue<typeof fixedPlanDirection> | null): string {
  return direction === null ? "dowolny" : fixedPlanDirectionNames[direction];
}

/** The rules page: its list, filters, empty states and the delete card. */
export const rulesPageTexts = {
  title: "Reguły",
  description:
    "Reguły podpowiadają kategorię, etykietę i klasę transakcjom, których opis pasuje do wzorca.",
  add: "Dodaj regułę",
  listName: "Reguły",
  columns: {
    match: "Co dopasowuje",
    target: "Cel",
    narrowing: "Zawężenia",
    priority: "Priorytet",
    usage: "Użycia",
    lastUsed: "Ostatnie użycie",
    actions: "Działania",
  },
  noNarrowing: "brak",
  direction: (name: string) => `kierunek: ${name}`,
  account: (name: string) => `konto: ${name}`,
  neverUsed: "nigdy",
  /** Followed by ":" and the origin of a rule as its term. */
  originName: "Pochodzenie",
  emptyTitle: "Nie ma jeszcze reguł",
  emptyDescription:
    "Reguła podpowie kategorię transakcjom, których opis pasuje do wzorca. Przed zapisem zobaczysz, które transakcje dopasuje.",
  emptyFilteredTitle: "Żadna reguła nie pasuje do filtra",
  emptyFilteredDescription: "Pokaż wszystkie reguły, żeby zobaczyć pozostałe.",
  problemFilter: "Tylko reguły do poprawy",
  categoryFilter: (name: string) => `Reguły kategorii: ${name}`,
  missingCategoryFilter: "Reguły kategorii, której już nie ma",
  showAll: "Pokaż wszystkie reguły",
  delete: "Usuń",
  deleteName: (match: string) => `Usuń regułę: ${match}`,
  deleteConfirm:
    "Reguła przestanie podpowiadać. Zatwierdzone transakcje zostaną bez zmian, a wpis zostanie w historii.",
  deleteConfirmButton: "Usuń regułę",
  cancel: "Anuluj",
  deleted: "Reguła została usunięta.",
  alreadyDeleted: "Reguła była już usunięta.",
  notFound: "Nie ma takiej reguły. Odśwież stronę.",
} as const;

/** The form of a new rule and the preview of what it would match. */
export const ruleFormTexts = {
  title: "Nowa reguła",
  description:
    "Wpisz, co ma być w opisie transakcji, i wybierz cel. Sprawdź dopasowania przed zapisem.",
  back: "Wróć do reguł",
  mode: "Sposób",
  text: "Tekst",
  textNote: {
    contains: "Wielkość liter i odstępy nie mają znaczenia.",
    equals: "Cały opis musi być taki sam. Wielkość liter i odstępy nie mają znaczenia.",
    regex: "Wyrażenie regularne JavaScript, bez rozróżniania wielkości liter.",
    counterparty:
      "Cała nazwa kontrahenta, jak podaje ją bank, musi być taka sama. Wielkość liter i odstępy nie mają znaczenia.",
  },
  category: "Kategoria",
  chooseCategory: "Wybierz kategorię",
  label: "Etykieta",
  reportingClass: "Klasa raportowania",
  priority: "Priorytet",
  priorityNote: "Od 0 do 10 000. Przy dwóch pasujących regułach wygrywa ta z niższą liczbą.",
  direction: "Kierunek",
  directionOptions: { any: "Dowolny", expense: "Wydatek", income: "Wpływ" },
  account: "Konto",
  anyAccount: "Dowolne",
  narrowing: "Zawężenia",
  preview: "Sprawdź dopasowania",
  save: "Zapisz regułę",
  saved: "Reguła została zapisana.",
} as const;

/**
 * A rule made from an approved transaction ("Zapamiętaj jako regułę"): the
 * link on its details, the form filled from it, what the rule would cover
 * besides it, and the result after the save.
 */
export const ruleFromTransactionTexts = {
  link: "Zapamiętaj jako regułę",
  filled: "Formularz wypełniony z zatwierdzonej transakcji.",
  unavailable:
    "Nie można wypełnić formularza z tej transakcji: nie ma jej albo nie jest zatwierdzona z jedną częścią i opisem. Wypełnij formularz ręcznie.",
  others: (count: number, unclassified: number) =>
    `Obejmie jeszcze ${transactionCountName(count)}, w tym ${unclassified} bez części.`,
  otherTarget: (count: number) => `Zatwierdzone z innym celem: ${count}.`,
  otherTargetNote:
    "Te transakcje mają już inną kategorię, etykietę albo klasę. Reguła ich nie zmieni, bo podpowiada tylko transakcjom bez części, ale sprawdź, czy jej cel jest właściwy.",
  saved: (created: number, conflicts: number) =>
    `Zapisano regułę, nowe podpowiedzi: ${created}${conflicts > 0 ? `, sprzeczne reguły: ${conflicts}` : ""}.`,
  savedFailed:
    "Zapisano regułę, ale podpowiedzi nie udało się policzyć. Użyj „Zastosuj reguły” na stronie reguł.",
  showSuggestions: "Pokaż transakcje z podpowiedzią",
  backToTransaction: "Wróć do transakcji",
  rules: "Przejdź do reguł",
} as const;

/**
 * The proposals of rules out of the approved history: the link on the rules
 * page, their page with each proposal, its decisions and its empty state.
 */
export const ruleProposalTexts = {
  title: "Propozycje z historii",
  description:
    "Opisy zatwierdzone co najmniej dwa razy z jednym celem i nigdy z innym. Przyjęta propozycja staje się regułą „opis jest równy” i od razu daje podpowiedzi.",
  back: "Wróć do reguł",
  link: (count: number) => `Propozycje z historii (${count})`,
  listName: "Propozycje reguł",
  columns: {
    match: "Reguła",
    target: "Cel",
    history: "Z historii",
    actions: "Działania",
  },
  approved: (count: number) => `zatwierdzony ${count} ${count === 1 ? "raz" : "razy"}`,
  covers: (count: number) => `obejmie ${count} bez kategorii`,
  accept: "Utwórz regułę",
  acceptName: (match: string) => `Utwórz regułę: ${match}`,
  dismiss: "Odrzuć",
  dismissName: (match: string) => `Odrzuć propozycję: ${match}`,
  emptyTitle: "Brak propozycji",
  emptyDescription: "W historii nie ma opisów zatwierdzonych co najmniej dwa razy tak samo.",
  accepted: (created: number, conflicts: number) =>
    `Utworzono regułę, nowe podpowiedzi: ${created}${conflicts > 0 ? `, sprzeczne reguły: ${conflicts}` : ""}.`,
  acceptedFailed:
    "Utworzono regułę, ale podpowiedzi nie udało się policzyć. Użyj „Zastosuj reguły” na stronie reguł.",
  notFound: "Tej propozycji już nie ma. Odśwież stronę.",
  targetChanged: "Cel propozycji nie nadaje się już na regułę. Odśwież stronę.",
} as const;

/** Why the form of a rule was refused, next to the field it concerns. */
export const ruleFormErrors = {
  form: "Popraw zaznaczone pola.",
  textEmpty: "Wpisz tekst.",
  textTooLong: "Wzorzec może mieć najwyżej 256 znaków.",
  counterpartyTooLong: "Nazwa kontrahenta może mieć najwyżej 200 znaków.",
  invalid: "Wyrażenie ma błędną składnię. Sprawdź nawiasy i znaki specjalne.",
  unsafe:
    "Wyrażenie mogłoby działać bardzo długo: ma odwołanie wsteczne, spojrzenie wstecz, powtórzoną grupę z powtórzeniem w środku albo więcej niż jedno „.*” lub „.+”. Uprość je.",
  categoryRequired: "Wybierz kategorię.",
  categoryNotFound: "Tej kategorii już nie ma. Wybierz inną.",
  categoryNotSelectable: "Ta kategoria ma podkategorie. Wybierz jedną z nich.",
  labelRequired: "Ta kategoria wymaga etykiety.",
  labelTooLong: "Etykieta może mieć najwyżej 200 znaków.",
  priority: "Wpisz liczbę całkowitą od 0 do 10 000.",
  accountNotFound: "Tego konta już nie ma. Wybierz inne.",
} as const;

/** The preview of what a rule would match, under its form. */
export const rulePreviewTexts = {
  title: "Dopasowania",
  matched: (count: number) => `Pasuje: ${transactionCountName(count)}`,
  unclassified: "Bez kategorii",
  needsReview: "Do sprawdzenia",
  approved: "Zatwierdzone",
  approvedSameTarget: "Zatwierdzone z tym samym celem",
  approvedOtherTarget: "Zatwierdzone z innym celem",
  sample: (count: number) => `Najnowsze dopasowane (${count})`,
  none: "Wzorzec nie pasuje do żadnej transakcji.",
  noneNote: "Regułę można zapisać i tak: podpowie kategorię transakcjom, które przyjdą później.",
  note: "To tylko podgląd: nic nie zostało zapisane.",
  noDescription: "Bez opisu",
  noCategory: "—",
  split: (count: number) => `Podzielona (${count})`,
  columns: {
    date: "Data",
    description: "Opis",
    amount: "Kwota",
    state: "Stan",
    category: "Obecna kategoria",
  },
} as const;

/** Where a suggestion of a category comes from. */
export const categorySuggestionSourceNames: Record<
  (typeof categorySuggestionSource.enumValues)[number],
  string
> = {
  counterparty_rule: "reguła kontrahenta",
  description_rule: "reguła opisu",
  exact_history: "identyczny opis w historii",
  similar_history: "podobny opis w historii",
  model: "model",
};

/** What became of a suggestion of a category. */
export const categorySuggestionStatusNames: Record<
  (typeof categorySuggestionStatus.enumValues)[number],
  string
> = {
  pending: "czeka",
  conflict: "sprzeczne reguły",
  approved: "zatwierdzona",
  rejected: "odrzucona",
  overridden: "zastąpiona decyzją",
  superseded: "zastąpiona lepszą",
  withdrawn: "wycofana",
};

/** The note of a history entry of an approval taken from a suggestion. */
export function approvedFromSuggestionText(
  source: (typeof categorySuggestionSource.enumValues)[number],
): string {
  return `z podpowiedzi: ${categorySuggestionSourceNames[source]}`;
}

/** The choice of the transaction list by the current suggestion. */
export const suggestionFilterNames: Record<SuggestionFilter, string> = {
  pending: "Jest podpowiedź",
  conflict: "Sprzeczne reguły",
};

/** The card of the current suggestion on the details of a transaction, and its mark in the list. */
export const categorySuggestionTexts = {
  title: "Podpowiedź",
  filter: "Podpowiedź",
  filterAny: "Wszystkie",
  fromRule: (match: string, priority: number) =>
    `Podpowiedź z reguły: ${match} (priorytet ${priority})`,
  fromRules: (count: number) => `Podpowiedź z reguł (${count}), z tym samym celem:`,
  fromSource: (source: string) => `Podpowiedź: ${source}`,
  fromExactHistory: (agreeing: number, total: number) =>
    `Podpowiedź z historii: identyczny opis (${agreeing} z ${total})`,
  exactHistoryNote: (agreeing: number, total: number) =>
    total === 1
      ? "Jedna zatwierdzona transakcja o tym samym opisie ma ten cel."
      : `Ten cel ma ${agreeing} z ${total} zatwierdzonych transakcji o tym samym opisie.`,
  fromModel: (bps: number, reason: string | null) =>
    `Podpowiedź z modelu (ocena ${Math.floor(bps / 100)}\u00a0%)${reason === null ? "" : `: ${reason}`}`,
  fromSimilarHistory: (bps: number) =>
    `Podpowiedź z historii: podobny opis (ocena dopasowania ${Math.floor(bps / 100)}\u00a0%)`,
  similarHistoryNote:
    "Ocena mówi, jak bardzo słowa opisu pokrywają się ze słowami zatwierdzonej transakcji o tym celu. To nie jest prawdopodobieństwo trafności.",
  rule: (match: string, priority: number) => `${match} (priorytet ${priority})`,
  ruleDeleted: "reguła została usunięta",
  target: "Cel",
  rulesLink: "Zobacz reguły",
  approve: "Zatwierdź podpowiedź",
  reject: "Odrzuć",
  conflictTitle: "Sprzeczne reguły — wybierz kategorię ręcznie",
  conflictDescription:
    "Pasuje kilka reguł o tym samym priorytecie, a każda wskazuje inny cel. Wybierz kategorię w formularzu poniżej albo popraw reguły.",
  approved: "Zatwierdzono podpowiedź.",
  rejected: "Podpowiedź odrzucona. Ta sama podpowiedź już nie wróci.",
  listMark: (path: string, label: string | null) =>
    `Podpowiedź: ${path}${label === null ? "" : ` (${label})`}`,
  listConflict: "Sprzeczne reguły",
  listSource: (source: string) => `Źródło: ${source}`,
  /** While the app asks the local model about the transaction right after a write. */
  modelPending: "Model lokalny szuka kategorii…",
  /** For a while after that question got no answer. */
  modelFailed:
    "Model lokalny nie odpowiedział. Zapyta ponownie przy najbliższym automatycznym pobieraniu z banków (8:00, 15:30, 23:00).",
} as const;

/** Why a decision about a suggestion was refused, next to its card. */
export const categorySuggestionErrors = {
  stale:
    "Transakcja albo podpowiedź zmieniła się od otwarcia strony. Odśwież stronę i sprawdź podpowiedź.",
  notFound: "Tej podpowiedzi już nie ma. Odśwież stronę.",
  notPending: "Ta podpowiedź jest już rozstrzygnięta. Odśwież stronę.",
  targetChanged:
    "Podpowiedź zmieniła się od wczytania listy. Sprawdź nową podpowiedź i zatwierdź ją jeszcze raz.",
  categoryChanged:
    "Kategoria podpowiedzi zmieniła się i nie przyjmuje już jej celu. Wybierz kategorię ręcznie.",
} as const;

/**
 * The approval of a transaction or of its suggestion straight from a row of
 * the transaction list, and the notice above the list after it. A row is
 * named by its description (or `noDescription`) and its date, like its
 * checkbox, so two rows with one description still differ.
 */
/**
 * The manual approval of a category for the whole amount, on the details of a
 * transaction and in the sheet of the list (`category-approval-form.tsx`).
 */
export const categoryApprovalFormTexts = {
  /** The label of a submit while its action runs. */
  pending: "Zatwierdzanie…",
  category: "Kategoria",
  chooseCategory: "Wybierz kategorię",
  label: "Etykieta",
  reportingClass: "Klasa",
  submit: "Zatwierdź kategorię",
} as const;

export const quickApprovalTexts = {
  noDescription: "Bez opisu",
  /** `date` is already written as the page shows a date. */
  rowName: (description: string | null, date: string) =>
    `${description ?? "Bez opisu"} (${date})`,
  /** The category of a suggestion with its label. */
  target: (path: string, label: string | null) =>
    `${path}${label === null ? "" : ` (${label})`}`,
  /** The class and the source of a suggestion, under its target. */
  suggestionDetails: (reportingClass: string, source: string) => `${reportingClass} · ${source}`,
  approveSuggestion: "Zatwierdź podpowiedź",
  approveSuggestionName: (rowName: string, target: string) =>
    `Zatwierdź podpowiedź: ${rowName} → ${target}`,
  approved: (rowName: string) => `Zatwierdzono: ${rowName}`,
  /** The name of the list of the rows, which takes the focus when no row is left to move to. */
  listName: "Transakcje",
  /** The button of a row that opens the sheet of the manual approval. */
  approve: "Zatwierdź",
  approveName: (rowName: string) => `Zatwierdź: ${rowName}`,
  sheetTitle: "Zatwierdź transakcję",
  sheetDescription: "Zatwierdź podpowiedź albo wybierz kategorię, etykietę i klasę.",
  /** The summary of the transaction at the top of the sheet. */
  summaryName: "Transakcja",
  summaryDescription: "Opis",
  summaryDate: "Data",
  summaryAccount: "Konto",
  summaryAmount: "Kwota",
  suggestionHeading: "Podpowiedź",
  manualHeading: "Wybierz kategorię",
} as const;

/**
 * The line about the local model on the rules page: off, set up wrong (the
 * variables only, never the address), or when it last answered and how many
 * transactions wait for it.
 */
export const modelStatusTexts = {
  name: "Model lokalny",
  off: "Model: wyłączony",
  misconfigured: (variables: readonly string[]) =>
    `Model: źle ustawiony, sprawdź zmienne ${variables.join(", ")}`,
  lastAnswer: "Ostatnia odpowiedź modelu:",
  neverAnswered: "Model jeszcze nie odpowiadał",
  waiting: (count: number) => waitingTransactionsText(count),
  note: "Model podpowiada od razu po dodaniu transakcji (najwyżej 3 naraz) i przy automatycznym pobieraniu z banków, gdy reguły i historia nic nie znalazły.",
} as const;

/**
 * How many transactions wait, the verb agreeing with the number: "czeka 1
 * transakcja", "czekają 3 transakcje", "czeka 5 transakcji", with `adverb`
 * after the verb when given ("czeka jeszcze 5 transakcji").
 */
function waitingTransactionsText(count: number, adverb?: string): string {
  const verb = polishPlural.select(count) === "few" ? "czekają" : "czeka";
  const transactions = pluralForm(count, "transakcja", "transakcje", "transakcji");
  return adverb === undefined ? `${verb} ${transactions}` : `${verb} ${adverb} ${transactions}`;
}

/**
 * What the category tree says after a change of the categories (one added,
 * edited, moved to another place, merged or deleted), which counts the
 * suggestions of the rules and the history again and lets the local model be
 * asked again about the transactions it found no category for: a few at once,
 * the others by the scheduler.
 */
export const categorySuggestionsTexts = {
  // The new ones always, the others only when there are some.
  counted: (counts: { created: number; replaced: number; conflicts: number; withdrawn: number }) =>
    `Podpowiedzi policzone od nowa po zmianie kategorii: ${[
      `nowe ${counts.created}`,
      counts.replaced > 0 ? `zmienione: ${counts.replaced}` : null,
      counts.conflicts > 0 ? `sprzeczne reguły: ${counts.conflicts}` : null,
      counts.withdrawn > 0 ? `wycofane: ${counts.withdrawn}` : null,
    ]
      .filter((part) => part !== null)
      .join(", ")}.`,
  // The transactions sent to the model just now.
  modelNow: (queued: number) => `Do modelu lokalnego wysłano teraz: ${queued}.`,
  // The others, which the scheduler asks about.
  model: (waiting: number) =>
    `Na model lokalny ${waitingTransactionsText(waiting, "jeszcze")} — zapyta przy najbliższym automatycznym pobieraniu z banków.`,
  failed:
    "Kategorie zapisane, ale podpowiedzi nie udało się policzyć. Użyj „Zastosuj reguły” na stronie reguł.",
  showSuggestions: "Pokaż transakcje z podpowiedzią",
  showConflicts: "Pokaż transakcje ze sprzecznymi regułami",
  rules: "Przejdź do reguł",
} as const;

/** The button "Zastosuj reguły" of the rules page and what a run did, in words. */
export const applyRulesTexts = {
  button: "Zastosuj reguły",
  description:
    "Policz podpowiedzi dla transakcji bez kategorii. Podpowiedź niczego nie zatwierdza i nie zmienia sum.",
  failedAfterRule: "Reguła zapisana, podpowiedzi nie udało się policzyć. Użyj „Zastosuj reguły”.",
  failed: "Nie udało się policzyć podpowiedzi. Spróbuj ponownie.",
  summary: (summary: ApplySuggestionsSummary): string => {
    const parts = [
      summary.created > 0 ? `nowe podpowiedzi: ${summary.created}` : null,
      summary.replaced > 0 ? `zmienione: ${summary.replaced}` : null,
      summary.conflicts > 0 ? `sprzeczne reguły: ${summary.conflicts}` : null,
      summary.withdrawn + summary.overridden > 0
        ? `wycofane: ${summary.withdrawn + summary.overridden}`
        : null,
      summary.refreshed + summary.unchanged > 0
        ? `bez zmian: ${summary.refreshed + summary.unchanged}`
        : null,
      summary.skippedChanged > 0
        ? `pominięte, bo transakcja zmieniła się w trakcie: ${summary.skippedChanged}`
        : null,
    ].filter((part) => part !== null);
    return parts.length === 0
      ? "Reguły zastosowane. Żadna transakcja bez kategorii nie pasuje do reguł."
      : `Reguły zastosowane. ${parts.join(", ").replace(/^./, (first) => first.toUpperCase())}.`;
  },
} as const;

/** "1 podpowiedź", "3 podpowiedzi", "5 podpowiedzi": the count with its noun, as an object. */
export function suggestionCountName(count: number): string {
  return `${count} ${polishPlural.select(count) === "one" ? "podpowiedź" : "podpowiedzi"}`;
}

/**
 * The decision about the suggestions of many transactions at once: the
 * buttons of the bar of the list, the confirmation page, its refusals and the
 * notice of the list after it.
 */
export const bulkSuggestionTexts = {
  approveLink: "Zatwierdź podpowiedzi",
  rejectLink: "Odrzuć podpowiedzi",
  title: {
    approve: "Zatwierdzenie podpowiedzi",
    reject: "Odrzucenie podpowiedzi",
  },
  fallbackTitle: "Podpowiedzi do decyzji",
  description: {
    approve: "Sprawdź cele podpowiedzi i potwierdź. Każda transakcja dostanie zatwierdzoną kategorię na całą kwotę.",
    reject: "Sprawdź podpowiedzi i potwierdź. Odrzucone podpowiedzi nie wrócą, a transakcje zostaną bez kategorii.",
  },
  back: "← Transakcje",
  chosen: (count: number) => `Wybrano ${transactionCountName(count)} z podpowiedzią`,
  effect: {
    approve:
      "Zatwierdzone transakcje wejdą do sum miesięcy. Historia zmian zapisze każdą z nich, razem jako jedną partię.",
    reject:
      "Sumy miesięcy się nie zmienią. Te same podpowiedzi nie wrócą przy następnym „Zastosuj reguły”.",
  },
  targets: "Cele podpowiedzi",
  formName: {
    approve: "Zatwierdzenie podpowiedzi",
    reject: "Odrzucenie podpowiedzi",
  },
  submit: {
    approve: (count: number) => `Zatwierdź ${suggestionCountName(count)}`,
    reject: (count: number) => `Odrzuć ${suggestionCountName(count)}`,
  },
  pending: {
    approve: "Zatwierdzanie…",
    reject: "Odrzucanie…",
  },
  cancel: "Anuluj",
  nothingTitle: "Nie ma podpowiedzi do decyzji",
  nothingDescription:
    "Żadna z wybranych transakcji nie ma już podpowiedzi czekającej na decyzję. Zaznacz transakcje na liście z filtrem „Podpowiedź” i wróć tu przyciskiem „Zatwierdź podpowiedzi” albo „Odrzuć podpowiedzi”.",
  nothingBack: "Wróć do listy",
  loading: "Ładowanie podpowiedzi",
  notice: {
    approve: (count: number) => `Zatwierdzono ${suggestionCountName(count)}.`,
    reject: (count: number) => `Odrzucono ${suggestionCountName(count)}. Te same podpowiedzi nie wrócą.`,
  },
} as const;

/** Why a decision about the suggestions of many transactions wrote nothing. */
export const bulkSuggestionErrors = {
  countChanged:
    "Liczba transakcji z podpowiedzią zmieniła się od otwarcia tej strony. Sprawdź nową liczbę i potwierdź jeszcze raz.",
  nothingSelected: "Nie ma podpowiedzi do decyzji.",
  tooMany: "Wybrano więcej transakcji, niż mieści strona listy. Użyj „Wszystkie z filtra”.",
  categoryChanged: (count: number) =>
    `Nic nie zatwierdzono: kategoria nie przyjmuje już celu podpowiedzi (${count}). Odrzuć je albo wybierz kategorię ręcznie w szczegółach transakcji.`,
} as const;

/** The items of "Wymaga uwagi" of the month overview about the suggestions and the rules. */
export const suggestionAttentionTexts = {
  pending: "Podpowiedzi do decyzji",
  pendingLink: "Pokaż podpowiedzi",
  ruleProblems: "Reguły do poprawy",
  ruleProblemsLink: "Pokaż reguły do poprawy",
} as const;

/**
 * The toaster that shows the answer of a save on top of the page
 * (`src/components/ui/sonner.tsx`): the name of its region, which the screen
 * reader hears with its shortcut, and the label of the close button of a toast.
 */
export const toastTexts = {
  region: "Powiadomienia",
  close: "Zamknij powiadomienie",
} as const;

/** The live example toasts of the kitchen sink, with made-up messages. */
export const toastDemoTexts = {
  showError: "Pokaż błąd",
  showStack: "Pokaż trzy",
  longError: "Nie udało się zapisać zmian na koncie 1. Spróbuj ponownie za chwilę.",
  success: "Zapisano zmiany.",
  warning: "Bank 1 prosi o przerwę. Spróbuj za kilka minut.",
  error: "Nie zapisano: kwota musi być większa od zera.",
} as const;

/**
 * The toasts of a save that ends on another page, or on its own page loaded
 * again (a redirect), carried there by a one-shot cookie
 * (`src/lib/redirect-notice.ts`). The notices of a few other flows reuse the
 * texts of their area: the decision about many suggestions
 * (`bulkSuggestionTexts.notice`), an accepted proposal of a rule
 * (`ruleProposalTexts`), a rule whose suggestions failed
 * (`applyRulesTexts.failedAfterRule`), the suggestions after a change of the
 * categories (`categorySuggestionsTexts.failed`) and the return from a bank
 * (`authorizationErrorMessages`).
 */
export const redirectNoticeTexts = {
  accountCreated: (name: string) => `Dodano konto „${name}”.`,
  accountSaved: (name: string) => `Zapisano konto „${name}”.`,
  accountDeleted: (name: string) => `Usunięto konto „${name}”.`,
  accountsMerged: (source: string, target: string) => `Połączono konto „${source}” z „${target}”.`,
  personSaved: (name: string) => `Zapisano osobę „${name}”.`,
  personDeleted: (name: string) => `Usunięto osobę „${name}”.`,
  tagSaved: (name: string) => `Zapisano tag „${name}”.`,
  /** `count` is the number of transactions it was taken off; "z" takes the genitive. */
  tagDeleted: (name: string, count: number) =>
    `Usunięto tag „${name}”${count === 0 ? "" : ` z ${count} transakcji`}.`,
  /** An edit that wrote nothing, since every field stayed the same. */
  unchanged: "Nic się nie zmieniło.",
  labelRenamed: (label: string) => `Zmieniono etykietę na „${label}”.`,
  categorySuggestionsUpdated: "Podpowiedzi zaktualizowane.",
  ruleCreated: "Dodano regułę.",
  fixedItemCreated: (name: string) => `Dodano stałą pozycję „${name}”.`,
  fixedItemDeleted: (name: string) => `Usunięto stałą pozycję „${name}”.`,
  transactionCreated: "Dodano transakcję.",
  transactionDeleted: "Usunięto transakcję.",
  proposalRefreshed: "Odświeżono propozycję.",
  proposalDeleted: "Usunięto propozycję.",
  bankConnected: (bank: string) => `Połączono z bankiem „${bank}”.`,
  bankDisconnected: (bank: string) => `Usunięto połączenie z bankiem „${bank}”.`,
  /**
   * What a move to another account did: how many moved, to which account
   * (null for one gone since), and how many were on it already.
   */
  moved: (moved: number, alreadyThere: number, accountName: string | null) => {
    const account = accountName === null ? "" : ` na konto „${accountName}”`;
    const skipped =
      alreadyThere === 0 ? "" : ` Pominięto ${transactionCountName(alreadyThere)} już na tym koncie.`;
    return `Przeniesiono ${transactionCountName(moved)}${account}.${skipped}`;
  },
} as const;
