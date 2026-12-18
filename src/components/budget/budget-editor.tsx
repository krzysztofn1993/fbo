"use client";

// The editing of the plan of a month on the budget page. `BudgetPlanArea`
// holds the plan shown read only (its children) and the buttons that open the
// editor: "Edytuj plan" for a month with a plan, "Zaplanuj" and "Skopiuj z
// <month before>" (when that month has items) for one without. The editor
// keeps a draft in client state: a card per section ("Wpływy", "Wydatki",
// and "Do poprawy" for the items whose category can no longer be planned as
// they are), a row per item (category, label in a labeled category, amount,
// reporting class, note), the plan of each section summed while typing, "Dodaj
// pozycję" in a section, and "Zapisz plan", which sends the whole draft at
// once, or "Anuluj". The occurrences of fixed items are no part of the draft:
// a section with them shows their sum read only, and the plan with them. Copying the month before only fills the draft: nothing is
// saved before "Zapisz plan".
//
// Above the plan, the pool of the month ("Pula", `budget-pool.tsx`): from the
// plan saved, and in the editor worked out again from the draft while typing,
// from the same sums as the sections (the items to fix count in none, an
// amount that cannot be read as 0) and the fixed items. In the editor it sits
// before the form of the draft and keeps the balance forms of its rows: a
// balance saved there refreshes the page, which keeps the draft, and the pool
// follows the new balances.
//
// A refused save keeps the draft and marks the refused fields; a save from a
// version of the plan another tab has changed since is refused with a message
// (`stale`) and overwrites nothing. A draft with changes asks before the page
// is left (a reload, a closed tab, a link of the app).
//
// The item of a section takes a category of its kind; one to fix takes any
// category that can be planned, or is removed. An amount worked out from
// history keeps its method until the amount is changed, after which the item
// is one typed by hand.
//
// Above the sections, the suggestions from history: a method (median or
// average) and a period (the last 3, 6 or 12 full months), a median of 12
// to start with. Each item of a section shows the suggestion of its line, its
// category and in a labeled category its own label (a label without history
// gets 0), the history minus what the fixed items of the same category and
// label plan in the month, with both numbers, a note when the period has no
// history, and "Zastosuj", which puts it in the draft with its method and
// months; a labeled item without a label yet asks for one instead.
// "Zastosuj do wszystkich" does so for every item with history in the
// period, skips the items without history, without a category, without a
// label and to fix, and then says under the button what it changed, left
// unchanged and skipped (or that the draft has no items), until the next
// click or a change of the method or the period. The rule is the pure
// `apply-suggestions.ts`; this file only renders it. The page reads the 12
// months once; the shorter periods are their end, worked out here, so a
// change of the method or the period keeps the address and the draft. The
// card folds (the key `suggestions`, remembered as the pool, `budget-folds.tsx`):
// folded, it keeps its title, the toggle and the chosen method and period,
// and the suggestions of the items stay in the sections.
//
// `BudgetPlanAreaPreview` shows made-up states in the kitchen sink and never
// submits.

import { CircleAlert, CircleCheck, Copy, Lightbulb, Pencil, Plus, Trash2 } from "lucide-react";
import {
  type FormEvent,
  type ReactNode,
  type Ref,
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import { Amount } from "@/components/amount";
import { FoldRegion, FoldToggle } from "@/components/budget/budget-folds";
import { BudgetPool } from "@/components/budget/budget-pool";
import type { OpeningBalancePreviews } from "@/components/budget/opening-balance-form";
import { keepChoice, Spinner, useFieldIds } from "@/components/form-field";
import { CategoryCombobox } from "@/components/transactions/category-combobox";
import { LabelInput } from "@/components/transactions/label-input";
import {
  FieldError,
  FieldWarning,
  ReportingClassSelect,
} from "@/components/transactions/split-editor";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Term, TermSentence } from "@/components/ui/term";
import {
  applySuggestionLabel,
  budgetEditorTexts,
  budgetItemProblemTexts,
  budgetPlanningMethodText,
  budgetSectionNames,
  budgetSuggestionTexts,
  applyAllReportParts,
  budgetTexts,
  copyPlanFromText,
  planItemName,
  suggestionChoiceParts,
  suggestionMethodNames,
  suggestionPeriodText,
} from "@/i18n/pl";
import { saveBudgetPlanAction } from "@/lib/budget/actions";
import {
  type AppliedSuggestion,
  type ApplyAllReport,
  applyAllOutcome,
  appliedSuggestion,
  rowSuggestion,
  type SuggestionContext,
  type SuggestionRow,
} from "@/lib/budget/apply-suggestions";
import {
  type BudgetPlanActionState,
  budgetPlanFieldMessage,
  initialBudgetPlanActionState,
} from "@/lib/budget/budget-action-state";
import type { BudgetItemProblem, BudgetPlanningMethod } from "@/lib/budget/month-budget";
import { BUDGET_NOTE_MAX_LENGTH, type PlanItemField } from "@/lib/budget/plan-rules";
import { budgetPool } from "@/lib/budget/pool";
import type { CategoryHistory } from "@/lib/budget/suggestion-history";
import {
  type CategorySuggestion,
  DEFAULT_SUGGESTION,
  planningSuggestionMethod,
  SUGGESTION_METHODS,
  SUGGESTION_PERIODS,
  type SuggestionMethod,
  type SuggestionPeriod,
} from "@/lib/budget/suggestions";
import type { OpeningBalancesSummary } from "@/lib/balances/opening-balances";
import type { CategoryApprovalOption } from "@/lib/catalog/category-options";
import type { CategoryId } from "@/lib/ids";
import { AMOUNT_INPUT_MAX_LENGTH, parseAmountInput } from "@/lib/money/parse";
import type { Month } from "@/lib/reporting/month";
import { LABEL_MAX_LENGTH } from "@/lib/transactions/classification-approval";
import type { ReportingClass } from "@/lib/transactions/filters";
import { cn } from "@/lib/utils";

