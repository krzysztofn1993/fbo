"use client";

// "Zatwierdź kategorię": the whole amount of a transaction with at most one
// part in one chosen category, with a label in a labeled category and a
// reporting class. Shared by the parts card of the details
// (`classification-form.tsx`) and the sheet of a quick approval from the list
// (`quick-approval.tsx`), which bind it to `approveCategoryAction` each with
// their own action state; this form only renders the fields, the warnings, the
// class hint and the note of a fixed item.

import { Loader2 } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";

import { LabelInput } from "@/components/transactions/label-input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Term } from "@/components/ui/term";
import { categoryApprovalFormTexts, fixedMatchTexts } from "@/i18n/pl";
import type { CategoryApprovalOption } from "@/lib/catalog/category-options";
import type { CategoryId } from "@/lib/ids";
import type { ApprovalActionState } from "@/lib/transactions/approval-action-state";
import { pickClass, startClassChoice, suggestClass } from "@/lib/transactions/class-choice";
import {
  LABEL_MAX_LENGTH,
  refundWarning,
  suggestsBusinessTax,
} from "@/lib/transactions/classification-approval";
import type { ReportingClass } from "@/lib/transactions/filters";
import { cn } from "@/lib/utils";

import { CategoryCombobox } from "./category-combobox";
import { FieldError, FieldWarning, REFUND_WARNING, ReportingClassSelect } from "./split-editor";

/** How a form is sent: the action of its state, and what happens on submit. */
export type FormBinding = {
  action?: (formData: FormData) => void;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
};

/**
 * Where the form starts: the category, label and class of the only part, or
 * what an occurrence of a fixed item plans for a transaction without parts
 * (`approved` false).
 */
export type CategoryApprovalPreset = {
  categoryId: CategoryId;
  label: string | null;
  reportingClass: ReportingClass;
  approved: boolean;
};

/** The submit of a form, with a spinner and another label while it runs. */
export function SubmitButton({
  pending,
  disabled,
  variant = "default",
  pendingText = categoryApprovalFormTexts.pending,
  className,
  children,
}: {
  /** This form's action is running. */
  pending: boolean;
  /** Some action is running. */
  disabled: boolean;
  variant?: "default" | "outline";
  /** The label while this form's action is running. */
  pendingText?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Button
      type="submit"
      variant={variant}
      disabled={disabled}
      className={cn("w-full sm:w-auto", className)}
    >
      {pending && (
        <Loader2
          aria-hidden="true"
          data-icon="inline-start"
          className="animate-spin motion-reduce:animate-none"
        />
      )}
      {pending ? pendingText : children}
    </Button>
  );
}

/**
 * "Approve category": the whole amount in the chosen category, with a label
 * for a labeled one and a reporting class. Starts at `preset` when its
 * category can be chosen. The label is checked by the server only, so its
 * message reaches the field; a refused label comes back in `error`, as React
 * empties the fields after an action. An inflow in an expense category gets
 * the refund warning, and a label with the business tax class in its category
 * suggests that class until a class is picked. With `hinted`, the preset is
 * what an occurrence of a fixed item plans, and a note under the category
 * says where it comes from; it is saved only by "Zatwierdź kategorię", as any
 * choice.
 */
