"use client";

// The forms of an account: adding one on its own page, and on the edit page
// changing its fields, the way to merge it into another account and deleting
// it when nothing points at it. The edit form
// says how many transactions a change of the scope or the person reaches, and
// locks the currency of an account with transactions. Each form has a view
// that takes its state as props, so the kitchen sink shows the states with
// made-up data and a form that never submits.

import { CircleAlert, Loader2, Merge, Plus, Save, Trash2 } from "lucide-react";
import Link from "next/link";
import {
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
  useActionState,
  useId,
  useState,
} from "react";

import { accountMergeHref } from "@/components/accounts/account-merge";
import { FieldError } from "@/components/transactions/split-editor";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  accountInUseText,
  accountPersonImpactText,
  accountScopeImpactText,
  accountTypeNames,
  reportingScopeNames,
} from "@/i18n/pl";
import {
  type AccountActionState,
  type AccountFormField,
  initialAccountActionState,
} from "@/lib/catalog/account-action-state";
import {
  createAccountAction,
  deleteAccountAction,
  updateAccountAction,
} from "@/lib/catalog/account-actions";
import { ACCOUNT_NAME_MAX_LENGTH } from "@/lib/catalog/account-fields";
import type { AccountEditImpact, AccountListItem, PersonListItem } from "@/lib/catalog/queries";

/** A person to choose for the account. */
type PersonOption = Pick<PersonListItem, "id" | "name">;

/** The fields of the form before anything is typed. */
type AccountDefaults = Pick<AccountListItem, "name" | "type" | "currency" | "reportingScope"> & {
  /** Empty for no person chosen yet. */
  personId: string;
};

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

const ACCOUNT_TYPES = Object.keys(accountTypeNames) as AccountListItem["type"][];
const REPORTING_SCOPES = Object.keys(reportingScopeNames) as AccountListItem["reportingScope"][];

/** The currency of a new account until another one is typed. */
const DEFAULT_CURRENCY = "PLN";

/**
 * The fields of a new account: a bank account in PLN, personal, of the only
 * person when there is one, otherwise of no person yet, so it is chosen.
 */
export function newAccountDefaults(people: readonly PersonOption[]): AccountDefaults {
  return {
    name: "",
    type: "bank",
    currency: DEFAULT_CURRENCY,
    reportingScope: "personal",
    personId: people.length === 1 ? people[0].id : "",
  };
}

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

/** The refusal of `field`, when the state names it. */
function fieldError(state: AccountActionState, field: AccountFormField): string | null {
  return state.status === "error" && state.field === field ? state.message : null;
}

