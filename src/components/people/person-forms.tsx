"use client";

// The forms of the people: adding a person on the list page, and on the edit
// page renaming one and deleting one no account has. Each form has a view
// that takes its state as props, so the kitchen sink shows the states with
// made-up data and a form that never submits.

import { CircleAlert, CircleCheck, Loader2, Plus, Save, Trash2 } from "lucide-react";
import Link from "next/link";
import { type FormEvent, type ReactNode, useActionState, useId } from "react";

import { FieldError } from "@/components/transactions/split-editor";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { personInUseText } from "@/i18n/pl";
import {
  initialPersonActionState,
  type PersonActionState,
} from "@/lib/catalog/person-action-state";
import {
  createPersonAction,
  deletePersonAction,
  renamePersonAction,
} from "@/lib/catalog/person-actions";
import { PERSON_NAME_MAX_LENGTH } from "@/lib/catalog/person-name";
import type { PersonListItem } from "@/lib/catalog/queries";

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
 * The name of a person, with the refusal of the name below it and `beside`
 * (a button) next to the field from `sm`, below it on a phone.
 */
function NameField({
  state,
  defaultValue,
  beside,
}: {
  state: PersonActionState;
  defaultValue: string;
  beside?: ReactNode;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  const error = state.status === "error" && state.field === "name" ? state.message : null;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <Label htmlFor={id}>Nazwa</Label>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <Input
          id={id}
          name="name"
          type="text"
          autoComplete="off"
          // One past the limit, so a name that is too long gets its message.
          maxLength={PERSON_NAME_MAX_LENGTH + 1}
          required
          defaultValue={state.status === "error" ? (state.name ?? defaultValue) : defaultValue}
          aria-invalid={error !== null || undefined}
          aria-describedby={error !== null ? errorId : undefined}
        />
        {beside}
      </div>
      {error !== null && <FieldError id={errorId}>{error}</FieldError>}
    </div>
  );
}

/** A refusal that names no field, above the form. */
function GeneralError({ state }: { state: PersonActionState }) {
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
function SavedMessage({ state }: { state: PersonActionState }) {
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

/** The form "Dodaj osobę" of the list page. */
export function AddPersonForm() {
  const [state, action, pending] = useActionState(createPersonAction, initialPersonActionState);
  return <AddPersonFormView state={state} pending={pending} submit={{ action }} />;
}

/** The form "Dodaj osobę" with a made-up state; it never submits. */
export function AddPersonFormPreview({ state }: { state: PersonActionState }) {
  return <AddPersonFormView state={state} pending={false} submit={preventSubmit} />;
}

function AddPersonFormView({
  state,
  pending,
  submit,
}: {
  state: PersonActionState;
  pending: boolean;
  submit: Submit;
}) {
  // A message from before a new submit would be stale while it runs.
  const shown = pending ? initialPersonActionState : state;
  return (
    <FormCard title="Dodaj osobę">
      <form
        action={submit.action}
        onSubmit={submit.onSubmit}
        aria-busy={pending}
        className="flex flex-col gap-4"
      >
        <SavedMessage state={shown} />
        <GeneralError state={shown} />
        <NameField
          state={shown}
          defaultValue=""
          beside={
            <Button type="submit" disabled={pending} className="w-full sm:w-auto">
              {pending ? <Spinner /> : <Plus aria-hidden="true" data-icon="inline-start" />}
              {pending ? "Dodawanie…" : "Dodaj"}
            </Button>
          }
        />
      </form>
    </FormCard>
  );
}

/** The forms of the edit page: the name, and the deletion of a person without accounts. */
export function EditPersonForms({ person }: { person: PersonListItem }) {
  const [renameState, renameAction, renaming] = useActionState(
    renamePersonAction.bind(null, person.id),
    initialPersonActionState,
  );
  const [deleteState, deleteAction, deleting] = useActionState(
    deletePersonAction.bind(null, person.id),
    initialPersonActionState,
  );
  return (
    <EditPersonFormsView
      person={person}
      rename={{
        state: renameState,
        pending: renaming,
        submit: { action: renameAction },
      }}
      remove={{
        state: deleteState,
        pending: deleting,
        submit: { action: deleteAction },
      }}
    />
  );
}

/** The forms of the edit page with made-up states; they never submit. */
export function EditPersonFormsPreview({
  person,
  renameState = initialPersonActionState,
  deleteState = initialPersonActionState,
}: {
  person: PersonListItem;
  renameState?: PersonActionState;
  deleteState?: PersonActionState;
}) {
  return (
    <EditPersonFormsView
      person={person}
      rename={{ state: renameState, pending: false, submit: preventSubmit }}
      remove={{ state: deleteState, pending: false, submit: preventSubmit }}
    />
  );
}

type FormBinding = {
  state: PersonActionState;
  pending: boolean;
  submit: Submit;
};

function EditPersonFormsView({
  person,
  rename,
  remove,
}: {
  person: PersonListItem;
  rename: FormBinding;
  remove: FormBinding;
}) {
  const busy = rename.pending || remove.pending;
  const renameShown = busy ? initialPersonActionState : rename.state;
  const removeShown = busy ? initialPersonActionState : remove.state;
  const inUseId = useId();
  const inUse = person.accountCount > 0 || person.overrideCount > 0;
  return (
    <div className="flex flex-col gap-6">
      <FormCard title="Nazwa osoby">
        <form
          action={rename.submit.action}
          onSubmit={rename.submit.onSubmit}
          aria-busy={rename.pending}
          className="flex flex-col gap-4"
        >
          <GeneralError state={renameShown} />
          <NameField state={renameShown} defaultValue={person.name} />
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button type="submit" disabled={busy} className="w-full sm:w-auto">
              {rename.pending ? <Spinner /> : <Save aria-hidden="true" data-icon="inline-start" />}
              {rename.pending ? "Zapisywanie…" : "Zapisz"}
            </Button>
            <Button asChild variant="outline" className="w-full sm:w-auto">
              <Link href="/people">Anuluj</Link>
            </Button>
          </div>
        </form>
      </FormCard>
      <FormCard
        title="Usuń osobę"
        description="Usunąć można osobę, do której nie jest przypisane żadne konto ani żadna transakcja."
      >
        <form
          action={remove.submit.action}
          onSubmit={remove.submit.onSubmit}
          aria-busy={remove.pending}
          className="flex flex-col gap-4"
        >
          <GeneralError state={removeShown} />
          {inUse && (
            <p id={inUseId} className="text-sm text-muted-foreground">
              {personInUseText(person.accountCount, person.overrideCount)}
            </p>
          )}
          <Button
            type="submit"
            variant="destructive"
            disabled={busy || inUse}
            aria-describedby={inUse ? inUseId : undefined}
            className="w-full sm:w-fit"
          >
            {remove.pending ? <Spinner /> : <Trash2 aria-hidden="true" data-icon="inline-start" />}
            {remove.pending ? "Usuwanie…" : "Usuń"}
          </Button>
        </form>
      </FormCard>
    </div>
  );
}
