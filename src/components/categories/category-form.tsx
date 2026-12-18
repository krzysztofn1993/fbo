"use client";

// The forms of a category: adding a root or a subcategory on its own page,
// and on the edit page changing its name, its kind and (for a root) whether it
// takes labels, and deleting it when nothing points at it. The edit form says
// what a change of the kind and of the labels does to the transactions, locks
// what the built-in category keeps (its kind and its labels; it is not
// deleted) and what the tree does not allow; a kind chosen other than the
// one saved warns how many items of the plan it concerns. Each form has a view that takes
// its state as props, so the kitchen sink shows the states with made-up data
// and a form that never submits.

import { CircleAlert, ListFilter, Plus, Save, Trash2 } from "lucide-react";
import Link from "next/link";
import {
  type FormEvent,
  type ReactNode,
  useActionState,
  useId,
  useState,
} from "react";

import { useDeleteQuestion, useDeleteQuestionKeyboard } from "@/components/delete-question";
import { Field, keepChoice, Spinner, useFieldIds } from "@/components/form-field";
import { FieldError, FieldWarning } from "@/components/transactions/split-editor";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Term } from "@/components/ui/term";
import {
  categoryKindImpactText,
  categoryKindMixedSplitsText,
  categoryKindNames,
  categoryKindPlanItemsText,
  categoryRulesLinkName,
  categoryUndeletableText,
  labeledCategoryFieldName,
  labelsOffImpactText,
  labelsOnImpactText,
} from "@/i18n/pl";
import {
  type CategoryActionState,
  type CategoryFormField,
  initialCategoryActionState,
} from "@/lib/catalog/category-action-state";
import {
  createCategoryAction,
  deleteCategoryAction,
  updateCategoryAction,
} from "@/lib/catalog/category-actions";
import { CATEGORY_NAME_MAX_LENGTH } from "@/lib/catalog/category-fields";
import type { CategoryDetails, CategoryEditImpact } from "@/lib/catalog/queries";

type CategoryKind = CategoryDetails["kind"];

