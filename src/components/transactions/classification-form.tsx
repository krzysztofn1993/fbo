"use client";

// The approval of a transaction's classification in its parts card, the
// withdrawal of an approval, and the split editor. Split like the sign-in
// form: `ClassificationForm` runs the four Server Actions,
// `ClassificationFormPreview` shows made-up states in the kitchen sink, and
// both render the same view.
//
// Every action state and the message live in `ClassificationForm`, which the
// details keep mounted in one place of the parts card: an approval, its
// withdrawal or a saved split changes the state of the transaction and with it
// the forms below the message, and the message must outlast them. The split
// editor opens in place of the forms and closes once a split is saved.

import { ChevronDown, ChevronUp, CircleAlert, CircleCheck, Loader2, Split } from "lucide-react";
import { type FormEvent, type ReactNode, useActionState, useId, useState } from "react";

import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { LabelInput } from "@/components/transactions/label-input";
import { Label } from "@/components/ui/label";
import { fixedMatchTexts } from "@/i18n/pl";
import type { CategoryApprovalOption } from "@/lib/catalog/category-options";
import type { CategoryId } from "@/lib/ids";
import { cn } from "@/lib/utils";
import {
  approveCategoryAction,
  approvePartsAction,
  saveSplitAction,
  withdrawApprovalAction,
} from "@/lib/transactions/actions";
import {
  type ApprovalActionKind,
  type ApprovalActionState,
  initialApprovalActionState,
  NOT_REAPPROVABLE_MESSAGE,
} from "@/lib/transactions/approval-action-state";
import { pickClass, startClassChoice, suggestClass } from "@/lib/transactions/class-choice";
import {
  approvalActions,
  approveAsIsProblem,
  LABEL_MAX_LENGTH,
  type LabelProblem,
  refundWarning,
  suggestsBusinessTax,
} from "@/lib/transactions/classification-approval";
import type { ReportingClass } from "@/lib/transactions/filters";
import type { TransactionDetails, TransactionPartDetails } from "@/lib/transactions/queries";
import {
  initialSplitActionState,
  type SplitActionState,
} from "@/lib/transactions/split-action-state";

import { CategoryCombobox } from "./category-combobox";
import {
  FieldError,
  FieldWarning,
  REFUND_WARNING,
  ReportingClassSelect,
  SplitEditor,
} from "./split-editor";

/** What the form needs of a transaction. */
export type ClassificationTransaction = Pick<
  TransactionDetails,
  "id" | "state" | "amountMinor" | "currency" | "version"
> & {
  parts: readonly Pick<
    TransactionPartDetails,
    | "categoryId"
    | "categoryType"
    | "categoryKind"
    | "categorySelectable"
    | "categoryName"
    | "parentCategoryName"
    | "label"
    | "amountMinor"
    | "reportingClass"
    | "approved"
  >[];
};

/**
 * What the occurrence of a fixed item the transaction paid plans: for a
 * transaction without parts, the form starts at it, as a default only.
 */
export type ClassificationSuggestion = {
  categoryId: CategoryId;
  label: string | null;
  reportingClass: ReportingClass;
};

type ClassificationFormProps = {
  transaction: ClassificationTransaction;
  /** The category, label and class to start at when the transaction has no parts. */
  suggestion?: ClassificationSuggestion;
  /** The categories a part can be approved in (`categoryApprovalOptions`). */
  options: readonly CategoryApprovalOption[];
  /**
   * The labels with the business tax class in their category (`listTaxLabels`),
   * keys by `taxLabelKey`, for suggesting that class.
   */
  taxLabels: readonly string[];
};

/** The forms of the card: the three approval actions and the save of a split. */
type FormKind = ApprovalActionKind | "save-split";

