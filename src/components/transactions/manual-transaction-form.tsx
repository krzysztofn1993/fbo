"use client";

// A transaction added by hand (a cash payment, say): the form of the page
// "Nowa transakcja" (account, booking date, direction, amount without a sign,
// description, comment and an optional category with its label and reporting
// class), the fields such a transaction keeps open in its settings card (date,
// direction, amount, description) and the card that deletes it. With a
// category the transaction is approved at once; without one it waits for its
// classification. Each form has a view that takes its state as props, so the
// kitchen sink shows the states with made-up data and a form that never
// submits.

import { CircleAlert, Loader2, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import {
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
  useActionState,
  useId,
  useState,
} from "react";

import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { manualDirectionNames } from "@/i18n/pl";
import type { CategoryApprovalOption } from "@/lib/catalog/category-options";
import type { AccountListItem } from "@/lib/catalog/queries";
import type { CategoryId } from "@/lib/ids";
import { AMOUNT_INPUT_MAX_LENGTH } from "@/lib/money/parse";
import {
  createManualTransactionAction,
  deleteManualTransactionAction,
} from "@/lib/transactions/actions";
import { pickClass, startClassChoice, suggestClass } from "@/lib/transactions/class-choice";
import {
  LABEL_MAX_LENGTH,
  refundWarning,
  suggestsBusinessTax,
} from "@/lib/transactions/classification-approval";
import { COMMENT_MAX_LENGTH } from "@/lib/transactions/comment";
import {
  type DeleteTransactionActionState,
  initialDeleteTransactionActionState,
  initialNewTransactionActionState,
  type NewTransactionActionState,
  type NewTransactionField,
} from "@/lib/transactions/manual-action-state";
import {
  DESCRIPTION_MAX_LENGTH,
  MANUAL_DIRECTIONS,
  type ManualDirection,
} from "@/lib/transactions/manual-fields";
import type { ManualField, ManualTypedValues } from "@/lib/transactions/settings-action-state";
import { cn } from "@/lib/utils";

import { CategoryCombobox } from "./category-combobox";
import {
  FieldError,
  FieldWarning,
  LabelSuggestions,
  labelSuggestionsList,
  REFUND_WARNING,
  ReportingClassSelect,
} from "./split-editor";

/** An account to add the transaction to. */
type AccountOption = Pick<AccountListItem, "id" | "name" | "currency">;

/** How a view submits: through its action, or not at all in the kitchen sink. */
type Submit = {
  action?: (formData: FormData) => void;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
};

const preventSubmit: Submit = {
  onSubmit: (event) => {
    event.preventDefault();
  },
};

function Spinner() {
  return (
    <Loader2
      aria-hidden="true"
      data-icon="inline-start"
      className="animate-spin motion-reduce:animate-none"
    />
  );
}

/**
 * React resets a form after its action to the defaults of its fields, and a
 * list keeps the option it was first shown with as its default: the default
 * follows the choice, so a refused save keeps what was chosen.
 */
function keepChoice(event: ChangeEvent<HTMLSelectElement>): void {
  for (const option of event.currentTarget.options) {
    option.defaultSelected = option.selected;
  }
}

/** The same for a group of radio buttons: the default follows the choice. */
function keepRadioChoice(event: ChangeEvent<HTMLInputElement>): void {
  const group = event.currentTarget.form?.elements.namedItem(event.currentTarget.name);
  if (group instanceof RadioNodeList) {
    for (const radio of group) {
      if (radio instanceof HTMLInputElement) {
        radio.defaultChecked = radio.checked;
      }
    }
  }
}

/** A refusal that names no field, above the form. */
function GeneralError({ message }: { message: string | null }) {
  if (message === null) {
    return null;
  }
  return (
    <Alert variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertTitle>{message}</AlertTitle>
    </Alert>
  );
}

/**
 * A field with its label, its refusal and a note under it; the control gets
 * its ID and the IDs that describe it.
 */
function Field({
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
  children: (control: {
    id: string;
    describedBy: string | undefined;
    invalid: boolean;
  }) => ReactNode;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  const noteId = `${id}-note`;
  const describedBy =
    [error !== null ? errorId : null, note !== undefined ? noteId : null]
      .filter((part) => part !== null)
      .join(" ") || undefined;
  return (
    <div className={className ?? "flex min-w-0 flex-col gap-2"}>
      <Label htmlFor={id}>{label}</Label>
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
 * "Wydatek / Wpływ" as two radio buttons drawn as one switch, the chosen one
 * filled. Works without JavaScript; the choice survives the reset of the form
 * after its action (`keepRadioChoice`).
 */
function DirectionField({
  defaultValue,
  error,
  onValueChange,
}: {
  defaultValue: ManualDirection | null;
  error: string | null;
  onValueChange?: (direction: ManualDirection) => void;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <fieldset
      className="flex min-w-0 flex-col gap-2"
      aria-describedby={error !== null ? errorId : undefined}
    >
      <legend className="mb-2 text-sm leading-none font-medium">Kierunek</legend>
      <div
        className={cn(
          "grid h-11 w-full grid-cols-2 gap-1 rounded-lg border border-input p-1 md:h-10 dark:bg-input/30",
          error !== null && "border-destructive ring-3 ring-destructive/20",
        )}
      >
        {MANUAL_DIRECTIONS.map((direction) => (
          <label
            key={direction}
            className="flex cursor-pointer items-center justify-center rounded-md px-3 text-base text-muted-foreground transition-colors select-none hover:text-foreground has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50 md:text-sm"
          >
            <input
              type="radio"
              name="direction"
              value={direction}
              defaultChecked={defaultValue === direction}
              onChange={(event) => {
                keepRadioChoice(event);
                onValueChange?.(direction);
              }}
              className="sr-only"
            />
            {manualDirectionNames[direction]}
          </label>
        ))}
      </div>
      {error !== null && <FieldError id={errorId}>{error}</FieldError>}
    </fieldset>
  );
}

/** The fields of a transaction added by hand before anything is typed. */
export type ManualFieldDefaults = ManualTypedValues & { direction: ManualDirection | null };

/**
 * The booking date, the direction, the amount without a sign (in `currency`,
 * shown next to it; none while no account is chosen) and the description,
 * each in a cell of the grid of its form.
 */
export function ManualFieldInputs({
  defaults,
  currency,
  error,
  onDirectionChange,
}: {
  defaults: ManualFieldDefaults;
  currency: string | null;
  error: (field: ManualField) => string | null;
  onDirectionChange?: (direction: ManualDirection) => void;
}) {
  return (
    <>
      <Field label="Data księgowania" error={error("bookingDate")}>
        {({ id, describedBy, invalid }) => (
          <Input
            id={id}
            name="bookingDate"
            type="date"
            min="1900-01-01"
            max="2999-12-31"
            required
            defaultValue={defaults.bookingDate}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
          />
        )}
      </Field>
      <DirectionField
        defaultValue={defaults.direction}
        error={error("direction")}
        onValueChange={onDirectionChange}
      />
      <Field
        label="Kwota"
        error={error("amount")}
        note="Bez znaku; o tym, czy to wydatek, czy wpływ, decyduje kierunek."
      >
        {({ id, describedBy, invalid }) => (
          <div className="flex items-center gap-3">
            <Input
              id={id}
              name="amount"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0,00"
              maxLength={AMOUNT_INPUT_MAX_LENGTH}
              required
              defaultValue={defaults.amount}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              className="tabular-nums"
            />
            {currency !== null && (
              <span className="text-sm font-medium text-muted-foreground">{currency}</span>
            )}
          </div>
        )}
      </Field>
      <Field label="Opis" error={error("description")}>
        {({ id, describedBy, invalid }) => (
          <Input
            id={id}
            name="description"
            type="text"
            autoComplete="off"
            // One past the limit, so a description that is too long gets its message.
            maxLength={DESCRIPTION_MAX_LENGTH + 1}
            defaultValue={defaults.description}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
          />
        )}
      </Field>
    </>
  );
}

/** The refusal of `field`, when the state names it. */
function fieldError(state: NewTransactionActionState, field: NewTransactionField): string | null {
  return state.status === "error" && state.field === field ? state.message : null;
}

/**
 * The optional category of a new transaction: the whole amount in one part,
 * with a label in a labeled category and a reporting class. An inflow in an
 * expense category gets the refund warning, and a label with the business tax
 * class in its category suggests that class until a class is picked.
 */
function CategoryFields({
  options,
  taxLabels,
  direction,
  shown,
  initialCategoryId,
  initialLabel = "",
}: {
  options: readonly CategoryApprovalOption[];
  taxLabels: readonly string[];
  direction: ManualDirection | null;
  shown: NewTransactionActionState;
  initialCategoryId?: CategoryId;
  initialLabel?: string;
}) {
  const id = useId();
  const typedLabel = shown.status === "error" ? (shown.values?.label ?? "") : initialLabel;
  const [chosen, setChosen] = useState<CategoryApprovalOption | undefined>(() =>
    options.find((option) => option.id === initialCategoryId),
  );
  const [label, setLabel] = useState(typedLabel);
  const taxLabelSet = new Set(taxLabels);
  const suggests = (option: CategoryApprovalOption | undefined, text: string) =>
    suggestsBusinessTax(taxLabelSet, option?.id ?? null, option?.type === "labeled" ? text : null);
  const [reportingClass, setReportingClass] = useState(() =>
    startClassChoice("standard", { approved: false, suggests: false }),
  );
  const categoryError = fieldError(shown, "categoryId");
  const labelError = fieldError(shown, "label");
  const classError = fieldError(shown, "reportingClass");
  const categoryErrorId = `${id}-category-error`;
  const labelId = `${id}-label`;
  const labelErrorId = `${id}-label-error`;
  const labelsId = `${id}-labels`;
  const classId = `${id}-class`;
  const classErrorId = `${id}-class-error`;
  // The sign only matters for the warning: an inflow, as the rule reads it.
  const inflow = direction === "income" ? 1n : -1n;

  return (
    <fieldset className="flex min-w-0 flex-col gap-4">
      <legend className="mb-1 font-heading text-base font-medium">Kategoria (opcjonalnie)</legend>
      <p className="text-sm text-muted-foreground">
        Z kategorią transakcja jest od razu zatwierdzona. Bez niej czeka na klasyfikację.
      </p>
      <div className="grid items-start gap-5 md:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <CategoryComboboxField
            options={options}
            defaultValue={chosen?.id}
            invalid={categoryError !== null}
            describedBy={categoryError !== null ? categoryErrorId : undefined}
            onValueChange={(option) => {
              setChosen(option);
              setReportingClass((current) => suggestClass(current, suggests(option, label)));
            }}
          />
          {categoryError !== null && <FieldError id={categoryErrorId}>{categoryError}</FieldError>}
          {chosen !== undefined && refundWarning(inflow, chosen.kind) && (
            <FieldWarning>{REFUND_WARNING}</FieldWarning>
          )}
        </div>
        {chosen?.type === "labeled" && (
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
              list={labelSuggestionsList(labelsId, chosen.labels)}
              defaultValue={typedLabel}
              onChange={(event) => {
                const text = event.target.value;
                setLabel(text);
                setReportingClass((current) => suggestClass(current, suggests(chosen, text)));
              }}
              aria-invalid={labelError !== null || undefined}
              aria-describedby={labelError !== null ? labelErrorId : undefined}
            />
            <LabelSuggestions id={labelsId} labels={chosen.labels} />
            {labelError !== null && <FieldError id={labelErrorId}>{labelError}</FieldError>}
          </div>
        )}
        {chosen !== undefined && (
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
        )}
      </div>
    </fieldset>
  );
}

/** The category field of a new transaction; the empty choice is a transaction without one. */
function CategoryComboboxField({
  options,
  defaultValue,
  invalid,
  describedBy,
  onValueChange,
}: {
  options: readonly CategoryApprovalOption[];
  defaultValue: CategoryId | undefined;
  invalid: boolean;
  describedBy: string | undefined;
  onValueChange: (option: CategoryApprovalOption | undefined) => void;
}) {
  return (
    <CategoryCombobox
      name="categoryId"
      label="Kategoria"
      options={options}
      defaultValue={defaultValue}
      emptyLabel="Bez kategorii"
      invalid={invalid}
      describedBy={describedBy}
      onValueChange={onValueChange}
    />
  );
}

/** The fields of a new transaction before anything is typed: an expense of today. */
function newTransactionDefaults(today: string): ManualFieldDefaults {
  return { bookingDate: today, direction: "expense", amount: "", description: "" };
}

function NewTransactionFormView({
  accounts,
  options,
  taxLabels,
  today,
  state,
  pending,
  submit,
  initial,
}: NewTransactionFormProps & {
  state: NewTransactionActionState;
  pending: boolean;
  submit: Submit;
  /** What the kitchen sink shows chosen and typed at the start. */
  initial?: NewTransactionInitial;
}) {
  // A message from before a new submit would be stale while it runs.
  const shown = pending ? initialNewTransactionActionState : state;
  const typed = shown.status === "error" ? shown.values : undefined;
  const defaults = { ...newTransactionDefaults(today), ...initial?.fields };
  // The only account is chosen at once; with several, one is chosen first.
  const [accountId, setAccountId] = useState<string>(
    initial?.accountId ?? (accounts.length === 1 ? accounts[0].id : ""),
  );
  const [direction, setDirection] = useState<ManualDirection | null>(defaults.direction);
  const currency = accounts.find((account) => account.id === accountId)?.currency ?? null;
  const general = shown.status === "error" && shown.field === undefined ? shown.message : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-heading text-base">Dane transakcji</CardTitle>
        <CardDescription>
          Transakcję dodaną ręcznie można później poprawić albo usunąć.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          action={submit.action}
          onSubmit={submit.onSubmit}
          aria-busy={pending}
          aria-label="Nowa transakcja"
          className="flex flex-col gap-6"
        >
          <GeneralError message={general} />
          <div className="grid gap-5 md:grid-cols-2">
            <Field
              label="Konto"
              error={fieldError(shown, "accountId")}
              className="flex min-w-0 flex-col gap-2 md:col-span-2"
            >
              {({ id, describedBy, invalid }) => (
                <NativeSelect
                  id={id}
                  name="accountId"
                  defaultValue={accountId}
                  onChange={(event) => {
                    keepChoice(event);
                    setAccountId(event.currentTarget.value);
                  }}
                  required
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  className="w-full md:w-1/2"
                >
                  <NativeSelectOption value="" disabled>
                    Wybierz konto
                  </NativeSelectOption>
                  {accounts.map((account) => (
                    <NativeSelectOption key={account.id} value={account.id}>
                      {account.name} ({account.currency})
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
            </Field>
            <ManualFieldInputs
              defaults={{ ...defaults, ...typed }}
              currency={currency}
              error={(field) => fieldError(shown, field)}
              onDirectionChange={setDirection}
            />
            <Field
              label="Komentarz"
              error={fieldError(shown, "comment")}
              note={`Najwyżej ${COMMENT_MAX_LENGTH} znaków.`}
              className="flex min-w-0 flex-col gap-2 md:col-span-2"
            >
              {({ id, describedBy, invalid }) => (
                <Textarea
                  id={id}
                  name="comment"
                  rows={2}
                  // One past the limit, so a comment that is too long gets its message.
                  maxLength={COMMENT_MAX_LENGTH + 1}
                  defaultValue={typed?.comment ?? ""}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                />
              )}
            </Field>
          </div>
          <CategoryFields
            options={options}
            taxLabels={taxLabels}
            direction={direction}
            shown={shown}
            initialCategoryId={initial?.categoryId}
            initialLabel={initial?.label}
          />
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button type="submit" disabled={pending} className="w-full sm:w-auto">
              {pending ? <Spinner /> : <Plus aria-hidden="true" data-icon="inline-start" />}
              {pending ? "Dodawanie…" : "Dodaj transakcję"}
            </Button>
            <Button asChild variant="outline" className="w-full sm:w-auto">
              <Link href="/transactions">Anuluj</Link>
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

type NewTransactionFormProps = {
  accounts: readonly AccountOption[];
  options: readonly CategoryApprovalOption[];
  taxLabels: readonly string[];
  /** The date the form starts with, `YYYY-MM-DD`: today in Poland. */
  today: string;
};

/** A choice and typed text the form starts with, for the kitchen sink. */
type NewTransactionInitial = {
  accountId?: string;
  fields?: Partial<ManualFieldDefaults>;
  categoryId?: CategoryId;
  label?: string;
};

/** The form of the page "Nowa transakcja". */
export function NewTransactionForm(props: NewTransactionFormProps) {
  const [state, action, pending] = useActionState(
    createManualTransactionAction,
    initialNewTransactionActionState,
  );
  return <NewTransactionFormView {...props} state={state} pending={pending} submit={{ action }} />;
}

/** The form "Nowa transakcja" with a made-up state; it never submits. */
export function NewTransactionFormPreview({
  state = initialNewTransactionActionState,
  ...props
}: NewTransactionFormProps & {
  state?: NewTransactionActionState;
  initial?: NewTransactionInitial;
}) {
  return (
    <NewTransactionFormView {...props} state={state} pending={false} submit={preventSubmit} />
  );
}

/** The form while the accounts and categories load. */
export function NewTransactionFormSkeleton() {
  return (
    <div aria-busy="true" aria-label="Ładowanie formularza" className="flex flex-col gap-6">
      <Skeleton className="h-200 w-full rounded-xl md:h-128" />
    </div>
  );
}

/** Without accounts there is nothing to add a transaction to. */
export function NoAccountsForTransaction() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-heading text-base">Nie ma żadnego konta</CardTitle>
        <CardDescription>
          Transakcja należy do konta. Najpierw dodaj konto, na przykład gotówkowe.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button asChild className="w-full sm:w-fit">
          <Link href="/accounts/new">
            <Plus aria-hidden="true" data-icon="inline-start" />
            Dodaj konto
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}

/** What the deletion needs of the transaction. */
type DeletedTransaction = { id: string; version: string; description: string | null };

function DeleteTransactionCardView({
  transaction,
  state,
  pending,
  submit,
  initiallyConfirming,
}: {
  transaction: DeletedTransaction;
  state: DeleteTransactionActionState;
  pending: boolean;
  submit: Submit;
  initiallyConfirming: boolean;
}) {
  const [confirming, setConfirming] = useState(initiallyConfirming);
  const questionId = useId();
  const shown = pending ? initialDeleteTransactionActionState : state;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-heading text-base">Usuń transakcję</CardTitle>
        <CardDescription>
          Usunąć można tylko transakcję dodaną ręcznie. Wpisy o niej zostaną w historii zmian.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          action={submit.action}
          onSubmit={submit.onSubmit}
          aria-busy={pending}
          aria-label="Usuwanie transakcji"
          className="flex flex-col gap-4"
        >
          <input type="hidden" name="version" value={transaction.version} />
          <GeneralError message={shown.status === "error" ? shown.message : null} />
          {confirming ? (
            <div role="group" aria-labelledby={questionId} className="flex flex-col gap-3">
              <p id={questionId} className="fbo-label text-sm font-medium">
                Usunąć transakcję „{transaction.description ?? "Bez opisu"}”? Tego nie można
                cofnąć.
              </p>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={pending}
                  className="w-full sm:w-auto"
                >
                  {pending ? <Spinner /> : <Trash2 aria-hidden="true" data-icon="inline-start" />}
                  {pending ? "Usuwanie…" : "Tak, usuń transakcję"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={() => setConfirming(false)}
                  className="w-full sm:w-auto"
                >
                  Nie usuwaj
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              variant="destructive"
              onClick={() => setConfirming(true)}
              className="w-full sm:w-fit"
            >
              <Trash2 aria-hidden="true" data-icon="inline-start" />
              Usuń transakcję
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

/** The card that deletes a transaction added by hand; "Usuń" asks first. */
export function DeleteTransactionCard({ transaction }: { transaction: DeletedTransaction }) {
  const [state, action, pending] = useActionState(
    deleteManualTransactionAction.bind(null, transaction.id),
    initialDeleteTransactionActionState,
  );
  return (
    <DeleteTransactionCardView
      transaction={transaction}
      state={state}
      pending={pending}
      submit={{ action }}
      initiallyConfirming={false}
    />
  );
}

/** The deletion card with a made-up state; it never submits. */
export function DeleteTransactionCardPreview({
  transaction,
  state = initialDeleteTransactionActionState,
  confirming = false,
}: {
  transaction: DeletedTransaction;
  state?: DeleteTransactionActionState;
  confirming?: boolean;
}) {
  return (
    <DeleteTransactionCardView
      transaction={transaction}
      state={state}
      pending={false}
      submit={preventSubmit}
      initiallyConfirming={confirming}
    />
  );
}
