"use client";

// The settings card of a transaction: its account (any account of its
// currency, which moves it there), the person and the reporting scope set on
// it by hand in place of those of its account ("Jak konto" keeps the
// account's, and names the values of the account chosen), and its comment;
// for a transaction added by hand also its booking date, direction, amount and
// description. A save writes only what changed, all of it or nothing, and
// keeps the classification as it is, so an approved transaction stays approved
// when its scope moves it to another view of the month; a new amount moves
// onto the one part of a transaction added by hand. `TransactionSettingsForm` holds
// the action state, `TransactionSettingsFormPreview` shows made-up states in
// the kitchen sink and never submits, and both render the same view.

import { CircleAlert, CircleCheck, Loader2, Save } from "lucide-react";
import {
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
  useActionState,
  useId,
  useState,
} from "react";

import { ManualFieldInputs } from "@/components/transactions/manual-transaction-form";
import { FieldError } from "@/components/transactions/split-editor";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { asAccountName, reportingScopeNames } from "@/i18n/pl";
import type { AccountListItem, PersonListItem } from "@/lib/catalog/queries";
import { formatAmountInput } from "@/lib/money/parse";
import { updateTransactionSettingsAction } from "@/lib/transactions/actions";
import { COMMENT_MAX_LENGTH } from "@/lib/transactions/comment";
import { directionOf } from "@/lib/transactions/manual-fields";
import type { TransactionDetails } from "@/lib/transactions/queries";
import {
  initialSettingsActionState,
  type SettingsActionState,
  type SettingsField,
} from "@/lib/transactions/settings-action-state";

/** What the form needs of the transaction. */
export type SettingsTransaction = Pick<
  TransactionDetails,
  | "id"
  | "version"
  | "accountId"
  | "accountName"
  | "currency"
  | "personOverrideId"
  | "reportingScopeOverride"
  | "comment"
  | "accountPersonName"
  | "accountReportingScope"
  | "origin"
  | "bookingDate"
  | "amountMinor"
  | "description"
>;

/** A person to choose for the transaction. */
type PersonOption = Pick<PersonListItem, "id" | "name">;

/** An account to choose for the transaction, with what the transaction takes from it. */
type AccountOption = Pick<
  AccountListItem,
  "id" | "name" | "currency" | "reportingScope" | "personName"
>;

/**
 * The accounts of the currency of the transaction, its own among them even
 * when the list given lacks it.
 */
function accountOptions(
  transaction: SettingsTransaction,
  accounts: readonly AccountOption[],
): AccountOption[] {
  const same = accounts.filter((account) => account.currency === transaction.currency);
  if (same.some((account) => account.id === transaction.accountId)) {
    return same;
  }
  return [
    {
      id: transaction.accountId,
      name: transaction.accountName,
      currency: transaction.currency,
      reportingScope: transaction.accountReportingScope,
      personName: transaction.accountPersonName,
    },
    ...same,
  ];
}

/** The value of "as the account" in both lists, as the action reads it. */
const AS_ACCOUNT = "account";

const REPORTING_SCOPES = Object.keys(reportingScopeNames) as TransactionDetails["accountReportingScope"][];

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

/** The refusal of `field`, when the state names it. */
function fieldError(state: SettingsActionState, field: SettingsField): string | null {
  return state.status === "error" && state.field === field ? state.message : null;
}

/** A refusal that names no field, above the form. */
function GeneralError({ state }: { state: SettingsActionState }) {
  if (state.status !== "error" || state.field !== undefined) {
    return null;
  }
  return (
    <Alert variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertTitle>{state.message}</AlertTitle>
    </Alert>
  );
}