export function CategoryApprovalForm({
  amountMinor,
  version,
  preset: start,
  hinted = false,
  options,
  taxLabels,
  binding,
  pending,
  disabled,
  error,
  variant = "default",
  extra,
}: {
  /** The amount of the transaction, for the refund warning. */
  amountMinor: bigint;
  /** The version of the transaction, sent back with the form. */
  version: string;
  preset?: CategoryApprovalPreset;
  /** The preset comes from an occurrence of a fixed item: show the note. */
  hinted?: boolean;
  /** The categories a part can be approved in (`categoryApprovalOptions`). */
  options: readonly CategoryApprovalOption[];
  /** The labels with the business tax class in their category (`listTaxLabels`). */
  taxLabels: readonly string[];
  binding: FormBinding;
  /** This form's action is running. */
  pending: boolean;
  /** Some action is running, this one or another of the same card. */
  disabled: boolean;
  /** The refusal of the last "approve category", if that was the last action. */
  error: Extract<ApprovalActionState, { status: "error" }> | null;
  /** The main action of its card, or an outlined one next to another. */
  variant?: "default" | "outline";
  /** Next to the submit button, such as the button that opens the split editor. */
  extra?: ReactNode;
}) {
  const id = useId();
  const preset = options.find((option) => option.id === start?.categoryId);
  const showHint = hinted && preset !== undefined;
  const [chosen, setChosen] = useState<CategoryApprovalOption | undefined>(preset);
  // The label as typed, for the class suggestion; the field itself is reset
  // by React after an action and shows `error.label` then.
  const [label, setLabel] = useState(error?.label ?? start?.label ?? "");
  const taxLabelSet = new Set(taxLabels);
  const suggests = (option: CategoryApprovalOption | undefined, text: string) =>
    suggestsBusinessTax(taxLabelSet, option?.id ?? null, option?.type === "labeled" ? text : null);
  // A part not yet approved takes the suggestion from the start; an approved
  // one keeps the class it was approved with, as picked (`startClassChoice`).
  const [reportingClass, setReportingClass] = useState(() =>
    startClassChoice(start?.reportingClass ?? "standard", {
      approved: start?.approved ?? false,
      suggests: start !== undefined && suggests(preset, start.label ?? ""),
    }),
  );

  const categoryErrorId = `${id}-category-error`;
  const labelId = `${id}-label`;
  const labelErrorId = `${id}-label-error`;
  const classId = `${id}-class`;
  const classErrorId = `${id}-class-error`;
  const categoryError = error?.field === "categoryId" ? error.message : null;
  const labelError = error?.field === "label" ? error.message : null;
  const classError = error?.field === "reportingClass" ? error.message : null;

  return (
    <form
      action={binding.action}
      onSubmit={binding.onSubmit}
      aria-busy={pending}
      className="flex flex-col gap-4"
    >
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <CategoryCombobox
            name="categoryId"
            label={categoryApprovalFormTexts.category}
            // Muted, as the labels "Etykieta" and "Klasa" next to it.
            labelTone="muted"
            options={options}
            defaultValue={preset?.id}
            emptyLabel={categoryApprovalFormTexts.chooseCategory}
            emptyChoosable={false}
            invalid={categoryError !== null}
            describedBy={categoryError !== null ? categoryErrorId : undefined}
            onValueChange={(option) => {
              setChosen(option);
              setReportingClass((current) => suggestClass(current, suggests(option, label)));
            }}
          />
          {showHint && (
            <p className="text-sm text-muted-foreground">{fixedMatchTexts.classificationHint}</p>
          )}
          {categoryError !== null && <FieldError id={categoryErrorId}>{categoryError}</FieldError>}
          {chosen !== undefined && refundWarning(amountMinor, chosen.kind) && (
            <FieldWarning>{REFUND_WARNING}</FieldWarning>
          )}
        </div>
        {chosen?.type === "labeled" && (
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor={labelId} className="leading-snug text-muted-foreground">
              {categoryApprovalFormTexts.label}
            </Label>
            <LabelInput
              id={labelId}
              name="label"
              maxLength={LABEL_MAX_LENGTH}
              labels={chosen.labels}
              defaultValue={error?.label ?? start?.label ?? ""}
              onValueChange={(text) => {
                setLabel(text);
                setReportingClass((current) => suggestClass(current, suggests(chosen, text)));
              }}
              aria-invalid={labelError !== null || undefined}
              aria-describedby={labelError !== null ? labelErrorId : undefined}
            />
            {labelError !== null && <FieldError id={labelErrorId}>{labelError}</FieldError>}
          </div>
        )}
        <div className="flex min-w-0 flex-col gap-2">
          <Label htmlFor={classId} className="leading-snug text-muted-foreground">
            <Term term="reportingClassField">{categoryApprovalFormTexts.reportingClass}</Term>
          </Label>
          <ReportingClassSelect
            id={classId}
            name="reportingClass"
            value={reportingClass.reportingClass}
            onValueChange={(value) => setReportingClass(pickClass(value))}
            invalid={classError !== null}
            describedBy={classError !== null ? classErrorId : undefined}
          />
          {classError !== null && <FieldError id={classErrorId}>{classError}</FieldError>}
        </div>
      </div>
      <input type="hidden" name="version" value={version} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <SubmitButton pending={pending} disabled={disabled} variant={variant}>
          {categoryApprovalFormTexts.submit}
        </SubmitButton>
        {extra}
      </div>
    </form>
  );
}