/** Where an item of the draft stands: by the kind of its category, or apart to be fixed. */
export type PlanSection = "income" | "expense" | "toFix";

const SECTIONS: readonly PlanSection[] = ["income", "expense", "toFix"];

/** An item the editor starts from, as the server gives it: the amount already as a field shows it. */
export type PlanSeed = {
  section: PlanSection;
  categoryId: CategoryId | null;
  label: string;
  amount: string;
  reportingClass: ReportingClass;
  planningMethod: BudgetPlanningMethod;
  lookbackMonths: number | null;
  note: string;
  /** For an item to fix: why, and the "Root / Subcategory" of the category it is in now. */
  problem?: { reason: BudgetItemProblem; categoryPath: string | null };
};

/** What the editor of a month needs from the page. */
export type BudgetEditorData = {
  month: Month;
  currency: string;
  /** The version of the budget the draft is read with, or `new`. */
  version: string;
  /** The categories an item can plan (`plannableCategoryOptions`), with the labels they use. */
  options: readonly CategoryApprovalOption[];
  /** The items of the month. */
  seeds: readonly PlanSeed[];
  /** What the occurrences of fixed items plan in each section, read only; 0 without. */
  fixed: { income: bigint; expense: bigint };
  /** The opening balances of the month in the view `all`, for the pool of the draft. */
  balances: OpeningBalancesSummary;
  /** The items of the month before, offered for a copy when this month has no plan. */
  copy: { month: Month; seeds: readonly PlanSeed[] } | null;
  /** What the suggestions are worked out from. */
  suggestions: SuggestionData;
};

/** The history of execution of the months before and the fixed plan of the month, by line. */
export type SuggestionData = {
  /** The 12 full months before the month (`categoryHistory`). */
  history: CategoryHistory;
  /**
   * What the occurrences of fixed items plan in the month, by line of the
   * suggestions (`suggestionLineKey` of a category and label key); none for 0.
   */
  fixed: ReadonlyMap<string, bigint>;
};

/** The method and the period of the suggestions. */
export type SuggestionChoice = { method: SuggestionMethod; months: SuggestionPeriod };

/** The made-up state of the kitchen sink: the editor open, from these items, after this answer. */
export type BudgetPlanPreview = {
  editing?: boolean;
  /** The items the editor starts from in place of those of the month (a copy, a draft). */
  seeds?: readonly PlanSeed[];
  state?: BudgetPlanActionState;
  /** The method and period of the suggestions in place of the default. */
  suggestion?: SuggestionChoice;
  /** A made-up report of "Zastosuj do wszystkich", shown as after a click. */
  applyAllReport?: ApplyAllReport;
};

type Row = PlanSeed & {
  /** The React key, which stays when rows around it come and go. */
  key: string;
  /**
   * The amount its method gave (the amount it started with, or a suggestion
   * applied): changing it makes the item one typed by hand.
   */
  methodAmount: string;
  /** The category the item started in, where the reason of an item to fix holds. */
  startCategoryId: CategoryId | null;
  /** The amount field was left once: its problem shows from then on. */
  amountLeft: boolean;
};

type Rows = { rows: Row[]; nextKey: number };

/** The item a row sends, as the action reads it. */
type DraftItem = {
  categoryId: CategoryId | null;
  label: string | null;
  amount: string;
  reportingClass: ReportingClass;
  planningMethod: BudgetPlanningMethod;
  lookbackMonths: number | null;
  note: string | null;
};

function startRows(seeds: readonly PlanSeed[]): Rows {
  const rows = seeds.map((seed, index) => ({
    ...seed,
    key: `item-${index}`,
    methodAmount: seed.amount,
    startCategoryId: seed.categoryId,
    amountLeft: false,
  }));
  return { rows, nextKey: rows.length };
}

/** The rows in the order they are sent and numbered: income, expense, then the items to fix. */
function orderedRows(rows: readonly Row[]): Row[] {
  return SECTIONS.flatMap((section) => rows.filter((row) => row.section === section));
}

/** The method of a row: its own until its amount changes, typed by hand after. */
function rowMethod(row: Row): { planningMethod: BudgetPlanningMethod; lookbackMonths: number | null } {
  return row.amount === row.methodAmount
    ? { planningMethod: row.planningMethod, lookbackMonths: row.lookbackMonths }
    : { planningMethod: "manual", lookbackMonths: null };
}

function draftItem(row: Row): DraftItem {
  return {
    categoryId: row.categoryId,
    label: row.label.trim() === "" ? null : row.label,
    amount: row.amount,
    reportingClass: row.reportingClass,
    ...rowMethod(row),
    note: row.note.trim() === "" ? null : row.note,
  };
}

/** The draft as the action reads it; also what tells a changed draft from the plan of the month. */
function draftJson(rows: readonly Row[]): string {
  return JSON.stringify(orderedRows(rows).map(draftItem));
}

/** The sum of the amounts of rows that can be read, and whether some cannot. */
function sectionPlan(rows: readonly Row[], currency: string): { sum: bigint; unread: boolean } {
  let sum = 0n;
  let unread = false;
  for (const row of rows) {
    const parsed = parseAmountInput(row.amount, currency);
    if (parsed.ok) {
      sum += parsed.minor;
    } else {
      unread = true;
    }
  }
  return { sum, unread };
}

