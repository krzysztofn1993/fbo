"use client";

// The forms of the page of a tag, a card each: its name, its colour and its
// deletion, which asks first. A save goes back to the list of tags; a refusal
// is said in a toast, and one of the name or the colour also stays under its
// field. Each card is a view that takes its state as props, so the kitchen
// sink shows it with made-up data and a form that never submits.

import { Check, Save, Trash2 } from "lucide-react";
import Link from "next/link";
import { type FormEvent, type ReactNode, useActionState, useId } from "react";

import { useAnswerToast } from "@/components/answer-toast";
import { useDeleteQuestion, useDeleteQuestionKeyboard } from "@/components/delete-question";
import { Field, Spinner } from "@/components/form-field";
import { FieldError } from "@/components/transactions/split-editor";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { tagColorNames, tagPageTexts } from "@/i18n/pl";
import { messageAnswer } from "@/lib/answer-toast";
import { deleteTagAction, recolorTagAction, renameTagAction } from "@/lib/tags/actions";
import { noTagColorFree, type TagColorChoice, tagColorChoices } from "@/lib/tags/colors";
import type { TagSummary, TagWithCount } from "@/lib/tags/queries";
import {
  initialTagFormActionState,
  TAG_NAME_INPUT_MAX_LENGTH,
  type TagFormActionState,
} from "@/lib/tags/tag-action-state";
import { cn } from "@/lib/utils";

import { tagColorClasses } from "./tag-chip";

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

/** What each card takes of its form. */
type FormBinding = {
  submit: Submit;
  /** Whether this form is being sent. */
  pending: boolean;
  /** Whether any form of the page is, which holds every button. */
  busy: boolean;
};

const idleForm: FormBinding = { submit: preventSubmit, pending: false, busy: false };

function FormCard({
  title,
  description,
  form,
  children,
}: {
  title: string;
  description?: string;
  form: FormBinding;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-heading text-base">{title}</CardTitle>
        {description !== undefined && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>
        <form
          action={form.submit.action}
          onSubmit={form.submit.onSubmit}
          aria-busy={form.pending}
          aria-label={title}
          className="flex flex-col gap-4"
        >
          {children}
        </form>
      </CardContent>
    </Card>
  );
}

function SaveButton({ form, children }: { form: FormBinding; children: string }) {
  return (
    <Button type="submit" disabled={form.busy} className="w-full sm:w-fit">
      {form.pending ? <Spinner /> : <Save aria-hidden="true" data-icon="inline-start" />}
      {form.pending ? tagPageTexts.saving : children}
    </Button>
  );
}

/** The refusal of `field`, unless a form runs: it would be stale then. */
function refusalOf(
  state: TagFormActionState,
  field: "name" | "color",
  form: FormBinding,
): string | null {
  return !form.busy && state.status === "error" && state.field === field ? state.message : null;
}

function NameCard({
  name,
  state,
  form,
}: {
  name: string;
  state: TagFormActionState;
  form: FormBinding;
}) {
  return (
    <FormCard title={tagPageTexts.nameTitle} form={form}>
      <Field label={tagPageTexts.nameLabel} error={refusalOf(state, "name", form)}>
        {({ id, describedBy, invalid }) => (
          <Input
            id={id}
            name="name"
            type="text"
            autoComplete="off"
            maxLength={TAG_NAME_INPUT_MAX_LENGTH}
            required
            defaultValue={state.status === "error" ? (state.name ?? name) : name}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
          />
        )}
      </Field>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <SaveButton form={form}>{tagPageTexts.saveName}</SaveButton>
        <Button asChild variant="outline" className="w-full sm:w-auto">
          <Link href="/tags">{tagPageTexts.cancel}</Link>
        </Button>
      </div>
    </FormCard>
  );
}

/**
 * One colour of the palette: a radio button drawn as a swatch with its Polish
 * name (under it on a phone, where the longest name would not fit beside it),
 * the chosen one with a check mark. A colour other tags have names the
 * first of them, and cannot be chosen unless `choice.available`.
 */
function ColorOption({ choice, chosen }: { choice: TagColorChoice; chosen: boolean }) {
  const { color, takenBy, available } = choice;
  const id = useId();
  const noteId = `${id}-note`;
  return (
    <label
      className={cn(
        "group relative flex min-h-11 min-w-0 flex-col items-start gap-1.5 rounded-lg border p-2 text-sm transition-colors select-none sm:flex-row sm:items-center sm:gap-2",
        available
          ? "cursor-pointer border-input hover:bg-muted has-checked:border-primary has-checked:bg-accent has-checked:text-accent-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
          : "cursor-not-allowed border-dashed border-border text-muted-foreground",
      )}
    >
      <input
        type="radio"
        name="color"
        value={color}
        defaultChecked={chosen}
        disabled={!available}
        aria-labelledby={id}
        aria-describedby={takenBy.length > 0 ? noteId : undefined}
        className="sr-only"
      />
      <span
        aria-hidden="true"
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-sm text-tag-foreground",
          tagColorClasses[color],
        )}
      >
        <Check className="hidden size-5 group-has-checked:block" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span id={id} className="kn-label-words font-medium">
          {tagColorNames[color]}
        </span>
        {takenBy.length > 0 && (
          <span id={noteId} className="kn-label text-xs">
            {tagPageTexts.colorTaken(takenBy)}
          </span>
        )}
      </span>
    </label>
  );
}

