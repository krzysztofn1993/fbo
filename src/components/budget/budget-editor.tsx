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
// `BudgetPlanAreaPreview` shows made-up states in the kitchen sink and never
// submits.

import { CircleAlert, CircleCheck, Copy, Pencil, Plus, Trash2 } from "lucide-react";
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
import { Spinner, useFieldIds } from "@/components/form-field";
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
import {
  budgetEditorTexts,
  budgetItemProblemTexts,
  budgetPlanningMethodText,
  budgetSectionNames,
  budgetTexts,
  copyPlanFromText,
  planItemName,
} from "@/i18n/pl";
import { saveBudgetPlanAction } from "@/lib/budget/actions";
import {
  type BudgetPlanActionState,
  budgetPlanFieldMessage,
  initialBudgetPlanActionState,
} from "@/lib/budget/budget-action-state";
import type { BudgetItemProblem, BudgetPlanningMethod } from "@/lib/budget/month-budget";
import { BUDGET_NOTE_MAX_LENGTH, type PlanItemField } from "@/lib/budget/plan-rules";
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
  /** The items of the month before, offered for a copy when this month has no plan. */
  copy: { month: Month; seeds: readonly PlanSeed[] } | null;
};

/** The made-up state of the kitchen sink: the editor open, from these items, after this answer. */
export type BudgetPlanPreview = {
  editing?: boolean;
  /** The items the editor starts from in place of those of the month (a copy, a draft). */
  seeds?: readonly PlanSeed[];
  state?: BudgetPlanActionState;
};

type Row = PlanSeed & {
  /** The React key, which stays when rows around it come and go. */
  key: string;
  /** The amount the item started with: changing it makes the item one typed by hand. */
  startAmount: string;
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
    startAmount: seed.amount,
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
  return row.amount === row.startAmount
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
 * of the app, whose client navigation the browser does not stop.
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
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", click, true);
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

type RowEditorProps = {
  row: Row;
  number: number;
  currency: string;
  options: readonly CategoryApprovalOption[];
  errors: ReadonlyMap<string, string>;
  pending: boolean;
  onChange: (field: PlanItemField | "reportingClass", change: (row: Row) => Row) => void;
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
  onChange,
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
        {(fromHistory !== null || error("lookbackMonths") !== null) && (
          <div className="flex flex-col gap-1 text-sm text-muted-foreground">
            {methodText !== null && (
              <p>
                {budgetEditorTexts.method}: {methodText}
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
};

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
}: BudgetEditorProps) {
  const id = useId();
  const { currency } = data;
  const [{ rows, nextKey }, setRows] = useState(() => startRows(start));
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
            startAmount: "",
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

  const optionsOf = (section: PlanSection) =>
    section === "toFix" ? data.options : data.options.filter((option) => option.kind === section);
  const headingId = `${id}-heading`;

  return (
    <form
      action={action}
      onSubmit={submit}
      aria-labelledby={headingId}
      aria-busy={pending}
      className="flex flex-col gap-6"
    >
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
                  {section === "toFix" ? budgetTexts.toFixTitle : budgetSectionNames[section]}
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
                      onChange={(field, change) => update(row.key, field, change)}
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
                        {budgetEditorTexts.fixedPlan}:{" "}
                        <Amount
                          amountMinor={data.fixed[section]}
                          currency={currency}
                          className="text-muted-foreground"
                        />
                      </span>
                      <span>
                        {budgetEditorTexts.totalWithFixed}:{" "}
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
};

function PlanAreaView({
  data,
  hasPlan,
  children,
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
      />
    );
  }
  const { copy } = data;
  return (
    <>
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
  children,
}: {
  data: BudgetEditorData;
  hasPlan: boolean;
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
    >
      {children}
    </PlanAreaView>
  );
}

/** The plan area with a made-up state for the kitchen sink; it never submits. */
export function BudgetPlanAreaPreview({
  data,
  hasPlan,
  preview = {},
  children,
}: {
  data: BudgetEditorData;
  hasPlan: boolean;
  preview?: BudgetPlanPreview;
  children: ReactNode;
}) {
  const [editing, setEditing] = useState(preview.editing ?? false);
  const [start, setStart] = useState<readonly PlanSeed[]>(preview.seeds ?? data.seeds);
  const [session, setSession] = useState(0);
  return (
    <PlanAreaView
      data={data}
      hasPlan={hasPlan}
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
    >
      {children}
    </PlanAreaView>
  );
}