/**
 * Asks before the page is left while the draft has changes: the browser's own
 * question on a reload or a closed tab, and a question of the app on a link
 * of the app and on another form of the page (the choice of the month above
 * the plan), whose client navigation the browser does not stop. The editor's
 * own form (`data-plan-editor`) saves the draft, and the balance forms of the
 * pool (`data-keeps-draft`) stay on the page and keep it: neither is asked
 * about.
 */
function useLeaveWarning(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) {
      return;
    }
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey) {
        return;
      }
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (link === null || link.getAttribute("target") === "_blank") {
        return;
      }
      if (!window.confirm(budgetEditorTexts.unsavedWarning)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const submit = (event: SubmitEvent) => {
      const form = event.target instanceof HTMLFormElement ? event.target : null;
      if (
        form === null ||
        form.hasAttribute("data-plan-editor") ||
        form.hasAttribute("data-keeps-draft")
      ) {
        return;
      }
      if (!window.confirm(budgetEditorTexts.unsavedWarning)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", click, true);
    document.addEventListener("submit", submit, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", click, true);
      document.removeEventListener("submit", submit, true);
    };
  }, [dirty]);
}

/** A field of a row with its label in the muted style of the category field, and its refusal. */
function RowField({
  label,
  error,
  note,
  className,
  children,
}: {
  label: string;
  error: string | null;
  note?: ReactNode;
  className?: string;
  children: (control: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode;
}) {
  const { id, errorId, noteId, describedBy } = useFieldIds(error, note !== undefined);
  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)}>
      <Label htmlFor={id} className="leading-snug text-muted-foreground">
        {label}
      </Label>
      {children({ id, describedBy, invalid: error !== null })}
      {error !== null && <FieldError id={errorId}>{error}</FieldError>}
      {note !== undefined && (
        <p id={noteId} className="text-sm text-muted-foreground">
          {note}
        </p>
      )}
    </div>
  );
}

/**
 * The suggestion of the line of an item: "Podpowiedź: X (historia Y − stałe
 * Z)", with a note when the period has no history, and "Zastosuj", which
 * writes it even then.
 */
function RowSuggestion({
  suggestion,
  currency,
  itemName,
  pending,
  onApply,
}: {
  suggestion: CategorySuggestion;
  currency: string;
  itemName: string;
  pending: boolean;
  onApply: () => void;
}) {
  const amount = (value: bigint, strong = false) => (
    <Amount
      amountMinor={value}
      currency={currency}
      className={strong ? "font-medium text-foreground" : "text-muted-foreground"}
    />
  );
  return (
    <div className="flex flex-col gap-2 text-sm text-muted-foreground sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4">
      <p className="flex items-start gap-2">
        <Lightbulb aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>
          {budgetSuggestionTexts.suggestion}: {amount(suggestion.amount, true)} (
          {budgetSuggestionTexts.history} {amount(suggestion.history)} −{" "}
          {budgetSuggestionTexts.fixed} {amount(suggestion.fixed)})
          {!suggestion.hasHistory && (
            <>
              , <Term term="noHistory">{budgetSuggestionTexts.noHistory}</Term>
            </>
          )}
        </span>
      </p>
      <Button
        type="button"
        variant="outline"
        className="w-full sm:w-auto"
        disabled={pending}
        aria-label={applySuggestionLabel(itemName)}
        onClick={onApply}
      >
        {budgetSuggestionTexts.apply}
      </Button>
    </div>
  );
}

type RowEditorProps = {
  row: Row;
  number: number;
  currency: string;
  options: readonly CategoryApprovalOption[];
  errors: ReadonlyMap<string, string>;
  pending: boolean;
  /**
   * The suggestion of its line; `labelNeeded` in a labeled category without a
   * label yet; null in the items to fix and without a category.
   */
  suggestion: CategorySuggestion | "labelNeeded" | null;
  onChange: (field: PlanItemField | "reportingClass", change: (row: Row) => Row) => void;
  onApply: () => void;
  onAmountLeft: () => void;
  onRemove: () => void;
  register: (element: HTMLElement | null) => void;
};

