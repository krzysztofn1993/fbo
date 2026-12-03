"use client";

// The approval of a transaction's classification in its parts card, and the
// withdrawal of an approval. Split like the sign-in form: `ClassificationForm`
// runs the three Server Actions, `ClassificationFormPreview` shows made-up
// states in the kitchen sink, and both render the same view.
//
// Every action state and the message live in `ClassificationForm`, which the
// details keep mounted in one place of the parts card: an approval or its
// withdrawal changes the state of the transaction and with it the forms below
// the message, and the message must outlast them.

import { ChevronDown, ChevronUp, CircleAlert, CircleCheck, Loader2 } from "lucide-react";
import { type FormEvent, type ReactNode, useActionState, useId, useState } from "react";

import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CategoryApprovalOption } from "@/lib/catalog/category-options";
import { cn } from "@/lib/utils";
import {
  approveCategoryAction,
  approvePartsAction,
  withdrawApprovalAction,
} from "@/lib/transactions/actions";
import {
  type ApprovalActionKind,
  type ApprovalActionState,
  initialApprovalActionState,
  NOT_REAPPROVABLE_MESSAGE,
} from "@/lib/transactions/approval-action-state";
import {
  approvalActions,
  approveAsIsProblem,
  type CategoryType,
  LABEL_MAX_LENGTH,
  type LabelProblem,
} from "@/lib/transactions/classification-approval";
import type { TransactionDetails, TransactionPartDetails } from "@/lib/transactions/queries";

import { CategoryCombobox } from "./category-combobox";

/** What the form needs of a transaction. */
export type ClassificationTransaction = Pick<
  TransactionDetails,
  "id" | "state" | "amountMinor" | "version"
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

type ClassificationFormProps = {
  transaction: ClassificationTransaction;
  /** The categories a part can be approved in (`categoryApprovalOptions`). */
  options: readonly CategoryApprovalOption[];
  /**
   * The labels with the business tax class in their category (`listTaxLabels`),
   * keys by `taxLabelKey`, for suggesting that class.
   */
  taxLabels: readonly string[];
};

export function ClassificationForm({ transaction, options, taxLabels }: ClassificationFormProps) {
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
  // The action sent last, whose outcome the message shows.
  const [last, setLast] = useState<ApprovalActionKind | null>(null);

  // By kind, so a new action cannot show the state or the progress of another.
  const states: Record<ApprovalActionKind, ApprovalActionState> = {
    "approve-category": categoryState,
    "approve-parts": partsState,
    "withdraw-approval": withdrawState,
  };
  const running: Record<ApprovalActionKind, boolean> = {
    "approve-category": categoryPending,
    "approve-parts": partsPending,
    "withdraw-approval": withdrawPending,
  };
  const pending =
    (Object.keys(running) as ApprovalActionKind[]).find((kind) => running[kind]) ?? null;
  const outcome = last === null ? null : { kind: last, state: states[last] };

  return (
    <ClassificationFormView
      transaction={transaction}
      options={options}
      taxLabels={taxLabels}
      outcome={outcome}
      pending={pending}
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
      }}
    />
  );
}

/**
 * The form with a made-up outcome for the kitchen sink: `state` as the answer
 * to the action `kind`, or that action still running with `pending`. It never
 * submits: the fields keep what is chosen, and the buttons do nothing.
 */
export function ClassificationFormPreview({
  transaction,
  options,
  taxLabels = [],
  state = initialApprovalActionState,
  kind = "approve-category",
  pending = false,
}: Omit<ClassificationFormProps, "taxLabels"> & {
  /** None unless a sample needs the class suggested. */
  taxLabels?: readonly string[];
  state?: ApprovalActionState;
  kind?: ApprovalActionKind;
  pending?: boolean;
}) {
  const preventSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
  };
  return (
    <ClassificationFormView
      transaction={transaction}
      options={options}
      taxLabels={taxLabels}
      outcome={state.status === "idle" ? null : { kind, state }}
      pending={pending ? kind : null}
      forms={{
        "approve-category": { onSubmit: preventSubmit },
        "approve-parts": { onSubmit: preventSubmit },
        "withdraw-approval": { onSubmit: preventSubmit },
      }}
    />
  );
}

type FormBinding = {
  action?: (formData: FormData) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
};

type Outcome = { kind: ApprovalActionKind; state: ApprovalActionState };

type ViewProps = {
  transaction: ClassificationTransaction;
  options: readonly CategoryApprovalOption[];
  taxLabels: readonly string[];
  /** The outcome of the action sent last; none before the first. */
  outcome: Outcome | null;
  /** The action running, if any. */
  pending: ApprovalActionKind | null;
  forms: Record<ApprovalActionKind, FormBinding>;
};

/**
 * Why "Approve" is missing when only the label of a part stands in the way (a
 * label of the old version may be longer than a label may be now): with one
 * part it is fixed in the field below, a split cannot be changed here.
 */
function labelHint(problem: LabelProblem, split: boolean): string {
  if (problem === "label-too-long") {
    return split
      ? `Etykieta jednej z części jest dłuższa niż ${LABEL_MAX_LENGTH} znaków i nie da się jej tu skrócić, więc tej transakcji nie można tu zatwierdzić.`
      : `Etykieta jest dłuższa niż ${LABEL_MAX_LENGTH} znaków. Skróć ją w polu „Etykieta” i zatwierdź kategorię.`;
  }
  return split
    ? "Jednej z części brakuje etykiety i nie da się jej tu uzupełnić, więc tej transakcji nie można tu zatwierdzić."
    : "Ta kategoria wymaga etykiety. Wpisz ją w polu „Etykieta” i zatwierdź kategorię.";
}

