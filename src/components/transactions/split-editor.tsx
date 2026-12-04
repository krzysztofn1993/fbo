"use client";

// The split editor of the parts card: a row for each part (category, amount
// typed without a sign, label in a labeled category, reporting class), the
// amount left to split, and "Zapisz i zatwierdź" once the parts sum exactly to
// the amount. Split like the approval form: `ClassificationForm` holds the
// action state and opens the editor in place of its forms, `SplitEditorPreview`
// shows made-up states in the kitchen sink, and both render `SplitEditor`.
//
// The rows live in client state with controlled fields, so a refused save
// loses nothing typed. The rule of the split (`splitRemaining`,
// `duplicateParts`, `refundWarning`, `suggestsBusinessTax`) is the one the
// write uses, so the editor never offers a save the rule refuses for its sum.
//
// Also the parts the approval form shares with it: the reporting class field
// and its tax class suggestion, the refund warning and the field messages.

import { CircleAlert, Loader2, Plus, Trash2, TriangleAlert } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { reportingClassNames } from "@/i18n/pl";
import type { CategoryApprovalOption } from "@/lib/catalog/category-options";
import type { CategoryId } from "@/lib/ids";
import { formatAmount } from "@/lib/money/format";
import { formatAmountInput, parseAmountInput } from "@/lib/money/parse";
import {
  duplicateParts,
  LABEL_MAX_LENGTH,
  refundWarning,
  type SplitPartProblem,
  splitRemaining,
  suggestsBusinessTax,
} from "@/lib/transactions/classification-approval";
import type { ReportingClass } from "@/lib/transactions/filters";
import {
  type SplitActionState,
  type SplitField,
  splitPartMessage,
} from "@/lib/transactions/split-action-state";
import { cn } from "@/lib/utils";

import { CategoryCombobox } from "./category-combobox";
import type { ClassificationTransaction } from "./classification-form";

/** The reporting classes in the order of the enum, which the names follow. */
const REPORTING_CLASSES = Object.keys(reportingClassNames) as ReportingClass[];

/** The warning under the category of an inflow put in an expense category. */
export const REFUND_WARNING = "Jeśli to zwrot, wybierz „Zwroty”.";

/**
 * The reporting class of a part being edited, and how the tax class
 * suggestion may change it: until the user picks a class, a label with the
 * business tax class in its category sets that class, and a label that no
 * longer matches restores the class from before; once the user picks one, the
 * suggestion leaves it alone.
 */
export type ClassChoice = {
  reportingClass: ReportingClass;
  /** Picked by the user: the suggestion no longer changes it. */
  picked: boolean;
  /** The class before the suggestion set the business tax class; null while it has not. */
  beforeSuggestion: ReportingClass | null;
};

/** The class a part starts with, the suggestion applied when it matches. */
export function startClassChoice(reportingClass: ReportingClass, suggests: boolean): ClassChoice {
  return suggestClass({ reportingClass, picked: false, beforeSuggestion: null }, suggests);
}

/** The class after the category or the label changed, `suggests` telling whether they match a tax label. */
export function suggestClass(choice: ClassChoice, suggests: boolean): ClassChoice {
  if (choice.picked) {
    return choice;
  }
  if (suggests && choice.beforeSuggestion === null && choice.reportingClass !== "business_tax") {
    return { ...choice, reportingClass: "business_tax", beforeSuggestion: choice.reportingClass };
  }
  if (!suggests && choice.beforeSuggestion !== null) {
    return { ...choice, reportingClass: choice.beforeSuggestion, beforeSuggestion: null };
  }
  return choice;
}

/** The class the user picked. */
export function pickClass(reportingClass: ReportingClass): ClassChoice {
  return { reportingClass, picked: true, beforeSuggestion: null };
}

/**
 * The reporting class field, a native select as in the filters of the list. It
 * is controlled, but React resets a form after its action to the defaults of
 * its fields, and a select keeps the value it was first shown with as its
 * default: the default follows the value, so a reset keeps what is chosen.
 */