function RowEditor({
  row,
  number,
  currency,
  options,
  errors,
  pending,
  suggestion,
  onChange,
  onApply,
  onAmountLeft,
  onRemove,
  register,
}: RowEditorProps) {
  const id = useId();
  const name = planItemName(number);
  const option = options.find((candidate) => candidate.id === row.categoryId);
  const error = (field: PlanItemField) => errors.get(`${row.key}:${field}`) ?? null;
  const categoryError = error("categoryId");
  const typedProblem = row.amountLeft ? parseAmountInput(row.amount, currency) : null;
  const amountError =
    typedProblem !== null && !typedProblem.ok
      ? budgetPlanFieldMessage(typedProblem.reason, currency)
      : error("amount");
  const method = rowMethod(row);
  const methodText = budgetPlanningMethodText(method.planningMethod, method.lookbackMonths);
  const fromHistory = budgetPlanningMethodText(row.planningMethod, row.lookbackMonths);
  // The reason of an item to fix stays while it is in the category it was in.
  const problem =
    row.problem !== undefined &&
    row.categoryId === row.startCategoryId &&
    (row.problem.reason !== "label-required" || row.label.trim() === "")
      ? row.problem
      : null;
  return (
    <li ref={register}>
      <div
        role="group"
        aria-labelledby={`${id}-heading`}
        className="flex flex-col gap-3 rounded-lg border p-4"
      >
        <div className="flex items-center justify-between gap-4">
          <h4 id={`${id}-heading`} className="text-sm font-medium">
            {name}
          </h4>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`${budgetEditorTexts.remove}: ${name}`}
            disabled={pending}
            onClick={onRemove}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
        {problem !== null && (
          <div className="flex flex-col gap-1">
            {problem.reason === "category-not-plannable" && (
              <p className="fbo-label text-sm text-muted-foreground">
                {budgetTexts.category}: {problem.categoryPath ?? budgetTexts.unknownCategory}
              </p>
            )}
            <FieldWarning>{budgetItemProblemTexts[problem.reason]}</FieldWarning>
          </div>
        )}
        <div className="grid items-start gap-4 md:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.25fr)]">
          <div className="flex min-w-0 flex-col gap-2">
            <CategoryCombobox
              name={`${id}-category`}
              label={budgetEditorTexts.category}
              // Muted, as the other labels of a row of the editor.
              labelTone="muted"
              options={options}
              defaultValue={row.categoryId ?? undefined}
              emptyLabel={budgetEditorTexts.chooseCategory}
              emptyChoosable={false}
              invalid={categoryError !== null}
              describedBy={categoryError !== null ? `${id}-category-error` : undefined}
              onValueChange={(chosen) =>
                onChange("categoryId", (current) => ({ ...current, categoryId: chosen?.id ?? null }))
              }
            />
            {categoryError !== null && (
              <FieldError id={`${id}-category-error`}>{categoryError}</FieldError>
            )}
          </div>
          {option?.type === "labeled" && (
            <RowField label={budgetEditorTexts.label} error={error("label")}>
              {({ id: fieldId, describedBy, invalid }) => (
                <LabelInput
                  id={fieldId}
                  maxLength={LABEL_MAX_LENGTH}
                  labels={option.labels}
                  value={row.label}
                  onValueChange={(label) => onChange("label", (current) => ({ ...current, label }))}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                />
              )}
            </RowField>
          )}
          <RowField
            label={budgetEditorTexts.amount}
            error={amountError}
            className="lg:col-start-3"
          >
            {({ id: fieldId, describedBy, invalid }) => (
              <Input
                id={fieldId}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                maxLength={AMOUNT_INPUT_MAX_LENGTH}
                value={row.amount}
                onChange={(event) => {
                  const amount = event.target.value;
                  onChange("amount", (current) => ({ ...current, amount }));
                }}
                onBlur={onAmountLeft}
                aria-invalid={invalid || undefined}
                aria-describedby={describedBy}
              />
            )}
          </RowField>
          <RowField label={budgetEditorTexts.reportingClass} error={null}>
            {({ id: fieldId }) => (
              <ReportingClassSelect
                id={fieldId}
                name={`${id}-class`}
                value={row.reportingClass}
                onValueChange={(reportingClass) =>
                  onChange("reportingClass", (current) => ({ ...current, reportingClass }))
                }
              />
            )}
          </RowField>
          <RowField
            label={budgetEditorTexts.note}
            error={error("note")}
            className="md:col-span-2 lg:col-span-4"
          >
            {({ id: fieldId, describedBy, invalid }) => (
              <Input
                id={fieldId}
                type="text"
                autoComplete="off"
                maxLength={BUDGET_NOTE_MAX_LENGTH}
                value={row.note}
                onChange={(event) => {
                  const note = event.target.value;
                  onChange("note", (current) => ({ ...current, note }));
                }}
                aria-invalid={invalid || undefined}
                aria-describedby={describedBy}
              />
            )}
          </RowField>
        </div>
        {suggestion === "labelNeeded" && option !== undefined && (
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <Lightbulb aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {budgetSuggestionTexts.labelNeeded}
          </p>
        )}
        {suggestion !== null && suggestion !== "labelNeeded" && option !== undefined && (
          <RowSuggestion
            suggestion={suggestion}
            currency={currency}
            itemName={name}
            pending={pending}
            onApply={onApply}
          />
        )}
        {(fromHistory !== null || error("lookbackMonths") !== null) && (
          <div className="flex flex-col gap-1 text-sm text-muted-foreground">
            {methodText !== null && method.planningMethod !== "manual" && (
              <p>
                {budgetEditorTexts.method}:{" "}
                <Term term={`suggestionMethod.${planningSuggestionMethod[method.planningMethod]}`}>
                  {methodText}
                </Term>
              </p>
            )}
            {fromHistory !== null && methodText === null && (
              <p>{budgetEditorTexts.methodChangedNote}</p>
            )}
            {error("lookbackMonths") !== null && (
              <FieldError id={`${id}-lookback-error`}>{error("lookbackMonths")}</FieldError>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

type BudgetEditorProps = {
  data: BudgetEditorData;
  /** The items the draft starts from: those of the month, or of a copy. */
  start: readonly PlanSeed[];
  state: BudgetPlanActionState;
  pending: boolean;
  action?: (formData: FormData) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
  /** Whether a draft with changes asks before the page is left; not in the kitchen sink. */
  warnOnLeave: boolean;
  /**
   * Whether the heading takes the focus: when a button opened the editor, not
   * when it is shown open from the start, which would scroll the page to it.
   */
  focusOnOpen: boolean;
  /** The method and period of the suggestions to start with. */
  initialSuggestion: SuggestionChoice;
  /** A made-up report of "Zastosuj do wszystkich" to start with (the kitchen sink). */
  initialReport?: ApplyAllReport;
  /**
   * Made-up states of the balance forms of the draft pool (the kitchen sink),
   * as the pool of the page gets them; none on the real page (live forms).
   */
  balancePreviews?: OpeningBalancePreviews;
};

/**
 * The choice of the method and the period of the suggestions, "Zastosuj do
 * wszystkich" and its report, in a region that is always there, so a screen
 * reader announces each new text while the focus stays on the button. The
 * lists keep their choice when React resets the form after a refused save
 * (`keepChoice`); they send nothing. Folded, only the title, the toggle and
 * the chosen method and period show.
 */
function SuggestionControls({
  choice,
  pending,
  report,
  onChoice,
  onApplyAll,
}: {
  choice: SuggestionChoice;
  pending: boolean;
  /** What the last "Zastosuj do wszystkich" did; null before it or after a new choice. */
  report: ApplyAllReport | null;
  onChoice: (choice: SuggestionChoice) => void;
  onApplyAll: () => void;
}) {
  const id = useId();
  const reportParts =
    report === null
      ? null
      : report === "empty"
        ? [{ text: budgetSuggestionTexts.emptyDraft }]
        : applyAllReportParts(report);
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-4 rounded-lg border bg-card p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 id={`${id}-title`} className="flex items-center gap-2 font-medium">
            <Lightbulb aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <Term term="budgetSuggestions">{budgetSuggestionTexts.title}</Term>
          </h3>
          <FoldRegion foldKey="suggestions" show="folded">
            <p className="text-sm text-muted-foreground">
              <TermSentence parts={suggestionChoiceParts(choice.method, choice.months)} />
            </p>
          </FoldRegion>
        </div>
        <FoldToggle
          foldKey="suggestions"
          name={budgetSuggestionTexts.title}
          controls={`${id}-body`}
        />
      </div>
      {/* Hidden while folded: the gap of the card skips it. */}
      <FoldRegion foldKey="suggestions" id={`${id}-body`} className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          {budgetSuggestionTexts.note} {budgetSuggestionTexts.example}
        </p>
        <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor={`${id}-method`} className="text-muted-foreground">
              {budgetSuggestionTexts.method}
            </Label>
            <NativeSelect
              id={`${id}-method`}
              value={choice.method}
              onChange={(event) => {
                keepChoice(event);
                const method = SUGGESTION_METHODS.find((value) => value === event.target.value);
                if (method !== undefined) onChoice({ ...choice, method });
              }}
              className="w-full sm:w-36"
            >
              {SUGGESTION_METHODS.map((method) => (
                <NativeSelectOption key={method} value={method}>
                  {suggestionMethodNames[method]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor={`${id}-period`} className="text-muted-foreground">
              {budgetSuggestionTexts.period}
            </Label>
            <NativeSelect
              id={`${id}-period`}
              value={String(choice.months)}
              onChange={(event) => {
                keepChoice(event);
                const months = SUGGESTION_PERIODS.find(
                  (value) => String(value) === event.target.value,
                );
                if (months !== undefined) onChoice({ ...choice, months });
              }}
              className="w-full sm:w-40"
            >
              {SUGGESTION_PERIODS.map((months) => (
                <NativeSelectOption key={months} value={String(months)}>
                  {suggestionPeriodText(months)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          <Button
            type="button"
            variant="outline"
            className="col-span-2 w-full sm:w-auto"
            disabled={pending}
            aria-describedby={`${id}-apply-note`}
            onClick={onApplyAll}
          >
            {budgetSuggestionTexts.applyAll}
          </Button>
        </div>
        <p role="status" className="text-sm font-medium empty:hidden">
          {reportParts !== null && <TermSentence parts={reportParts} />}
        </p>
        <p id={`${id}-apply-note`} className="text-sm text-muted-foreground">
          {budgetSuggestionTexts.applyAllNote}
        </p>
      </FoldRegion>
    </section>
  );
}

function BudgetEditor({
  data,
  start,
  state,
  pending,
  action,
  onSubmit,
  onCancel,
  warnOnLeave,
  focusOnOpen,
  initialSuggestion,
  initialReport,
  balancePreviews,
}: BudgetEditorProps) {
  const id = useId();
  const { currency } = data;
  const [{ rows, nextKey }, setRows] = useState(() => startRows(start));
  const [choice, setChoice] = useState(initialSuggestion);
  const [report, setReport] = useState<ApplyAllReport | null>(initialReport ?? null);
  // The draft of the plan of the month as it is saved, to tell a changed draft.
  const [savedJson] = useState(() => draftJson(startRows(data.seeds).rows));
  // The keys of the rows in the order they were last sent: the problems of the
  // action name items by that index.
  const [sentKeys, setSentKeys] = useState<readonly string[] | null>(null);
  // The fields changed since then, whose problem from the action is gone.
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set());
  const rowElements = useRef(new Map<string, HTMLElement>());
  const heading = useRef<HTMLHeadingElement>(null);

  const ordered = orderedRows(rows);
  const json = draftJson(rows);
  useLeaveWarning(warnOnLeave && json !== savedJson && !pending);

  useEffect(() => {
    if (focusOnOpen) heading.current?.focus();
  }, [focusOnOpen]);

  const errors = new Map<string, string>();
  const errorKeys = sentKeys ?? ordered.map((row) => row.key);
  if (state.status === "error") {
    for (const problem of state.problems) {
      const key = errorKeys[problem.index];
      const field = `${key}:${problem.field}`;
      if (key !== undefined && !changed.has(field) && !errors.has(field)) {
        errors.set(field, problem.message);
      }
    }
  }

  function update(key: string, field: PlanItemField | "reportingClass", change: (row: Row) => Row) {
    setRows((current) => ({
      ...current,
      rows: current.rows.map((row) => (row.key === key ? change(row) : row)),
    }));
    if (field !== "reportingClass") {
      setChanged((current) => new Set(current).add(`${key}:${field}`));
    }
  }

  const optionsById = new Map(data.options.map((option) => [option.id, option]));
  const suggestionContext: SuggestionContext = {
    history: data.suggestions.history,
    fixed: data.suggestions.fixed,
    choice,
    currency,
  };

  /** A row as the suggestions see it: its category's type only when its section offers it. */
  function suggestionRow(row: Row): SuggestionRow {
    const option = row.categoryId === null ? undefined : optionsById.get(row.categoryId);
    const offered = option !== undefined && (row.section === "toFix" || option.kind === row.section);
    return {
      key: row.key,
      section: row.section,
      categoryId: row.categoryId,
      categoryType: offered ? option.type : undefined,
      label: row.label,
      amount: row.amount,
      ...rowMethod(row),
    };
  }

  /** The suggestion of the line of a row, `labelNeeded` without its label, or none. */
  function suggestionOf(row: Row): CategorySuggestion | "labelNeeded" | null {
    const outcome = rowSuggestion(suggestionRow(row), suggestionContext);
    if ("skip" in outcome) {
      return outcome.skip === "noLabel" ? "labelNeeded" : null;
    }
    return outcome.suggestion;
  }

  /** The rows of `applied` with their suggestion in their amount, with its method and months. */
  function applySuggestions(applied: ReadonlyMap<string, AppliedSuggestion>) {
    setRows((current) => ({
      ...current,
      rows: current.rows.map((row) => {
        const suggestion = applied.get(row.key);
        return suggestion === undefined
          ? row
          : { ...row, ...suggestion, methodAmount: suggestion.amount };
      }),
    }));
    setChanged((current) => {
      const next = new Set(current);
      for (const key of applied.keys()) {
        next.add(`${key}:amount`).add(`${key}:lookbackMonths`);
      }
      return next;
    });
  }

  /** "Zastosuj" of one row: its suggestion, even without history. */
  function applyRow(row: Row) {
    const suggestion = suggestionOf(row);
    if (suggestion !== null && suggestion !== "labelNeeded") {
      applySuggestions(new Map([[row.key, appliedSuggestion(suggestion, suggestionContext)]]));
    }
  }

  /** "Zastosuj do wszystkich": every row with history in the period, then its report. */
  function applyAll() {
    const outcome = applyAllOutcome(ordered.map(suggestionRow), suggestionContext);
    applySuggestions(outcome.changes);
    setReport(outcome.empty ? "empty" : outcome.counts);
  }

  function addRow(section: PlanSection) {
    const key = `item-${nextKey}`;
    flushSync(() => {
      setRows((current) => ({
        nextKey: current.nextKey + 1,
        rows: [
          ...current.rows,
          {
            section,
            categoryId: null,
            label: "",
            amount: "",
            reportingClass: "standard",
            planningMethod: "manual",
            lookbackMonths: null,
            note: "",
            key,
            methodAmount: "",
            startCategoryId: null,
            amountLeft: false,
          },
        ],
      }));
    });
    rowElements.current.get(key)?.querySelector<HTMLElement>("[role=combobox]")?.focus();
  }

  function removeRow(key: string) {
    setRows((current) => ({ ...current, rows: current.rows.filter((row) => row.key !== key) }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    setSentKeys(ordered.map((row) => row.key));
    setChanged(new Set());
    onSubmit(event);
  }

  // The pool of the draft: the sums of the sections as they show, with the fixed items.
  const incomePlan = sectionPlan(
    ordered.filter((row) => row.section === "income"),
    currency,
  );
  const expensePlan = sectionPlan(
    ordered.filter((row) => row.section === "expense"),
    currency,
  );
  const draftPool = budgetPool({
    balances: data.balances,
    lines: [
      {
        categoryKind: "income",
        itemProblem: null,
        plannedManual: incomePlan.sum,
        plannedFixed: data.fixed.income,
      },
      {
        categoryKind: "expense",
        itemProblem: null,
        plannedManual: expensePlan.sum,
        plannedFixed: data.fixed.expense,
      },
    ],
  });

  const optionsOf = (section: PlanSection) =>
    section === "toFix" ? data.options : data.options.filter((option) => option.kind === section);
  const headingId = `${id}-heading`;

  return (
    // The heading, the alert and the pool sit before the form of the editor:
    // the balance forms of the pool cannot sit inside another form.
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2
          id={headingId}
          ref={heading}
          tabIndex={-1}
          className="font-heading text-lg font-medium outline-none"
        >
          {budgetEditorTexts.editorTitle}
        </h2>
        <p className="text-sm text-muted-foreground">{budgetEditorTexts.editorNote}</p>
      </div>
      {state.status === "error" && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>{state.message}</AlertTitle>
        </Alert>
      )}
      <BudgetPool
        pool={draftPool}
        rows={data.balances.accounts}
        // Live forms with the anchor `pula` on the page; the pool of the plan
        // saved is not shown meanwhile, so the anchor is still one.
        previews={balancePreviews}
        month={data.month}
        currency={currency}
        draft={{ unread: incomePlan.unread || expensePlan.unread }}
        headingLevel={3}
      />
      <form
        data-plan-editor
        action={action}
        onSubmit={submit}
        aria-labelledby={headingId}
        aria-busy={pending}
        className="flex flex-col gap-6"
      >
        <SuggestionControls
          choice={choice}
          pending={pending}
          report={report}
          onChoice={(next) => {
            setChoice(next);
            // Its counts were for the method and period before.
            setReport(null);
          }}
          onApplyAll={applyAll}
        />
        <input type="hidden" name="month" value={data.month} />
        <input type="hidden" name="currency" value={currency} />
        <input type="hidden" name="version" value={data.version} />
        <input type="hidden" name="items" value={json} />

        {SECTIONS.map((section) => {
          const sectionRows = ordered.filter((row) => row.section === section);
          if (section === "toFix" && sectionRows.length === 0) {
            return null;
          }
          const plan = sectionPlan(sectionRows, currency);
          const titleId = `${id}-${section}`;
          const totalId = `${id}-${section}-total`;
          return (
            <Card key={section} role="region" aria-labelledby={titleId} className="gap-0">
              <CardHeader className="border-b">
                <CardTitle>
                  <h3 id={titleId}>
                    {section === "toFix" ? (
                      <Term term="budgetItemToFix">{budgetTexts.toFixTitle}</Term>
                    ) : (
                      budgetSectionNames[section]
                    )}
                  </h3>
                </CardTitle>
                {section === "toFix" && (
                  <CardDescription>{budgetTexts.toFixDescription}</CardDescription>
                )}
              </CardHeader>
              <CardContent className="flex flex-col gap-4 pt-4">
                {sectionRows.length === 0 ? (
                  <p className="text-muted-foreground">{budgetEditorTexts.noItems}</p>
                ) : (
                  <ol className="flex flex-col gap-4">
                    {sectionRows.map((row) => (
                      <RowEditor
                        key={row.key}
                        row={row}
                        number={ordered.indexOf(row) + 1}
                        currency={currency}
                        options={optionsOf(section)}
                        errors={errors}
                        pending={pending}
                        suggestion={suggestionOf(row)}
                        onChange={(field, change) => update(row.key, field, change)}
                        onApply={() => applyRow(row)}
                        onAmountLeft={() =>
                          setRows((current) => ({
                            ...current,
                            rows: current.rows.map((other) =>
                              other.key === row.key ? { ...other, amountLeft: true } : other,
                            ),
                          }))
                        }
                        onRemove={() => removeRow(row.key)}
                        register={(element) => {
                          if (element === null) {
                            rowElements.current.delete(row.key);
                          } else {
                            rowElements.current.set(row.key, element);
                          }
                        }}
                      />
                    ))}
                  </ol>
                )}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  {section !== "toFix" ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full sm:w-auto"
                      disabled={pending}
                      onClick={() => addRow(section)}
                      aria-describedby={totalId}
                    >
                      <Plus aria-hidden="true" data-icon="inline-start" />
                      {budgetEditorTexts.add}
                    </Button>
                  ) : (
                    <span />
                  )}
                  <p id={totalId} role="status" className="flex flex-col text-sm sm:items-end">
                    <span>
                      {budgetEditorTexts.sectionTotal}
                      {section === "toFix" ? "" : ` (${budgetSectionNames[section].toLocaleLowerCase("pl")})`}
                      :{" "}
                      <Amount amountMinor={plan.sum} currency={currency} className="font-medium text-foreground" />
                    </span>
                    {plan.unread && (
                      <span className="text-muted-foreground">{budgetEditorTexts.amountUnread}</span>
                    )}
                    {section !== "toFix" && data.fixed[section] > 0n && (
                      <>
                        <span className="text-muted-foreground">
                          <Term term="fixedItems">{budgetEditorTexts.fixedPlan}</Term>{" "}
                          {budgetEditorTexts.fixedPlanNote}:{" "}
                          <Amount
                            amountMinor={data.fixed[section]}
                            currency={currency}
                            className="text-muted-foreground"
                          />
                        </span>
                        <span>
                          <Term term="totalWithFixed">{budgetEditorTexts.totalWithFixed}</Term>:{" "}
                          <Amount
                            amountMinor={plan.sum + data.fixed[section]}
                            currency={currency}
                            className="font-medium text-foreground"
                          />
                        </span>
                      </>
                    )}
                  </p>
                </div>
              </CardContent>
            </Card>
          );
        })}

        <div className="flex flex-col gap-3 sm:flex-row-reverse sm:justify-end">
          <Button type="submit" size="lg" className="w-full sm:w-auto" disabled={pending}>
            {pending && <Spinner />}
            {pending ? budgetEditorTexts.saving : budgetEditorTexts.save}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="lg"
            className="w-full sm:w-auto"
            disabled={pending}
            onClick={onCancel}
          >
            {budgetEditorTexts.cancel}
          </Button>
        </div>
      </form>
    </div>
  );
}

/** The message of a save; its region is always there, so a screen reader announces it. */
function SavedMessage({
  state,
  ref,
}: {
  state: BudgetPlanActionState;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div ref={ref} tabIndex={-1} role="status" className="outline-none empty:hidden">
      {state.status === "saved" && (
        <p className="flex items-start gap-2 rounded-lg bg-success px-4 py-3 text-sm font-medium text-success-foreground">
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {state.message}
        </p>
      )}
    </div>
  );
}

type PlanAreaViewProps = {
  data: BudgetEditorData;
  /** Whether the month has an item, which "Edytuj plan" edits. */
  hasPlan: boolean;
  /** The plan shown read only. */
  children: ReactNode;
  /** The pool of the plan saved, above it while the editor is closed. */
  pool: ReactNode;
  editing: boolean;
  start: readonly PlanSeed[];
  onOpen: (seeds: readonly PlanSeed[]) => void;
  onClose: () => void;
  state: BudgetPlanActionState;
  pending: boolean;
  action?: (formData: FormData) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  /**
   * Bumped by every opening, so the editor starts again from its items; 0 while
   * no button opened it.
   */
  session: number;
  savedRef?: Ref<HTMLDivElement>;
  warnOnLeave: boolean;
  initialSuggestion: SuggestionChoice;
  initialReport?: ApplyAllReport;
  balancePreviews?: OpeningBalancePreviews;
};

function PlanAreaView({
  data,
  hasPlan,
  children,
  pool,
  editing,
  start,
  onOpen,
  onClose,
  state,
  pending,
  action,
  onSubmit,
  session,
  savedRef,
  warnOnLeave,
  initialSuggestion,
  initialReport,
  balancePreviews,
}: PlanAreaViewProps) {
  if (editing) {
    return (
      <BudgetEditor
        key={session}
        data={data}
        start={start}
        state={state}
        pending={pending}
        action={action}
        onSubmit={onSubmit}
        onCancel={onClose}
        warnOnLeave={warnOnLeave}
        focusOnOpen={session > 0}
        initialSuggestion={initialSuggestion}
        initialReport={initialReport}
        balancePreviews={balancePreviews}
      />
    );
  }
  const { copy } = data;
  return (
    <>
      {pool}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        {hasPlan ? (
          <Button size="lg" className="w-full sm:w-auto" onClick={() => onOpen(data.seeds)}>
            <Pencil aria-hidden="true" data-icon="inline-start" />
            {budgetEditorTexts.edit}
          </Button>
        ) : (
          <>
            <Button size="lg" className="w-full sm:w-auto" onClick={() => onOpen(data.seeds)}>
              <Plus aria-hidden="true" data-icon="inline-start" />
              {budgetEditorTexts.start}
            </Button>
            {copy !== null && copy.seeds.length > 0 && (
              <Button
                variant="outline"
                size="lg"
                className="w-full sm:w-auto"
                onClick={() => onOpen(copy.seeds)}
              >
                <Copy aria-hidden="true" data-icon="inline-start" />
                {copyPlanFromText(copy.month)}
              </Button>
            )}
          </>
        )}
      </div>
      <SavedMessage state={state} ref={savedRef} />
      {children}
    </>
  );
}

/**
 * The plan of the month with its editor: the plan read only (`children`) and
 * the buttons that open the editor; a save that went through closes it and
 * says so.
 */
export function BudgetPlanArea({
  data,
  hasPlan,
  pool,
  children,
}: {
  data: BudgetEditorData;
  hasPlan: boolean;
  pool: ReactNode;
  children: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [start, setStart] = useState<readonly PlanSeed[]>(data.seeds);
  const [session, setSession] = useState(0);
  // The opening of the editor the last save was sent from: its answer is shown
  // there and after it, never in a later opening.
  const [sentSession, setSentSession] = useState<number | null>(null);
  const saved = useRef<HTMLDivElement>(null);
  const [state, action, pending] = useActionState(
    async (previous: BudgetPlanActionState, formData: FormData) => {
      const next = await saveBudgetPlanAction(previous, formData);
      if (next.status === "saved") {
        flushSync(() => setEditing(false));
        saved.current?.focus();
      }
      return next;
    },
    initialBudgetPlanActionState,
  );
  return (
    <PlanAreaView
      data={data}
      hasPlan={hasPlan}
      pool={pool}
      editing={editing}
      start={start}
      session={session}
      onOpen={(seeds) => {
        setStart(seeds);
        setSession((current) => current + 1);
        setEditing(true);
      }}
      onClose={() => setEditing(false)}
      state={sentSession === session ? state : initialBudgetPlanActionState}
      pending={pending}
      action={action}
      onSubmit={() => setSentSession(session)}
      savedRef={saved}
      warnOnLeave
      initialSuggestion={DEFAULT_SUGGESTION}
    >
      {children}
    </PlanAreaView>
  );
}

/** The plan area with a made-up state for the kitchen sink; it never submits. */
export function BudgetPlanAreaPreview({
  data,
  hasPlan,
  pool,
  preview = {},
  balancePreviews,
  children,
}: {
  data: BudgetEditorData;
  hasPlan: boolean;
  pool: ReactNode;
  preview?: BudgetPlanPreview;
  /** The made-up states of the balance forms, which the pool of the open editor shows too. */
  balancePreviews: OpeningBalancePreviews;
  children: ReactNode;
}) {
  const [editing, setEditing] = useState(preview.editing ?? false);
  const [start, setStart] = useState<readonly PlanSeed[]>(preview.seeds ?? data.seeds);
  const [session, setSession] = useState(0);
  return (
    <PlanAreaView
      data={data}
      hasPlan={hasPlan}
      pool={pool}
      editing={editing}
      start={start}
      session={session}
      onOpen={(seeds) => {
        setStart(seeds);
        setSession((current) => current + 1);
        setEditing(true);
      }}
      onClose={() => setEditing(false)}
      state={preview.state ?? initialBudgetPlanActionState}
      pending={false}
      onSubmit={(event) => event.preventDefault()}
      warnOnLeave={false}
      initialSuggestion={preview.suggestion ?? DEFAULT_SUGGESTION}
      initialReport={preview.applyAllReport}
      balancePreviews={balancePreviews}
    >
      {children}
    </PlanAreaView>
  );
}