function ColorCard({
  tag,
  tags,
  state,
  form,
}: {
  tag: TagSummary;
  tags: readonly TagSummary[];
  state: TagFormActionState;
  form: FormBinding;
}) {
  const errorId = useId();
  const error = refusalOf(state, "color", form);
  const choices = tagColorChoices(tag, tags);
  // A colour refused for another reason stays chosen, while it still can be.
  const kept = state.status === "error" ? state.color : undefined;
  const chosen = choices.some((choice) => choice.color === kept && choice.available)
    ? kept
    : tag.color;
  return (
    <FormCard
      title={tagPageTexts.colorTitle}
      description={
        noTagColorFree(new Set(tags.map((each) => each.color)))
          ? tagPageTexts.noColorFree
          : tagPageTexts.colorsFree
      }
      form={form}
    >
      <fieldset
        role="radiogroup"
        aria-invalid={error !== null || undefined}
        aria-describedby={error !== null ? errorId : undefined}
        className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4"
      >
        <legend className="sr-only">{tagPageTexts.colorTitle}</legend>
        {choices.map((choice) => (
          <ColorOption key={choice.color} choice={choice} chosen={choice.color === chosen} />
        ))}
      </fieldset>
      {error !== null && <FieldError id={errorId}>{error}</FieldError>}
      <SaveButton form={form}>{tagPageTexts.saveColor}</SaveButton>
    </FormCard>
  );
}

/** The deletion; its refusal is said by the toast alone. */
function DeleteCard({
  transactionCount,
  form,
  initiallyAsking = false,
}: {
  transactionCount: number;
  form: FormBinding;
  initiallyAsking?: boolean;
}) {
  const question = useDeleteQuestion(initiallyAsking);
  const { onKeyDown } = useDeleteQuestionKeyboard(question, {
    busy: form.busy,
    deleting: form.pending,
  });
  const { open, ask, takeBack, askRef, takeBackRef } = question;
  const questionId = useId();
  return (
    <FormCard
      title={tagPageTexts.deleteTitle}
      description={tagPageTexts.deleteDescription}
      form={form}
    >
      <input type="hidden" name="expectedCount" value={transactionCount} />
      {open ? (
        <div
          role="group"
          aria-labelledby={questionId}
          onKeyDown={onKeyDown}
          className="flex flex-col gap-3"
        >
          <p id={questionId} className="text-sm font-medium">
            {tagPageTexts.question(transactionCount)}
          </p>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button
              type="submit"
              variant="destructive"
              disabled={form.busy}
              className="w-full sm:w-auto"
            >
              {form.pending ? <Spinner /> : <Trash2 aria-hidden="true" data-icon="inline-start" />}
              {form.pending ? tagPageTexts.deleting : tagPageTexts.confirm}
            </Button>
            <Button
              ref={takeBackRef}
              type="button"
              variant="outline"
              disabled={form.busy}
              onClick={takeBack}
              className="w-full sm:w-auto"
            >
              {tagPageTexts.takeBack}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          ref={askRef}
          type="button"
          variant="destructive"
          disabled={form.busy}
          onClick={ask}
          className="w-full sm:w-fit"
        >
          <Trash2 aria-hidden="true" data-icon="inline-start" />
          {tagPageTexts.ask}
        </Button>
      )}
    </FormCard>
  );
}

/** The forms of the page of `tag`; `tags` is every tag there is, for the colours they have. */
export function EditTagForms({ tag, tags }: { tag: TagWithCount; tags: readonly TagSummary[] }) {
  const [renameState, renameAction, renaming] = useActionState(
    renameTagAction.bind(null, tag.id),
    initialTagFormActionState,
  );
  const [recolorState, recolorAction, recoloring] = useActionState(
    recolorTagAction.bind(null, tag.id),
    initialTagFormActionState,
  );
  const [deleteState, deleteAction, deleting] = useActionState(
    deleteTagAction.bind(null, tag.id),
    initialTagFormActionState,
  );
  // The three forms of the page answer in one toast.
  const toastId = useId();
  useAnswerToast(messageAnswer(renameState), renameState, toastId);
  useAnswerToast(messageAnswer(recolorState), recolorState, toastId);
  useAnswerToast(messageAnswer(deleteState), deleteState, toastId);
  const busy = renaming || recoloring || deleting;
  return (
    <div className="flex flex-col gap-6">
      <NameCard
        name={tag.name}
        state={renameState}
        form={{ submit: { action: renameAction }, pending: renaming, busy }}
      />
      <ColorCard
        tag={tag}
        tags={tags}
        state={recolorState}
        form={{ submit: { action: recolorAction }, pending: recoloring, busy }}
      />
      <DeleteCard
        transactionCount={tag.transactionCount}
        form={{ submit: { action: deleteAction }, pending: deleting, busy }}
      />
    </div>
  );
}

/** The card of the name with a made-up state; it never submits. */
export function TagNameCardPreview({
  name,
  state = initialTagFormActionState,
}: {
  name: string;
  state?: TagFormActionState;
}) {
  return <NameCard name={name} state={state} form={idleForm} />;
}

/** The card of the colour with a made-up state; it never submits. */
export function TagColorCardPreview({
  tag,
  tags,
  state = initialTagFormActionState,
}: {
  tag: TagSummary;
  tags: readonly TagSummary[];
  state?: TagFormActionState;
}) {
  return <ColorCard tag={tag} tags={tags} state={state} form={idleForm} />;
}

/** The card of the deletion with its question open; it never submits. */
export function TagDeleteCardPreview({ transactionCount }: { transactionCount: number }) {
  return <DeleteCard transactionCount={transactionCount} form={idleForm} initiallyAsking />;
}