function ClassificationFormView({ transaction, options, outcome, pending, forms }: ViewProps) {
  const { parts } = transaction;
  const actions = approvalActions(transaction.amountMinor, parts);
  const asIsProblem = approveAsIsProblem(transaction.amountMinor, parts);
  const labelProblem =
    asIsProblem === "label-required" || asIsProblem === "label-too-long" ? asIsProblem : null;
  // A message from before a new submit would be stale while it runs.
  const shown = pending === null ? outcome : null;
  const categoryOutcome =
    shown?.kind === "approve-category" && shown.state.status === "error" ? shown.state : null;
  const generalError =
    shown?.state.status === "error" && shown.state.field === undefined ? shown.state.message : null;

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
  const categoryForm = (primary: boolean) => (
    <CategoryForm
      transaction={transaction}
      options={options}
      binding={forms["approve-category"]}
      pending={pending}
      error={categoryOutcome}
      primary={primary}
    />
  );

  let body: ReactNode;
  if (!actions.assignCategory) {
    // A split: approved as it is, or not here at all (S-06); an approved one
    // can have its approval withdrawn.
    const note = (
      <p className="text-sm text-muted-foreground">
        {labelProblem === null ? "Podziału nie można tu zmienić." : labelHint(labelProblem, true)}
      </p>
    );
    body = actions.approveAsIs ? (
      approveForm
    ) : withdrawal === null ? (
      note
    ) : (
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        {note}
        {withdrawal}
      </div>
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
          {withdrawal}
        </div>
        <CollapsibleContent>{categoryForm(true)}</CollapsibleContent>
      </Collapsible>
    );
  } else if (actions.approveAsIs) {
    // One part waiting for review: its category approved as it is first, a
    // change below.
    body = (
      <>
        {approveForm}
        <div className="flex flex-col gap-4">
          <h3 className="font-heading text-base font-medium">Zmień kategorię</h3>
          {categoryForm(false)}
        </div>
      </>
    );
  } else if (labelProblem !== null) {
    // One part waiting for review whose label cannot be approved as it is.
    body = (
      <>
        <p className="text-sm text-muted-foreground">{labelHint(labelProblem, false)}</p>
        {categoryForm(true)}
      </>
    );
  } else {
    body = categoryForm(true);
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
  pending: ApprovalActionKind | null;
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
  pending: ApprovalActionKind | null;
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
 * for a labeled one. Starts at the category of the only part when it can be
 * chosen. The label is checked by the server only, so its message reaches the
 * field; a refused label comes back in `error`, as React empties the fields
 * after an action.
 */
function CategoryForm({
  transaction,
  options,
  binding,
  pending,
  error,
  primary,
}: {
  transaction: ClassificationTransaction;
  options: readonly CategoryApprovalOption[];
  binding: FormBinding;
  pending: ApprovalActionKind | null;
  /** The refusal of the last "approve category", if that was the last action. */
  error: Extract<ApprovalActionState, { status: "error" }> | null;
  /** The main action of the card; otherwise next to "Approve". */
  primary: boolean;
}) {
  const id = useId();
  const only = transaction.parts.length === 1 ? transaction.parts[0] : undefined;
  const preset = options.find((option) => option.id === only?.categoryId);
  const [type, setType] = useState<CategoryType | undefined>(preset?.type);

  const categoryErrorId = `${id}-category-error`;
  const labelId = `${id}-label`;
  const labelErrorId = `${id}-label-error`;
  const categoryError = error?.field === "categoryId" ? error.message : null;
  const labelError = error?.field === "label" ? error.message : null;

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
            options={options}
            defaultValue={preset?.id}
            emptyLabel="Wybierz kategorię"
            emptyChoosable={false}
            invalid={categoryError !== null}
            describedBy={categoryError !== null ? categoryErrorId : undefined}
            onValueChange={(option) => setType(option?.type)}
          />
          {categoryError !== null && <FieldError id={categoryErrorId}>{categoryError}</FieldError>}
        </div>
        {type === "labeled" && (
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor={labelId} className="leading-snug text-muted-foreground">
              Etykieta
            </Label>
            <Input
              id={labelId}
              name="label"
              type="text"
              autoComplete="off"
              maxLength={LABEL_MAX_LENGTH}
              defaultValue={error?.label ?? only?.label ?? ""}
              aria-invalid={labelError !== null || undefined}
              aria-describedby={labelError !== null ? labelErrorId : undefined}
            />
            {labelError !== null && <FieldError id={labelErrorId}>{labelError}</FieldError>}
          </div>
        )}
      </div>
      <input type="hidden" name="version" value={transaction.version} />
      {/* The class of the only part stays until the form lets it be chosen. */}
      <input type="hidden" name="reportingClass" value={only?.reportingClass ?? "standard"} />
      <SubmitButton
        pending={pending === "approve-category"}
        disabled={pending !== null}
        variant={primary ? "default" : "outline"}
        className="sm:self-start"
      >
        Zatwierdź kategorię
      </SubmitButton>
    </form>
  );
}

/** Why a field was refused, below it; the field points here with `aria-describedby`. */
function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" className="flex items-start gap-2 text-sm text-warning-foreground">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {children}
    </p>
  );
}