/** The message of a saved form; always there, so a screen reader announces it. */
function SavedMessage({ state }: { state: SettingsActionState }) {
  return (
    <div role="status" className="empty:hidden">
      {state.status === "saved" && (
        <p className="flex items-start gap-2 rounded-lg bg-success px-4 py-3 text-sm font-medium text-success-foreground">
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {state.message}
        </p>
      )}
    </div>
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

function SettingsFormView({
  transaction,
  accounts,
  people,
  state,
  pending,
  submit,
}: {
  transaction: SettingsTransaction;
  accounts: readonly AccountOption[];
  people: readonly PersonOption[];
  state: SettingsActionState;
  pending: boolean;
  submit: Submit;
}) {
  // A message from before a new submit would be stale while it runs.
  const shown = pending ? initialSettingsActionState : state;
  const typedComment = shown.status === "error" ? shown.comment : undefined;
  const options = accountOptions(transaction, accounts);
  // The account chosen, so "Jak konto" names its values. The list itself keeps
  // its choice as the others do (`keepChoice`), which the reset of the form
  // after a save would otherwise put back to its first option.
  const [accountId, setAccountId] = useState<string>(transaction.accountId);
  const account = options.find((option) => option.id === accountId) ?? options[0];
  const manual = transaction.origin === "manual";
  const typed = shown.status === "error" ? shown.values : undefined;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-heading text-base">Ustawienia transakcji</CardTitle>
        <CardDescription>
          {manual
            ? "Transakcja dodana ręcznie: jej datę, kwotę i opis można poprawić, a nowa kwota przechodzi na jej jedyną część. Osoba i zakres ustawione tutaj zastępują te z konta tylko dla tej transakcji."
            : "Osoba i zakres ustawione tutaj zastępują te z konta tylko dla tej transakcji. Zapis nie zmienia jej klasyfikacji."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          action={submit.action}
          onSubmit={submit.onSubmit}
          aria-busy={pending}
          aria-label="Ustawienia transakcji"
          className="flex flex-col gap-5"
        >
          <input type="hidden" name="version" value={transaction.version} />
          {manual && <input type="hidden" name="manual" value="1" />}
          <GeneralError state={shown} />
          <div className="grid gap-5 md:grid-cols-2">
            <Field
              label="Konto"
              error={fieldError(shown, "accountId")}
              note={`Konta w walucie ${transaction.currency}. Inne konto przenosi transakcję; zakres i osoba ustawione ręcznie zostają, a „Jak konto” bierze je z nowego konta.`}
              className="flex min-w-0 flex-col gap-2 md:col-span-2"
            >
              {({ id, describedBy, invalid }) => (
                <NativeSelect
                  id={id}
                  name="accountId"
                  defaultValue={transaction.accountId}
                  onChange={(event) => {
                    keepChoice(event);
                    setAccountId(event.currentTarget.value);
                  }}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  className="w-full md:w-1/2"
                >
                  {options.map((option) => (
                    <NativeSelectOption key={option.id} value={option.id}>
                      {option.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
            </Field>
            {manual && (
              <ManualFieldInputs
                defaults={{
                  bookingDate: typed?.bookingDate ?? transaction.bookingDate,
                  direction: directionOf(transaction.amountMinor),
                  amount:
                    typed?.amount ?? formatAmountInput(transaction.amountMinor, transaction.currency),
                  description: typed?.description ?? transaction.description ?? "",
                }}
                currency={transaction.currency}
                error={(field) => fieldError(shown, field)}
              />
            )}
            <Field label="Osoba" error={fieldError(shown, "personOverrideId")}>
              {({ id, describedBy, invalid }) => (
                <NativeSelect
                  id={id}
                  name="personOverrideId"
                  defaultValue={transaction.personOverrideId ?? AS_ACCOUNT}
                  onChange={keepChoice}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  className="w-full"
                >
                  <NativeSelectOption value={AS_ACCOUNT}>
                    {asAccountName} ({account.personName})
                  </NativeSelectOption>
                  {people.map((person) => (
                    <NativeSelectOption key={person.id} value={person.id}>
                      {person.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
            </Field>
            <Field label="Zakres" error={fieldError(shown, "scopeOverride")}>
              {({ id, describedBy, invalid }) => (
                <NativeSelect
                  id={id}
                  name="scopeOverride"
                  defaultValue={transaction.reportingScopeOverride ?? AS_ACCOUNT}
                  onChange={keepChoice}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  className="w-full"
                >
                  <NativeSelectOption value={AS_ACCOUNT}>
                    {asAccountName} ({reportingScopeNames[account.reportingScope]})
                  </NativeSelectOption>
                  {REPORTING_SCOPES.map((scope) => (
                    <NativeSelectOption key={scope} value={scope}>
                      {reportingScopeNames[scope]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
            </Field>
            <Field
              label="Komentarz"
              error={fieldError(shown, "comment")}
              note={`Najwyżej ${COMMENT_MAX_LENGTH} znaków. Historia zapisuje tylko, że komentarz dodano, zmieniono albo usunięto, bez jego treści.`}
              className="flex min-w-0 flex-col gap-2 md:col-span-2"
            >
              {({ id, describedBy, invalid }) => (
                <Textarea
                  id={id}
                  name="comment"
                  rows={3}
                  // One past the limit, so a comment that is too long gets its message.
                  maxLength={COMMENT_MAX_LENGTH + 1}
                  defaultValue={typedComment ?? transaction.comment ?? ""}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                />
              )}
            </Field>
          </div>
          <SavedMessage state={shown} />
          <div>
            <Button type="submit" disabled={pending} className="w-full sm:w-auto">
              {pending ? (
                <Loader2
                  aria-hidden="true"
                  data-icon="inline-start"
                  className="animate-spin motion-reduce:animate-none"
                />
              ) : (
                <Save aria-hidden="true" data-icon="inline-start" />
              )}
              {pending ? "Zapisywanie…" : "Zapisz ustawienia"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/** The settings card of the details page. */
export function TransactionSettingsForm({
  transaction,
  accounts,
  people,
}: {
  transaction: SettingsTransaction;
  accounts: readonly AccountOption[];
  people: readonly PersonOption[];
}) {
  const [state, action, pending] = useActionState(
    updateTransactionSettingsAction.bind(null, transaction.id),
    initialSettingsActionState,
  );
  return (
    <SettingsFormView
      transaction={transaction}
      accounts={accounts}
      people={people}
      state={state}
      pending={pending}
      submit={{ action }}
    />
  );
}

/** The settings card with a made-up state; it never submits. */
export function TransactionSettingsFormPreview({
  transaction,
  accounts,
  people,
  state = initialSettingsActionState,
}: {
  transaction: SettingsTransaction;
  accounts: readonly AccountOption[];
  people: readonly PersonOption[];
  state?: SettingsActionState;
}) {
  return (
    <SettingsFormView
      transaction={transaction}
      accounts={accounts}
      people={people}
      state={state}
      pending={false}
      submit={preventSubmit}
    />
  );
}