export function ReportingClassSelect({
  id,
  name,
  value,
  onValueChange,
  invalid = false,
  describedBy,
}: {
  id: string;
  name: string;
  value: ReportingClass;
  onValueChange: (value: ReportingClass) => void;
  invalid?: boolean;
  describedBy?: string;
}) {
  const ref = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    for (const option of ref.current?.options ?? []) {
      option.defaultSelected = option.value === value;
    }
  }, [value]);
  return (
    <NativeSelect
      ref={ref}
      id={id}
      name={name}
      value={value}
      onChange={(event) => {
        const chosen = REPORTING_CLASSES.find((option) => option === event.target.value);
        if (chosen !== undefined) {
          onValueChange(chosen);
        }
      }}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      className="w-full"
    >
      {REPORTING_CLASSES.map((option) => (
        <NativeSelectOption key={option} value={option}>
          {reportingClassNames[option]}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}

/** Why a field was refused, below it; the field points here with `aria-describedby`. */
export function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" className="flex items-start gap-2 text-sm text-warning-foreground">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {children}
    </p>
  );
}

/** A warning that does not stop a save. */
export function FieldWarning({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-sm text-warning-foreground">
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {children}
    </p>
  );
}

/** A part to start the editor from in place of the parts of the transaction; for the kitchen sink. */
export type SplitRowDraft = {
  categoryId: CategoryId | null;
  amount: string;
  label?: string;
  reportingClass?: ReportingClass;
};

type Row = {
  /** The React key, which stays when rows above it come and go. */
  key: string;
  categoryId: CategoryId | null;
  /** As typed, without a sign. */
  amount: string;
  /** As typed; sent only for a labeled category, and kept when the category changes. */
  label: string;
  reportingClass: ClassChoice;
  /** The amount field was left once: its problem shows from then on. */
  amountLeft: boolean;
};

type Rows = { rows: Row[]; nextKey: number };

/** The label a part sends: only in a labeled category. */
function rowLabel(option: CategoryApprovalOption | undefined, label: string): string | null {
  return option?.type === "labeled" ? label : null;
}

/**
 * The rows the editor starts with: the parts of a split; one part with the
 * whole amount for a transaction with one part or none. A category that can
 * no longer be chosen starts empty. The tax class suggestion applies to parts
 * not yet approved; an approved part keeps the class it was approved with.
 */
function startRows(
  transaction: ClassificationTransaction,
  options: readonly CategoryApprovalOption[],
  taxLabels: ReadonlySet<string>,
  drafts: readonly SplitRowDraft[] | undefined,
): Rows {
  const { parts, amountMinor, currency } = transaction;
  const optionOf = (id: CategoryId | null) => options.find((option) => option.id === id);
  const row = (
    index: number,
    categoryId: CategoryId | null,
    amount: string,
    label: string,
    reportingClass: ReportingClass,
    suggest: boolean,
  ): Row => {
    const option = optionOf(categoryId);
    const suggests =
      suggest && suggestsBusinessTax(taxLabels, option?.id ?? null, rowLabel(option, label));
    return {
      key: `part-${index}`,
      categoryId: option?.id ?? null,
      amount,
      label,
      reportingClass: startClassChoice(reportingClass, suggests),
      amountLeft: false,
    };
  };

  let rows: Row[];
  if (drafts !== undefined) {
    rows = drafts.map((draft, index) =>
      row(
        index,
        draft.categoryId,
        draft.amount,
        draft.label ?? "",
        draft.reportingClass ?? "standard",
        true,
      ),
    );
  } else if (parts.length <= 1) {
    const only = parts[0];
    rows = [
      row(
        0,
        only?.categoryId ?? null,
        formatAmountInput(amountMinor, currency),
        only?.label ?? "",
        only?.reportingClass ?? "standard",
        only !== undefined && !only.approved,
      ),
    ];
  } else {
    rows = parts.map((part, index) =>
      row(
        index,
        part.categoryId,
        formatAmountInput(part.amountMinor, currency),
        part.label ?? "",
        part.reportingClass,
        !part.approved,
      ),
    );
  }
  return { rows, nextKey: rows.length };
}

/** The problem of a typed amount the editor shows once its field is left. */
function amountProblem(
  amount: string,
  currency: string,
): Extract<SplitPartProblem, { field: "amount" }>["reason"] | null {
  const parsed = parseAmountInput(amount, currency);
  if (!parsed.ok) {
    return parsed.reason;
  }
  return parsed.minor === 0n ? "amount-zero" : null;
}

/** "1 i 3", "1, 2 i 4". */
function partNumbers(group: readonly number[]): string {
  const last = group[group.length - 1];
  return group.length === 1 ? String(last) : `${group.slice(0, -1).join(", ")} i ${last}`;
}

/** The warning about one group of parts with the same category, label and class. */
function duplicateSentence(group: readonly number[]): string {
  return group.length === 2
    ? `Dwie części mają tę samą kategorię, etykietę i klasę (części ${partNumbers(group)}) — połącz je.`
    : `Kilka części ma tę samą kategorię, etykietę i klasę (części ${partNumbers(group)}) — połącz je.`;
}

type SplitEditorProps = {
  transaction: ClassificationTransaction;
  /** The categories a part can be put in (`categoryApprovalOptions`). */
  options: readonly CategoryApprovalOption[];
  /** The keys of the labels with the business tax class (`taxLabelKey`). */
  taxLabels: readonly string[];
  /** Rows to start from in place of the parts of the transaction; for the kitchen sink. */
  initialRows?: readonly SplitRowDraft[];
  action?: (formData: FormData) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  /** The refusal of the last save, if this editor sent it. */
  error: Extract<SplitActionState, { status: "error" }> | null;
  /** The save is running. */
  pending: boolean;
  /** Closes the editor without saving. */
  onCancel: () => void;
};

export function SplitEditor({
  transaction,
  options,
  taxLabels,
  initialRows,
  action,
  onSubmit,
  error,
  pending,
  onCancel,
}: SplitEditorProps) {
  const id = useId();
  const { amountMinor, currency } = transaction;
  const taxLabelSet = new Set(taxLabels);
  const [{ rows, nextKey }, setRows] = useState(() =>
    startRows(transaction, options, new Set(taxLabels), initialRows),
  );
  // The keys of the rows when the form was last sent: the problems of the
  // action name parts by their index then, and stay at those rows.
  const [sentKeys, setSentKeys] = useState<readonly string[] | null>(null);
  // The fields changed since then, whose problem from the action is gone.
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set());
  const rowElements = useRef(new Map<string, HTMLElement>());

  const optionOf = (categoryId: CategoryId | null) =>
    options.find((option) => option.id === categoryId);
  const remaining = splitRemaining(
    amountMinor,
    currency,
    rows.map((row) => row.amount),
  );
  const canSave = remaining.remainingMinor === 0n && remaining.allAmountsValid && !pending;
  const duplicates = duplicateParts(
    rows.map((row) => ({
      categoryId: row.categoryId,
      label: rowLabel(optionOf(row.categoryId), row.label),
      reportingClass: row.reportingClass.reportingClass,
    })),
  );

  const actionErrors = new Map<string, string>();
  const errorKeys = sentKeys ?? rows.map((row) => row.key);
  for (const problem of error?.problems ?? []) {
    const key = errorKeys[problem.part];
    const field = `${key}:${problem.field}`;
    if (key !== undefined && !changed.has(field) && !actionErrors.has(field)) {
      actionErrors.set(field, problem.message);
    }
  }

  function update(key: string, field: SplitField | "reportingClass", change: (row: Row) => Row) {
    setRows((current) => ({
      ...current,
      rows: current.rows.map((row) => (row.key === key ? change(row) : row)),
    }));
    if (field !== "reportingClass") {
      setChanged((current) => new Set(current).add(`${key}:${field}`));
    }
  }

  /** The row with its class suggested again for its category and label. */
  function suggested(row: Row): Row {
    const option = optionOf(row.categoryId);
    const suggests = suggestsBusinessTax(
      taxLabelSet,
      option?.id ?? null,
      rowLabel(option, row.label),
    );
    return { ...row, reportingClass: suggestClass(row.reportingClass, suggests) };
  }

  function addRow() {
    const key = `part-${nextKey}`;
    const amount =
      remaining.remainingMinor > 0n ? formatAmountInput(remaining.remainingMinor, currency) : "";
    flushSync(() => {
      setRows((current) => ({
        nextKey: current.nextKey + 1,
        rows: [
          ...current.rows,
          {
            key,
            categoryId: null,
            amount,
            label: "",
            reportingClass: startClassChoice("standard", false),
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
    setSentKeys(rows.map((row) => row.key));
    setChanged(new Set());
    onSubmit(event);
  }

  const headingId = `${id}-heading`;
  const remainingId = `${id}-remaining`;

  return (
    <form
      action={action}
      onSubmit={submit}
      aria-labelledby={headingId}
      aria-busy={pending}
      className="flex flex-col gap-5"
    >
      <h3 id={headingId} className="font-heading text-base font-medium">
        Podział na części
      </h3>
      {error?.message !== undefined && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>{error.message}</AlertTitle>
        </Alert>
      )}
      <input type="hidden" name="version" value={transaction.version} />
      <ol className="flex flex-col gap-4">
        {rows.map((row, index) => {
          const number = index + 1;
          const option = optionOf(row.categoryId);
          const fieldId = (field: string) => `${id}-${row.key}-${field}`;
          const categoryError = actionErrors.get(`${row.key}:categoryId`) ?? null;
          const labelError = actionErrors.get(`${row.key}:label`) ?? null;
          const typedProblem = row.amountLeft ? amountProblem(row.amount, currency) : null;
          const amountError =
            typedProblem !== null
              ? splitPartMessage({ part: index, field: "amount", reason: typedProblem }, currency)
              : (actionErrors.get(`${row.key}:amount`) ?? null);
          return (
            <li
              key={row.key}
              ref={(element) => {
                if (element === null) {
                  rowElements.current.delete(row.key);
                } else {
                  rowElements.current.set(row.key, element);
                }
              }}
            >
              <div
                role="group"
                aria-labelledby={fieldId("heading")}
                className="flex flex-col gap-3 rounded-lg border p-4"
              >
                <div className="flex items-center justify-between gap-4">
                  <h4 id={fieldId("heading")} className="text-sm font-medium">
                    Część {number}
                  </h4>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Usuń część ${number}`}
                    disabled={rows.length === 1 || pending}
                    onClick={() => removeRow(row.key)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </div>
                <div className="grid items-start gap-4 md:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,1.75fr)]">
                  <div className="flex min-w-0 flex-col gap-2">
                    <CategoryCombobox
                      name={`parts.${index}.categoryId`}
                      label="Kategoria"
                      options={options}
                      defaultValue={row.categoryId ?? undefined}
                      emptyLabel="Wybierz kategorię"
                      emptyChoosable={false}
                      invalid={categoryError !== null}
                      describedBy={categoryError !== null ? fieldId("category-error") : undefined}
                      onValueChange={(chosen) =>
                        update(row.key, "categoryId", (current) =>
                          suggested({ ...current, categoryId: chosen?.id ?? null }),
                        )
                      }
                    />
                    {categoryError !== null && (
                      <FieldError id={fieldId("category-error")}>{categoryError}</FieldError>
                    )}
                    {option !== undefined && refundWarning(amountMinor, option.kind) && (
                      <FieldWarning>{REFUND_WARNING}</FieldWarning>
                    )}
                  </div>
                  <div className="flex min-w-0 flex-col gap-2">
                    <Label htmlFor={fieldId("amount")} className="leading-snug text-muted-foreground">
                      Kwota
                    </Label>
                    <Input
                      id={fieldId("amount")}
                      name={`parts.${index}.amount`}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      value={row.amount}
                      onChange={(event) => {
                        const amount = event.target.value;
                        update(row.key, "amount", (current) => ({ ...current, amount }));
                      }}
                      onBlur={() =>
                        setRows((current) => ({
                          ...current,
                          rows: current.rows.map((other) =>
                            other.key === row.key ? { ...other, amountLeft: true } : other,
                          ),
                        }))
                      }
                      aria-invalid={amountError !== null || undefined}
                      aria-describedby={amountError !== null ? fieldId("amount-error") : undefined}
                    />
                    {amountError !== null && (
                      <FieldError id={fieldId("amount-error")}>{amountError}</FieldError>
                    )}
                  </div>
                  {option?.type === "labeled" && (
                    <div className="flex min-w-0 flex-col gap-2">
                      <Label
                        htmlFor={fieldId("label")}
                        className="leading-snug text-muted-foreground"
                      >
                        Etykieta
                      </Label>
                      <Input
                        id={fieldId("label")}
                        name={`parts.${index}.label`}
                        type="text"
                        autoComplete="off"
                        maxLength={LABEL_MAX_LENGTH}
                        value={row.label}
                        onChange={(event) => {
                          const label = event.target.value;
                          update(row.key, "label", (current) => suggested({ ...current, label }));
                        }}
                        aria-invalid={labelError !== null || undefined}
                        aria-describedby={labelError !== null ? fieldId("label-error") : undefined}
                      />
                      {labelError !== null && (
                        <FieldError id={fieldId("label-error")}>{labelError}</FieldError>
                      )}
                    </div>
                  )}
                  <div className="flex min-w-0 flex-col gap-2 lg:col-start-4">
                    <Label htmlFor={fieldId("class")} className="leading-snug text-muted-foreground">
                      Klasa
                    </Label>
                    <ReportingClassSelect
                      id={fieldId("class")}
                      name={`parts.${index}.reportingClass`}
                      value={row.reportingClass.reportingClass}
                      onValueChange={(reportingClass) =>
                        update(row.key, "reportingClass", (current) => ({
                          ...current,
                          reportingClass: pickClass(reportingClass),
                        }))
                      }
                    />
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="flex flex-col gap-2">
        <p
          id={remainingId}
          role="status"
          className={cn(
            "flex items-start gap-2 text-sm",
            remaining.remainingMinor < 0n ? "text-warning-foreground" : "text-muted-foreground",
          )}
        >
          {remaining.remainingMinor > 0n ? (
            <span>
              Pozostało do podziału:{" "}
              <span className="fbo-number font-medium text-foreground">
                {formatAmount(remaining.remainingMinor, currency)}
              </span>
            </span>
          ) : remaining.remainingMinor === 0n ? (
            <span>Podzielono całą kwotę.</span>
          ) : (
            <>
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span>
                Suma części przekracza kwotę o{" "}
                <span className="fbo-number font-medium">
                  {formatAmount(-remaining.remainingMinor, currency)}
                </span>
                .
              </span>
            </>
          )}
        </p>
        {/* Always there, so a screen reader announces a warning when it appears. */}
        <div role="status" className="flex flex-col gap-2 empty:hidden">
          {duplicates.map((group) => (
            <FieldWarning key={group.join(",")}>{duplicateSentence(group)}</FieldWarning>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button
          type="button"
          variant="outline"
          className="w-full sm:w-auto"
          disabled={pending}
          onClick={addRow}
        >
          <Plus aria-hidden="true" data-icon="inline-start" />
          Dodaj część
        </Button>
        <div className="flex flex-col gap-3 sm:ml-auto sm:flex-row-reverse">
          <Button
            type="submit"
            className="w-full sm:w-auto"
            disabled={!canSave}
            aria-describedby={remainingId}
          >
            {pending && (
              <Loader2
                aria-hidden="true"
                data-icon="inline-start"
                className="animate-spin motion-reduce:animate-none"
              />
            )}
            {pending ? "Zapisywanie…" : "Zapisz i zatwierdź"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="w-full sm:w-auto"
            disabled={pending}
            onClick={onCancel}
          >
            Anuluj
          </Button>
        </div>
      </div>
    </form>
  );
}

/**
 * The editor with made-up rows and a made-up answer for the kitchen sink:
 * `state` as the answer to the last save, or the save still running with
 * `pending`. It never submits; the fields can still be changed.
 */
export function SplitEditorPreview({
  transaction,
  options,
  taxLabels = [],
  rows,
  state,
  pending = false,
}: {
  transaction: ClassificationTransaction;
  options: readonly CategoryApprovalOption[];
  taxLabels?: readonly string[];
  rows?: readonly SplitRowDraft[];
  state?: SplitActionState;
  pending?: boolean;
}) {
  return (
    <SplitEditor
      transaction={transaction}
      options={options}
      taxLabels={taxLabels}
      initialRows={rows}
      onSubmit={(event) => event.preventDefault()}
      error={state?.status === "error" ? state : null}
      pending={pending}
      onCancel={() => {}}
    />
  );
}