/** A refusal that names no field, above the form. */
function GeneralError({ state }: { state: AccountActionState }) {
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

/**
 * A field with its label, its refusal and a note under it; the control gets
 * its ID and the IDs that describe it.
 */
function Field({
  label,
  error,
  note,
  children,
}: {
  label: string;
  error: string | null;
  note?: ReactNode;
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
    <div className="flex min-w-0 flex-col gap-2">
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

/** What the edit form knows about the account beside its fields. */
type EditContext = { impact: AccountEditImpact };

/** The fields of an account and the buttons that save it. */
function AccountFieldsForm({
  defaults,
  people,
  edit,
  state,
  pending,
  disabled,
  submit,
}: {
  defaults: AccountDefaults;
  people: readonly PersonOption[];
  /** Left out for a new account. */
  edit?: EditContext;
  state: AccountActionState;
  pending: boolean;
  /** Another form of the page is busy. */
  disabled: boolean;
  submit: Submit;
}) {
  // A message from before a new submit would be stale while it runs.
  const shown = pending ? initialAccountActionState : state;
  const typed = shown.status === "error" ? shown.values : undefined;
  const currencyLocked = edit !== undefined && edit.impact.transactions > 0;
  return (
    <form
      action={submit.action}
      onSubmit={submit.onSubmit}
      aria-busy={pending}
      className="flex flex-col gap-5"
    >
      <GeneralError state={shown} />
      <div className="grid gap-5 md:grid-cols-2">
        <Field label="Nazwa" error={fieldError(shown, "name")}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              name="name"
              type="text"
              autoComplete="off"
              // One past the limit, so a name that is too long gets its message.
              maxLength={ACCOUNT_NAME_MAX_LENGTH + 1}
              required
              defaultValue={typed?.name ?? defaults.name}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
            />
          )}
        </Field>
        <Field
          label="Osoba"
          error={fieldError(shown, "personId")}
          note={
            people.length === 0 ? (
              <>
                Nie ma żadnej osoby. Najpierw dodaj ją na stronie{" "}
                <Link href="/people" className="underline underline-offset-4 hover:text-foreground">
                  Osoby
                </Link>
                .
              </>
            ) : edit !== undefined ? (
              accountPersonImpactText(edit.impact.followingPerson)
            ) : (
              "Transakcje konta należą do jego osoby."
            )
          }
        >
          {({ id, describedBy, invalid }) => (
            <NativeSelect
              id={id}
              name="personId"
              defaultValue={defaults.personId}
              onChange={keepChoice}
              required
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              className="w-full"
            >
              <NativeSelectOption value="" disabled>
                Wybierz osobę
              </NativeSelectOption>
              {people.map((person) => (
                <NativeSelectOption key={person.id} value={person.id}>
                  {person.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
        </Field>
        <Field label="Typ" error={fieldError(shown, "type")}>
          {({ id, describedBy, invalid }) => (
            <NativeSelect
              id={id}
              name="type"
              defaultValue={defaults.type}
              onChange={keepChoice}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              className="w-full"
            >
              {ACCOUNT_TYPES.map((type) => (
                <NativeSelectOption key={type} value={type}>
                  {accountTypeNames[type]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
        </Field>
        <Field
          label="Waluta"
          error={fieldError(shown, "currency")}
          note={
            currencyLocked
              ? "Konto ma transakcje, więc waluty nie można zmienić."
              : "Kod z trzech liter, np. PLN albo EUR."
          }
        >
          {({ id, describedBy, invalid }) =>
            currencyLocked ? (
              <>
                {/* A disabled field is not sent, so the currency goes as it is. */}
                <input type="hidden" name="currency" value={defaults.currency} />
                <Input
                  id={id}
                  type="text"
                  value={defaults.currency}
                  disabled
                  aria-describedby={describedBy}
                />
              </>
            ) : (
              <Input
                id={id}
                name="currency"
                type="text"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={3}
                required
                defaultValue={typed?.currency ?? defaults.currency}
                aria-invalid={invalid || undefined}
                aria-describedby={describedBy}
                className="uppercase"
              />
            )
          }
        </Field>
        <Field
          label="Zakres"
          error={fieldError(shown, "reportingScope")}
          note={
            edit !== undefined
              ? accountScopeImpactText(edit.impact.followingScope)
              : "Zakres decyduje, w którym ujęciu raportów liczą się transakcje konta."
          }
        >
          {({ id, describedBy, invalid }) => (
            <NativeSelect
              id={id}
              name="reportingScope"
              defaultValue={defaults.reportingScope}
              onChange={keepChoice}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              className="w-full"
            >
              {REPORTING_SCOPES.map((scope) => (
                <NativeSelectOption key={scope} value={scope}>
                  {reportingScopeNames[scope]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
        </Field>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button type="submit" disabled={pending || disabled} className="w-full sm:w-auto">
          {pending ? (
            <Spinner />
          ) : edit === undefined ? (
            <Plus aria-hidden="true" data-icon="inline-start" />
          ) : (
            <Save aria-hidden="true" data-icon="inline-start" />
          )}
          {edit === undefined
            ? pending
              ? "Dodawanie…"
              : "Dodaj konto"
            : pending
              ? "Zapisywanie…"
              : "Zapisz"}
        </Button>
        <Button asChild variant="outline" className="w-full sm:w-auto">
          <Link href="/accounts">Anuluj</Link>
        </Button>
      </div>
    </form>
  );
}

function FormCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-heading text-base">{title}</CardTitle>
        {description !== undefined && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/** The form of the page "Nowe konto". */
export function NewAccountForm({ people }: { people: readonly PersonOption[] }) {
  const [state, action, pending] = useActionState(createAccountAction, initialAccountActionState);
  return <NewAccountFormView people={people} state={state} pending={pending} submit={{ action }} />;
}

/** The form "Nowe konto" with a made-up state; it never submits. */
export function NewAccountFormPreview({
  people,
  state = initialAccountActionState,
}: {
  people: readonly PersonOption[];
  state?: AccountActionState;
}) {
  return (
    <NewAccountFormView people={people} state={state} pending={false} submit={preventSubmit} />
  );
}

function NewAccountFormView({
  people,
  state,
  pending,
  submit,
}: {
  people: readonly PersonOption[];
  state: AccountActionState;
  pending: boolean;
  submit: Submit;
}) {
  return (
    <FormCard title="Dane konta">
      <AccountFieldsForm
        defaults={newAccountDefaults(people)}
        people={people}
        state={state}
        pending={pending}
        disabled={false}
        submit={submit}
      />
    </FormCard>
  );
}

/** The forms of the edit page: the fields, and the deletion of an account nothing points at. */
export function EditAccountForms({
  account,
  impact,
  people,
}: {
  account: AccountListItem;
  impact: AccountEditImpact;
  people: readonly PersonOption[];
}) {
  const [editState, editAction, saving] = useActionState(
    updateAccountAction.bind(null, account.id),
    initialAccountActionState,
  );
  const [deleteState, deleteAction, deleting] = useActionState(
    deleteAccountAction.bind(null, account.id),
    initialAccountActionState,
  );
  return (
    <EditAccountFormsView
      account={account}
      impact={impact}
      people={people}
      edit={{ state: editState, pending: saving, submit: { action: editAction } }}
      remove={{ state: deleteState, pending: deleting, submit: { action: deleteAction } }}
    />
  );
}

/** The forms of the edit page with made-up states; they never submit. */
export function EditAccountFormsPreview({
  account,
  impact,
  people,
  editState = initialAccountActionState,
  deleteState = initialAccountActionState,
  confirmingDelete = false,
}: {
  account: AccountListItem;
  impact: AccountEditImpact;
  people: readonly PersonOption[];
  editState?: AccountActionState;
  deleteState?: AccountActionState;
  /** Shows the question that confirms the deletion. */
  confirmingDelete?: boolean;
}) {
  return (
    <EditAccountFormsView
      account={account}
      impact={impact}
      people={people}
      edit={{ state: editState, pending: false, submit: preventSubmit }}
      remove={{ state: deleteState, pending: false, submit: preventSubmit }}
      confirmingDelete={confirmingDelete}
    />
  );
}

type FormBinding = {
  state: AccountActionState;
  pending: boolean;
  submit: Submit;
};

function EditAccountFormsView({
  account,
  impact,
  people,
  edit,
  remove,
  confirmingDelete = false,
}: {
  account: AccountListItem;
  impact: AccountEditImpact;
  people: readonly PersonOption[];
  edit: FormBinding;
  remove: FormBinding;
  confirmingDelete?: boolean;
}) {
  const busy = edit.pending || remove.pending;
  return (
    <div className="flex flex-col gap-6">
      <FormCard title="Dane konta">
        <AccountFieldsForm
          defaults={{
            name: account.name,
            type: account.type,
            currency: account.currency,
            reportingScope: account.reportingScope,
            personId: account.personId,
          }}
          people={people}
          edit={{ impact }}
          state={edit.state}
          pending={edit.pending}
          disabled={busy}
          submit={edit.submit}
        />
      </FormCard>
      <FormCard
        title="Scal z innym kontem"
        description="Transakcje tego konta przejdą na inne konto w tej samej walucie, a to konto zniknie. Przed scaleniem zobaczysz jego skutki."
      >
        <Button asChild variant="outline" className="w-full sm:w-fit">
          <Link href={accountMergeHref(account.id)}>
            <Merge aria-hidden="true" data-icon="inline-start" />
            Scal z…
          </Link>
        </Button>
      </FormCard>
      <DeleteAccountCard
        account={account}
        impact={impact}
        binding={remove}
        busy={busy}
        initiallyConfirming={confirmingDelete}
      />
    </div>
  );
}

/**
 * The deletion of an account: disabled, with the reason, while anything points
 * at it; otherwise "Usuń" asks first, and only "Tak, usuń konto" deletes.
 */
function DeleteAccountCard({
  account,
  impact,
  binding,
  busy,
  initiallyConfirming,
}: {
  account: AccountListItem;
  impact: AccountEditImpact;
  binding: FormBinding;
  busy: boolean;
  initiallyConfirming: boolean;
}) {
  const [confirming, setConfirming] = useState(initiallyConfirming);
  const inUseId = useId();
  const questionId = useId();
  const inUse = impact.references > 0;
  const shown = busy ? initialAccountActionState : binding.state;
  return (
    <FormCard
      title="Usuń konto"
      description="Usunąć można konto bez transakcji, które nie pochodzi ze starej wersji."
    >
      <form
        action={binding.submit.action}
        onSubmit={binding.submit.onSubmit}
        aria-busy={binding.pending}
        className="flex flex-col gap-4"
      >
        <GeneralError state={shown} />
        {inUse ? (
          <>
            <p id={inUseId} className="text-sm text-muted-foreground">
              {accountInUseText(impact.transactions)}
            </p>
            <Button
              type="button"
              variant="destructive"
              disabled
              aria-describedby={inUseId}
              className="w-full sm:w-fit"
            >
              <Trash2 aria-hidden="true" data-icon="inline-start" />
              Usuń
            </Button>
          </>
        ) : confirming ? (
          <div role="group" aria-labelledby={questionId} className="flex flex-col gap-3">
            <p id={questionId} className="fbo-label text-sm font-medium">
              Usunąć konto „{account.name}”? Tego nie można cofnąć.
            </p>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <Button
                type="submit"
                variant="destructive"
                disabled={busy}
                className="w-full sm:w-auto"
              >
                {binding.pending ? (
                  <Spinner />
                ) : (
                  <Trash2 aria-hidden="true" data-icon="inline-start" />
                )}
                {binding.pending ? "Usuwanie…" : "Tak, usuń konto"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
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
            disabled={busy}
            onClick={() => setConfirming(true)}
            className="w-full sm:w-fit"
          >
            <Trash2 aria-hidden="true" data-icon="inline-start" />
            Usuń
          </Button>
        )}
      </form>
    </FormCard>
  );
}