/** The root a new subcategory goes under, and why none can, if so. */
export type NewCategoryParent = Pick<CategoryDetails, "id" | "name" | "kind"> & {
  /** The message that stops the form, or null when a subcategory can go under it. */
  problem: string | null;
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

const CATEGORY_KINDS = Object.keys(categoryKindNames) as CategoryKind[];

/** The kind of a new root until another one is chosen. */
const DEFAULT_KIND: CategoryKind = "expense";

/** The refusal of `field`, when the state names it. */
function fieldError(state: CategoryActionState, field: CategoryFormField): string | null {
  return state.status === "error" && state.field === field ? state.message : null;
}

/** A refusal that names no field, above the form. */
function GeneralError({ state }: { state: CategoryActionState }) {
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

/** The fields of the form before anything is typed. */
type CategoryDefaults = { name: string; kind: CategoryKind; labeled: boolean };

/** What the edit form knows about the category beside its fields. */
type EditContext = { category: CategoryDetails; impact: CategoryEditImpact };

/** Why the labels field cannot change, or null when it can. */
function labelsLock({ category, impact }: EditContext): string | null {
  if (category.builtinRole !== null) {
    return "To kategoria wbudowana: zawsze ma etykiety.";
  }
  if (
    category.type === "labeled" &&
    (impact.otherLabelParts > 0 || impact.otherLabelPlanRows > 0)
  ) {
    return labelsOffText(impact);
  }
  if (category.type === "standard" && impact.children > 0) {
    return "Kategoria ma podkategorie, więc nie może mieć etykiet.";
  }
  return null;
}

/** What turning the labels of a labeled category off does, or why it cannot. */
function labelsOffText(impact: CategoryEditImpact): string {
  return labelsOffImpactText(
    impact.unlabeledLabelParts,
    impact.otherLabelParts,
    impact.unlabeledLabelPlanRows,
    impact.otherLabelPlanRows,
  );
}

/** The checkbox "Etykiety" of a root, with what turning it on or off does. */
function LabeledField({
  edit,
  checked,
  error,
}: {
  edit: EditContext;
  /** Ticked when shown: the labels as they are, or as last sent. */
  checked: boolean;
  error: string | null;
}) {
  const lock = labelsLock(edit);
  const { category, impact } = edit;
  const note =
    lock ??
    (category.type === "labeled"
      ? labelsOffText(impact)
      : labelsOnImpactText(impact.unlabeledParts, impact.unlabeledPlanRows));
  const { id, errorId, noteId, describedBy } = useFieldIds(error, true);
  return (
    <div className="flex min-w-0 flex-col gap-2 md:col-span-2">
      {/* The touch-target height around the box. Its name is a term, so the label
          sits next to the box rather than around it, where the button of the
          term would become the labelled control: a tap on the words opens the
          explanation, and the box takes the presses of a 44 × 44 px area of
          its own (16 px around its padding box, inside a 1 px border), which
          meets the press area of the term 16 px away. */}
      <div className="flex min-h-11 w-fit items-center gap-4 md:min-h-10">
        <Checkbox
          className="after:-inset-4"
          // A refused save shows the box as it was sent: Radix resets the box to
          // the state it was mounted with, so it mounts again with that one.
          key={String(checked)}
          id={id}
          name={lock === null ? "labeled" : undefined}
          value="on"
          defaultChecked={checked}
          disabled={lock !== null}
          aria-invalid={error !== null || undefined}
          aria-describedby={describedBy}
        />
        <Label htmlFor={id}>
          <Term term="categoryType.labeled">{labeledCategoryFieldName}</Term>
        </Label>
      </div>
      {/* A disabled box is not sent, so its state goes as it is. */}
      {lock !== null && checked && <input type="hidden" name="labeled" value="on" />}
      {error !== null && <FieldError id={errorId}>{error}</FieldError>}
      <p id={noteId} className="text-sm text-muted-foreground">
        {note}
      </p>
    </div>
  );
}

/** The fields of a category and the buttons that save it. */
function CategoryFieldsForm({
  defaults,
  edit,
  state,
  pending,
  disabled,
  submit,
}: {
  defaults: CategoryDefaults;
  /** Left out for a new category. */
  edit?: EditContext;
  state: CategoryActionState;
  pending: boolean;
  /** Another form of the page is busy, or the form cannot add anything. */
  disabled: boolean;
  submit: Submit;
}) {
  // A message from before a new submit would be stale while it runs.
  const shown = pending ? initialCategoryActionState : state;
  const typed = shown.status === "error" ? shown.values : undefined;
  const builtin = edit !== undefined && edit.category.builtinRole !== null;
  const root = edit !== undefined && edit.category.parentId === null;
  // The kind chosen in the list, for the warning of a change of the kind.
  const [kind, setKind] = useState<CategoryKind>(defaults.kind);
  const planItemsWarning =
    edit !== undefined && kind !== edit.category.kind
      ? categoryKindPlanItemsText(edit.impact.planItems)
      : null;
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
              maxLength={CATEGORY_NAME_MAX_LENGTH + 1}
              required
              disabled={disabled && edit === undefined}
              defaultValue={typed?.name ?? defaults.name}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
            />
          )}
        </Field>
        <Field
          label="Rodzaj"
          error={fieldError(shown, "kind")}
          note={
            builtin
              ? "To kategoria wbudowana: jej rodzaju nie można zmienić."
              : edit !== undefined
                ? [
                    categoryKindImpactText(edit.impact.approvedTransactions),
                    categoryKindMixedSplitsText(edit.impact.mixedSplits),
                  ]
                    .filter((text) => text !== null)
                    .join(" ")
                : "Rodzaj decyduje, czy transakcje kategorii liczą się jako przychody, wydatki czy przelewy."
          }
        >
          {({ id, describedBy, invalid }) =>
            builtin ? (
              <>
                {/* A disabled field is not sent, so the kind goes as it is. */}
                <input type="hidden" name="kind" value={defaults.kind} />
                <NativeSelect
                  id={id}
                  value={defaults.kind}
                  disabled
                  aria-describedby={describedBy}
                  className="w-full"
                >
                  <NativeSelectOption value={defaults.kind}>
                    {categoryKindNames[defaults.kind]}
                  </NativeSelectOption>
                </NativeSelect>
              </>
            ) : (
              <NativeSelect
                id={id}
                name="kind"
                defaultValue={defaults.kind}
                onChange={(event) => {
                  keepChoice(event);
                  setKind(event.currentTarget.value as CategoryKind);
                }}
                disabled={disabled && edit === undefined}
                aria-invalid={invalid || undefined}
                aria-describedby={describedBy}
                className="w-full"
              >
                {CATEGORY_KINDS.map((kind) => (
                  <NativeSelectOption key={kind} value={kind}>
                    {categoryKindNames[kind]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            )
          }
        </Field>
        {planItemsWarning !== null && (
          <div className="md:col-span-2">
            <FieldWarning>{planItemsWarning}</FieldWarning>
          </div>
        )}
        {edit !== undefined && root && (
          <LabeledField
            edit={edit}
            checked={typed?.labeled ?? defaults.labeled}
            error={fieldError(shown, "labeled")}
          />
        )}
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
              : "Dodaj kategorię"
            : pending
              ? "Zapisywanie…"
              : "Zapisz"}
        </Button>
        <Button asChild variant="outline" className="w-full sm:w-auto">
          <Link href="/categories">Anuluj</Link>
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
        <CardTitle className="fbo-label font-heading text-base">{title}</CardTitle>
        {description !== undefined && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/** The form of the page "Nowa kategoria": a root, or a subcategory under `parent`. */
export function NewCategoryForm({ parent }: { parent: NewCategoryParent | null }) {
  const [state, action, pending] = useActionState(
    createCategoryAction.bind(null, parent?.id ?? null),
    initialCategoryActionState,
  );
  return <NewCategoryFormView parent={parent} state={state} pending={pending} submit={{ action }} />;
}

/** The form "Nowa kategoria" with a made-up state; it never submits. */
export function NewCategoryFormPreview({
  parent,
  state = initialCategoryActionState,
}: {
  parent: NewCategoryParent | null;
  state?: CategoryActionState;
}) {
  return (
    <NewCategoryFormView parent={parent} state={state} pending={false} submit={preventSubmit} />
  );
}

function NewCategoryFormView({
  parent,
  state,
  pending,
  submit,
}: {
  parent: NewCategoryParent | null;
  state: CategoryActionState;
  pending: boolean;
  submit: Submit;
}) {
  const problem = parent?.problem ?? null;
  return (
    <FormCard
      title={parent === null ? "Kategoria główna" : `Podkategoria kategorii „${parent.name}”`}
      description={
        parent === null
          ? "Nowa kategoria główna stanie na końcu listy. Etykiety włączysz na stronie edycji."
          : "Nowa podkategoria stanie na końcu podkategorii. Domyślnie ma rodzaj kategorii głównej."
      }
    >
      <div className="flex flex-col gap-5">
        {problem !== null && (
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>{problem}</AlertTitle>
          </Alert>
        )}
        <CategoryFieldsForm
          defaults={{ name: "", kind: parent?.kind ?? DEFAULT_KIND, labeled: false }}
          state={state}
          pending={pending}
          disabled={problem !== null}
          submit={submit}
        />
      </div>
    </FormCard>
  );
}

type FormBinding = { state: CategoryActionState; pending: boolean; submit: Submit };

/** The forms of the edit page: the fields, and the deletion of a category nothing points at. */
export function EditCategoryForms({
  category,
  impact,
}: {
  category: CategoryDetails;
  impact: CategoryEditImpact;
}) {
  const [editState, editAction, saving] = useActionState(
    updateCategoryAction.bind(null, category.id),
    initialCategoryActionState,
  );
  const [deleteState, deleteAction, deleting] = useActionState(
    deleteCategoryAction.bind(null, category.id),
    initialCategoryActionState,
  );
  return (
    <EditCategoryFormsView
      category={category}
      impact={impact}
      edit={{ state: editState, pending: saving, submit: { action: editAction } }}
      remove={{ state: deleteState, pending: deleting, submit: { action: deleteAction } }}
    />
  );
}

/** The forms of the edit page with made-up states; they never submit. */
export function EditCategoryFormsPreview({
  category,
  impact,
  editState = initialCategoryActionState,
  deleteState = initialCategoryActionState,
  confirmingDelete = false,
  chosenKind,
}: {
  category: CategoryDetails;
  impact: CategoryEditImpact;
  editState?: CategoryActionState;
  deleteState?: CategoryActionState;
  /** Shows the question that confirms the deletion. */
  confirmingDelete?: boolean;
  /** A kind chosen in the list in place of the one saved. */
  chosenKind?: CategoryKind;
}) {
  return (
    <EditCategoryFormsView
      category={category}
      impact={impact}
      chosenKind={chosenKind}
      edit={{ state: editState, pending: false, submit: preventSubmit }}
      remove={{ state: deleteState, pending: false, submit: preventSubmit }}
      confirmingDelete={confirmingDelete}
    />
  );
}

function EditCategoryFormsView({
  category,
  impact,
  edit,
  remove,
  confirmingDelete = false,
  chosenKind,
}: {
  category: CategoryDetails;
  impact: CategoryEditImpact;
  edit: FormBinding;
  remove: FormBinding;
  confirmingDelete?: boolean;
  chosenKind?: CategoryKind;
}) {
  const busy = edit.pending || remove.pending;
  return (
    <div className="flex flex-col gap-6">
      <FormCard
        title="Dane kategorii"
        description={
          category.parent === null
            ? "Kategoria główna."
            : `Podkategoria kategorii „${category.parent.name}”.`
        }
      >
        <CategoryFieldsForm
          defaults={{
            name: category.name,
            kind: chosenKind ?? category.kind,
            labeled: category.type === "labeled",
          }}
          edit={{ category, impact }}
          state={edit.state}
          pending={edit.pending}
          disabled={busy}
          submit={edit.submit}
        />
      </FormCard>
      {category.builtinRole === null && (
        <DeleteCategoryCard
          category={category}
          impact={impact}
          binding={remove}
          busy={busy}
          initiallyConfirming={confirmingDelete}
        />
      )}
    </div>
  );
}

/**
 * The deletion of a category: disabled, with the reason, while it has
 * subcategories or anything points at it; otherwise "Usuń" asks first, and
 * only "Tak, usuń kategorię" deletes.
 */
function DeleteCategoryCard({
  category,
  impact,
  binding,
  busy,
  initiallyConfirming,
}: {
  category: CategoryDetails;
  impact: CategoryEditImpact;
  binding: FormBinding;
  busy: boolean;
  initiallyConfirming: boolean;
}) {
  const question = useDeleteQuestion(initiallyConfirming);
  const { onKeyDown } = useDeleteQuestionKeyboard(question, { busy, deleting: binding.pending });
  const { open, ask, takeBack, askRef, takeBackRef } = question;
  const reasonId = useId();
  const questionId = useId();
  const reason = categoryUndeletableText({
    builtin: category.builtinRole !== null,
    children: impact.children,
    rules: impact.rules,
    references: impact.references,
  });
  // The rules keep it only when nothing before them does: then lead to them.
  const rulesLink =
    category.builtinRole === null && impact.children === 0 && impact.rules > 0;
  const shown = busy ? initialCategoryActionState : binding.state;
  return (
    <FormCard
      title="Usuń kategorię"
      description="Usunąć można kategorię bez podkategorii i transakcji, która nie pochodzi ze starej wersji."
    >
      <form
        action={binding.submit.action}
        onSubmit={binding.submit.onSubmit}
        aria-busy={binding.pending}
        className="flex flex-col gap-4"
      >
        <GeneralError state={shown} />
        {reason !== null ? (
          <>
            <p id={reasonId} className="text-sm text-muted-foreground">
              {reason}
            </p>
            {rulesLink && (
              <Button variant="outline" asChild className="w-full sm:w-fit">
                <Link href={`/rules?category=${category.id}`}>
                  <ListFilter aria-hidden="true" data-icon="inline-start" />
                  {categoryRulesLinkName}
                </Link>
              </Button>
            )}
            <Button
              type="button"
              variant="destructive"
              disabled
              aria-describedby={reasonId}
              className="w-full sm:w-fit"
            >
              <Trash2 aria-hidden="true" data-icon="inline-start" />
              Usuń
            </Button>
          </>
        ) : open ? (
          <div
            role="group"
            aria-labelledby={questionId}
            onKeyDown={onKeyDown}
            className="flex flex-col gap-3"
          >
            <p id={questionId} className="fbo-label text-sm font-medium">
              Usunąć kategorię „{category.name}”? Tego nie można cofnąć.
            </p>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <Button type="submit" variant="destructive" disabled={busy} className="w-full sm:w-auto">
                {binding.pending ? <Spinner /> : <Trash2 aria-hidden="true" data-icon="inline-start" />}
                {binding.pending ? "Usuwanie…" : "Tak, usuń kategorię"}
              </Button>
              <Button
                ref={takeBackRef}
                type="button"
                variant="outline"
                disabled={busy}
                onClick={takeBack}
                className="w-full sm:w-auto"
              >
                Nie usuwaj
              </Button>
            </div>
          </div>
        ) : (
          <Button
            ref={askRef}
            type="button"
            variant="destructive"
            disabled={busy}
            onClick={ask}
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

/** The cards of a category page while they load: the fields, and on the edit page the deletion. */
export function CategoryFormSkeleton({ withDelete = false }: { withDelete?: boolean }) {
  return (
    <div aria-busy="true" aria-label="Ładowanie kategorii" className="flex flex-col gap-6">
      <Skeleton className="h-96 w-full rounded-xl md:h-72" />
      {withDelete && <Skeleton className="h-56 w-full rounded-xl md:h-44" />}
    </div>
  );
}