export function ClassificationForm({
  transaction,
  suggestion,
  options,
  taxLabels,
}: ClassificationFormProps) {
  const [categoryState, categoryAction, categoryPending] = useActionState(
    approveCategoryAction.bind(null, transaction.id),
    initialApprovalActionState,
  );
  const [partsState, partsAction, partsPending] = useActionState(
    approvePartsAction.bind(null, transaction.id),
    initialApprovalActionState,
  );
  const [withdrawState, withdrawAction, withdrawPending] = useActionState(
    withdrawApprovalAction.bind(null, transaction.id),
    initialApprovalActionState,
  );
  const [splitState, splitAction, splitPending] = useActionState(
    saveSplitAction.bind(null, transaction.id),
    initialSplitActionState,
  );
  // The action sent last, whose outcome the message shows.
  const [last, setLast] = useState<FormKind | null>(null);
  const [editing, setEditing] = useState(false);
  // The answer to the last save of a split seen so far: a new answer that
  // saved closes the editor, which leaves the message to the card.
  const [splitAnswer, setSplitAnswer] = useState(splitState);
  if (splitState !== splitAnswer) {
    setSplitAnswer(splitState);
    if (splitState.status === "saved") {
      setEditing(false);
    }
  }

  // By kind, so a new action cannot show the state or the progress of another.
  const states: Record<ApprovalActionKind, ApprovalActionState> = {
    "approve-category": categoryState,
    "approve-parts": partsState,
    "withdraw-approval": withdrawState,
  };
  const running: Record<FormKind, boolean> = {
    "approve-category": categoryPending,
    "approve-parts": partsPending,
    "withdraw-approval": withdrawPending,
    "save-split": splitPending,
  };
  const pending = (Object.keys(running) as FormKind[]).find((kind) => running[kind]) ?? null;
  const outcome: Outcome | null =
    last === null
      ? null
      : last === "save-split"
        ? { kind: last, state: splitState }
        : { kind: last, state: states[last] };

  return (
    <ClassificationFormView
      transaction={transaction}
      suggestion={suggestion}
      options={options}
      taxLabels={taxLabels}
      outcome={outcome}
      pending={pending}
      editing={editing}
      onEdit={() => setEditing(true)}
      onCancelEdit={() => {
        setEditing(false);
        // The refusal of a split left unsaved goes with the editor.
        if (last === "save-split") {
          setLast(null);
        }
      }}
      forms={{
        "approve-category": {
          action: categoryAction,
          onSubmit: () => setLast("approve-category"),
        },
        "approve-parts": { action: partsAction, onSubmit: () => setLast("approve-parts") },
        "withdraw-approval": {
          action: withdrawAction,
          onSubmit: () => setLast("withdraw-approval"),
        },
        "save-split": { action: splitAction, onSubmit: () => setLast("save-split") },
      }}
    />
  );
}

/** A made-up answer for the kitchen sink: to an approval action, or to the save of a split. */
type PreviewOutcome =
  | { kind?: ApprovalActionKind; state?: ApprovalActionState }
  | { kind: "save-split"; state?: SplitActionState };

function previewOutcome(preview: PreviewOutcome): { kind: FormKind; outcome: Outcome | null } {
  if (preview.kind === "save-split") {
    const state = preview.state ?? initialSplitActionState;
    return {
      kind: "save-split",
      outcome: state.status === "idle" ? null : { kind: "save-split", state },
    };
  }
  const kind = preview.kind ?? "approve-category";
  const state = preview.state ?? initialApprovalActionState;
  return { kind, outcome: state.status === "idle" ? null : { kind, state } };
}

/**
 * The form with a made-up outcome for the kitchen sink: `state` as the answer
 * to the action `kind`, or that action still running with `pending`. It never
 * submits: the fields keep what is chosen, and the buttons do nothing but open
 * and close the split editor.
 */
export function ClassificationFormPreview({
  transaction,
  suggestion,
  options,
  taxLabels = [],
  pending = false,
  ...preview
}: Omit<ClassificationFormProps, "taxLabels"> & {
  /** None unless a sample needs the class suggested. */
  taxLabels?: readonly string[];
  pending?: boolean;
} & PreviewOutcome) {
  const [editing, setEditing] = useState(false);
  const preventSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
  };
  const { kind, outcome } = previewOutcome(preview);
  return (
    <ClassificationFormView
      transaction={transaction}
      suggestion={suggestion}
      options={options}
      taxLabels={taxLabels}
      outcome={outcome}
      pending={pending ? kind : null}
      editing={editing}
      onEdit={() => setEditing(true)}
      onCancelEdit={() => setEditing(false)}
      forms={{
        "approve-category": { onSubmit: preventSubmit },
        "approve-parts": { onSubmit: preventSubmit },
        "withdraw-approval": { onSubmit: preventSubmit },
        "save-split": { onSubmit: preventSubmit },
      }}
    />
  );
}

type FormBinding = {
  action?: (formData: FormData) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
};

type Outcome =
  | { kind: ApprovalActionKind; state: ApprovalActionState }
  | { kind: "save-split"; state: SplitActionState };

type ViewProps = {
  transaction: ClassificationTransaction;
  suggestion?: ClassificationSuggestion;
  options: readonly CategoryApprovalOption[];
  taxLabels: readonly string[];
  /** The outcome of the action sent last; none before the first. */
  outcome: Outcome | null;
  /** The action running, if any. */
  pending: FormKind | null;
  /** The split editor is open in place of the forms. */
  editing: boolean;
  onEdit: () => void;
  onCancelEdit: () => void;
  forms: Record<FormKind, FormBinding>;
};

/**
 * Why "Approve" is missing for one part when only its label stands in the way
 * (a label of the old version may be longer than a label may be now): it is
 * fixed in the field below. A split is changed in the split editor.
 */
function labelHint(problem: LabelProblem): string {
  return problem === "label-too-long"
    ? `Etykieta jest dłuższa niż ${LABEL_MAX_LENGTH} znaków. Skróć ją w polu „Etykieta” i zatwierdź kategorię.`
    : "Ta kategoria wymaga etykiety. Wpisz ją w polu „Etykieta” i zatwierdź kategorię.";
}

function ClassificationFormView({
  transaction,
  suggestion,
  options,
  taxLabels,
  outcome,
  pending,
  editing,
  onEdit,
  onCancelEdit,
  forms,
}: ViewProps) {
  const { parts } = transaction;
  const actions = approvalActions(transaction.amountMinor, parts);
  const asIsProblem = approveAsIsProblem(transaction.amountMinor, parts);
  const labelProblem =
    asIsProblem === "label-required" || asIsProblem === "label-too-long" ? asIsProblem : null;
  // A message from before a new submit would be stale while it runs.
  const shown = pending === null ? outcome : null;
  const categoryOutcome =
    shown?.kind === "approve-category" && shown.state.status === "error" ? shown.state : null;
  const splitOutcome =
    shown?.kind === "save-split" && shown.state.status === "error" ? shown.state : null;
  // The editor shows the general refusal of a split itself, above its parts.
  const generalError =
    shown !== null &&
    shown.kind !== "save-split" &&
    shown.state.status === "error" &&
    shown.state.field === undefined
      ? shown.state.message
      : null;

  const approveForm = (
    <ApproveForm
      transaction={transaction}
      binding={forms["approve-parts"]}
      pending={pending}
    />
  );
  // With the approval of an approved transaction: the button to withdraw it,
  // or why it cannot be withdrawn.
  const withdrawal =
    transaction.state !== "approved" ? null : actions.withdraw ? (
      <WithdrawForm
        transaction={transaction}
        binding={forms["withdraw-approval"]}
        pending={pending}
      />
    ) : (
      <p className="text-sm text-muted-foreground">{NOT_REAPPROVABLE_MESSAGE}</p>
    );
  // Opens the split editor: a split of the whole amount, or a change of one.
  const splitButton = (
    <Button
      type="button"
      variant="outline"
      className="w-full sm:w-auto"
      disabled={pending !== null}
      onClick={onEdit}
    >
      <Split aria-hidden="true" data-icon="inline-start" />
      {parts.length >= 2 ? "Zmień podział" : "Podziel"}
    </Button>
  );
  const categoryForm = (primary: boolean, extra?: ReactNode) => (
    <CategoryForm
      // Starts again when a match of a fixed item comes or goes, so a choice
      // it preset never stays as if the user had made it.
      key={
        suggestion === undefined
          ? "no-suggestion"
          : `${suggestion.categoryId}:${suggestion.label ?? ""}:${suggestion.reportingClass}`
      }
      transaction={transaction}
      suggestion={suggestion}
      options={options}
      taxLabels={taxLabels}
      binding={forms["approve-category"]}
      pending={pending}
      error={categoryOutcome}
      primary={primary}
      extra={extra}
    />
  );

  let body: ReactNode;
  if (editing) {
    body = (
      <SplitEditor
        transaction={transaction}
        options={options}
        taxLabels={taxLabels}
        action={forms["save-split"].action}
        onSubmit={forms["save-split"].onSubmit}
        error={splitOutcome}
        pending={pending === "save-split"}
        onCancel={onCancelEdit}
      />
    );
  } else if (!actions.assignCategory) {
    // A split: approved as it is when it can be, changed in the editor, and
    // when approved its approval withdrawn.
    body = (
      <>
        {actions.approveAsIs && approveForm}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          {splitButton}
          {withdrawal}
        </div>
      </>
    );
  } else if (transaction.state === "approved") {
    body = (
      <Collapsible className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <CollapsibleTrigger asChild>
            <Button type="button" variant="ghost" className="w-full px-2 sm:w-auto">
              {/* Swapped, not rotated: a rotation caught mid-way shows a corner. */}
              <ChevronDown
                aria-hidden="true"
                data-icon="inline-start"
                className="group-data-[state=open]/button:hidden"
              />
              <ChevronUp
                aria-hidden="true"
                data-icon="inline-start"
                className="hidden group-data-[state=open]/button:block"
              />
              Zmień kategorię
            </Button>
          </CollapsibleTrigger>
          {splitButton}
          {withdrawal}
        </div>
        <CollapsibleContent>{categoryForm(true)}</CollapsibleContent>
      </Collapsible>
    );
  } else if (actions.approveAsIs) {
    // One part waiting for review: its category approved as it is first, a
    // change or a split below.
    body = (
      <>
        {approveForm}
        <div className="flex flex-col gap-4">
          <h3 className="font-heading text-base font-medium">Zmień kategorię</h3>
          {categoryForm(false, splitButton)}
        </div>
      </>
    );
  } else if (labelProblem !== null) {
    // One part waiting for review whose label cannot be approved as it is.
    body = (
      <>
        <p className="text-sm text-muted-foreground">{labelHint(labelProblem)}</p>
        {categoryForm(true, splitButton)}
      </>
    );
  } else {
    body = categoryForm(true, splitButton);
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Always there, so a screen reader announces the message when it appears. */}
      <div role="status" className="empty:hidden">
        {shown?.state.status === "saved" && (
          <p className="flex items-start gap-2 rounded-lg bg-success px-4 py-3 text-sm font-medium text-success-foreground">
            <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {shown.state.message}
          </p>
        )}
      </div>
      {generalError !== null && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>{generalError}</AlertTitle>
        </Alert>
      )}
      {body}
    </div>
  );
}

function SubmitButton({
  pending,
  disabled,
  variant = "default",
  pendingText = "Zatwierdzanie…",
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

function categoryPath({
  categoryName,
  parentCategoryName,
}: Pick<TransactionPartDetails, "categoryName" | "parentCategoryName">): string {
  return parentCategoryName === null ? categoryName : `${parentCategoryName} / ${categoryName}`;
}

/**
 * "Approve" for parts that can be approved as they are: one part next to the
 * name of its category, a split with a word on its sum.
 */
function ApproveForm({
  transaction,
  binding,
  pending,
}: {
  transaction: ClassificationTransaction;
  binding: FormBinding;
  pending: FormKind | null;
}) {
  const only = transaction.parts.length === 1 ? transaction.parts[0] : undefined;
  return (
    <form
      action={binding.action}
      onSubmit={binding.onSubmit}
      aria-busy={pending === "approve-parts"}
      className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
    >
      {only === undefined ? (
        <p className="text-sm text-muted-foreground">
          Części sumują się do kwoty transakcji i można je zatwierdzić bez zmian.
        </p>
      ) : (
        <p className="flex min-w-0 flex-col gap-1">
          <span className="text-sm text-muted-foreground">Podpowiedziana kategoria</span>
          <span className="fbo-label font-medium">
            {categoryPath(only)}
            {only.label !== null && (
              <span className="font-normal text-muted-foreground"> · {only.label}</span>
            )}
          </span>
        </p>
      )}
      <input type="hidden" name="version" value={transaction.version} />
      <SubmitButton pending={pending === "approve-parts"} disabled={pending !== null}>
        Zatwierdź
      </SubmitButton>
    </form>
  );
}

/**
 * "Withdraw approval" of an approved transaction whose parts could be approved
 * again unchanged: the parts stay, only their approval goes.
 */
function WithdrawForm({
  transaction,
  binding,
  pending,
}: {
  transaction: ClassificationTransaction;
  binding: FormBinding;
  pending: FormKind | null;
}) {
  return (
    <form
      action={binding.action}
      onSubmit={binding.onSubmit}
      aria-busy={pending === "withdraw-approval"}
      className="flex flex-col sm:shrink-0"
    >
      <input type="hidden" name="version" value={transaction.version} />
      <SubmitButton
        pending={pending === "withdraw-approval"}
        disabled={pending !== null}
        variant="outline"
        pendingText="Cofanie…"
      >
        Cofnij zatwierdzenie
      </SubmitButton>
    </form>
  );
}

/**
 * "Approve category": the whole amount in the chosen category, with a label
 * for a labeled one and a reporting class. Starts at the category, label and
 * class of the only part when its category can be chosen. The label is checked
 * by the server only, so its message reaches the field; a refused label comes
 * back in `error`, as React empties the fields after an action. An inflow in an
 * expense category gets the refund warning, and a label with the business tax
 * class in its category suggests that class until a class is picked. A
 * transaction without parts that paid an occurrence of a fixed item starts at
 * what the occurrence plans (`suggestion`), with a note saying where it comes
 * from; it is saved only by "Zatwierdź kategorię", as any choice.
 */
function CategoryForm({
  transaction,
  suggestion,
  options,
  taxLabels,
  binding,
  pending,
  error,
  primary,
  extra,
}: {
  transaction: ClassificationTransaction;
  suggestion?: ClassificationSuggestion;
  options: readonly CategoryApprovalOption[];
  taxLabels: readonly string[];
  binding: FormBinding;
  pending: FormKind | null;
  /** The refusal of the last "approve category", if that was the last action. */
  error: Extract<ApprovalActionState, { status: "error" }> | null;
  /** The main action of the card; otherwise next to "Approve". */
  primary: boolean;
  /** Next to the submit button, such as the button that opens the split editor. */
  extra?: ReactNode;
}) {
  const id = useId();
  const hint = transaction.parts.length === 0 ? suggestion : undefined;
  // The only part, or what the fixed item plans for a transaction without parts.
  const only =
    transaction.parts.length === 1
      ? transaction.parts[0]
      : hint === undefined
        ? undefined
        : { ...hint, approved: false };
  const preset = options.find((option) => option.id === only?.categoryId);
  const hinted = hint !== undefined && preset !== undefined;
  const [chosen, setChosen] = useState<CategoryApprovalOption | undefined>(preset);
  // The label as typed, for the class suggestion; the field itself is reset
  // by React after an action and shows `error.label` then.
  const [label, setLabel] = useState(error?.label ?? only?.label ?? "");
  const taxLabelSet = new Set(taxLabels);
  const suggests = (option: CategoryApprovalOption | undefined, text: string) =>
    suggestsBusinessTax(taxLabelSet, option?.id ?? null, option?.type === "labeled" ? text : null);
  // A part not yet approved takes the suggestion from the start; an approved
  // one keeps the class it was approved with, as picked (`startClassChoice`).
  const [reportingClass, setReportingClass] = useState(() =>
    startClassChoice(only?.reportingClass ?? "standard", {
      approved: only?.approved ?? false,
      suggests: only !== undefined && suggests(preset, only.label ?? ""),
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
      aria-busy={pending === "approve-category"}
      className="flex flex-col gap-4"
    >
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <CategoryCombobox
            name="categoryId"
            label="Kategoria"
            // Muted, as the labels "Etykieta" and "Klasa" next to it.
            labelTone="muted"
            options={options}
            defaultValue={preset?.id}
            emptyLabel="Wybierz kategorię"
            emptyChoosable={false}
            invalid={categoryError !== null}
            describedBy={categoryError !== null ? categoryErrorId : undefined}
            onValueChange={(option) => {
              setChosen(option);
              setReportingClass((current) => suggestClass(current, suggests(option, label)));
            }}
          />
          {hinted && (
            <p className="text-sm text-muted-foreground">{fixedMatchTexts.classificationHint}</p>
          )}
          {categoryError !== null && <FieldError id={categoryErrorId}>{categoryError}</FieldError>}
          {chosen !== undefined && refundWarning(transaction.amountMinor, chosen.kind) && (
            <FieldWarning>{REFUND_WARNING}</FieldWarning>
          )}
        </div>
        {chosen?.type === "labeled" && (
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor={labelId} className="leading-snug text-muted-foreground">
              Etykieta
            </Label>
            <LabelInput
              id={labelId}
              name="label"
              maxLength={LABEL_MAX_LENGTH}
              labels={chosen.labels}
              defaultValue={error?.label ?? only?.label ?? ""}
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
            Klasa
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
      <input type="hidden" name="version" value={transaction.version} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <SubmitButton
          pending={pending === "approve-category"}
          disabled={pending !== null}
          variant={primary ? "default" : "outline"}
        >
          Zatwierdź kategorię
        </SubmitButton>
        {extra}
      </div>
    </form>
  );
}
