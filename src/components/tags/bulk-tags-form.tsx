"use client";

// The confirmation of a change of the tags of many transactions, reached from
// the bar of the list: how many are chosen, whether to put tags on or take
// them off, and one or more tags, each with the number of the chosen
// transactions that have it. A tag to put on can be a new one, made with the
// save; to take off, only tags the chosen transactions have are offered. A tag
// the chosen change does not take leaves the list and is never sent, and comes
// back with the other change (`chosenForChange`). The submit sends the
// selection and the count shown back to the action, which refuses when the set
// changed in between.
//
// A refusal is said in a toast, and one of the chosen tags also stays under
// their field; the tags stay chosen. `BulkTagsForm` holds the action state,
// `BulkTagsFormPreview` shows made-up choices and refusals in the kitchen sink
// and never submits, and both render the same view. The rest takes its data as
// props and reads nothing.

import { Hash, SearchX } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useActionState, useRef, useState } from "react";

import { useAnswerToast } from "@/components/answer-toast";
import { Field, Spinner, SwitchField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { bulkTagsTexts } from "@/i18n/pl";
import { messageAnswer } from "@/lib/answer-toast";
import type { TagId } from "@/lib/ids";
import { changeTransactionTagsAction } from "@/lib/tags/actions";
import {
  BULK_TAG_CHANGES,
  type BulkTagChange,
  type BulkTagChoice,
  chosenForChange,
  offeredTags,
  type SelectionTag,
  withoutTag,
} from "@/lib/tags/bulk-tags";
import type { TagColor } from "@/lib/tags/colors";
import { type BulkTagsActionState, initialBulkTagsActionState } from "@/lib/tags/tag-action-state";

import { TagChip } from "./tag-chip";
import { TagInput } from "./tag-input";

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

const CHANGE_OPTIONS = BULK_TAG_CHANGES.map((change) => ({
  value: change,
  label: bulkTagsTexts.change[change],
}));

const noChoice: BulkTagChoice = { tagIds: [], newNames: [] };

/** A chosen tag as its row shows it; a new one has neither an ID nor a colour yet. */
type ChosenTag = { id?: TagId; name: string; color: TagColor | null; selectedCount: number };

/** The chosen tags, each with the number of the chosen transactions that have it. */
function ChosenTags({
  tags,
  total,
  disabled,
  onRemove,
}: {
  tags: readonly ChosenTag[];
  total: number;
  disabled: boolean;
  onRemove: (tag: ChosenTag) => void;
}) {
  return (
    <ul aria-label={bulkTagsTexts.listName} className="flex flex-col gap-3">
      {tags.map((tag) => (
        <li key={tag.id ?? tag.name} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <TagChip
            tag={tag}
            removeName={bulkTagsTexts.removeFromChoice(tag.name)}
            disabled={disabled}
            onRemove={() => onRemove(tag)}
          />
          <span className="text-sm text-muted-foreground tabular-nums">
            {bulkTagsTexts.haveTag(tag.selectedCount, total)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function BulkTagsView({
  query,
  total,
  tags,
  backHref,
  state,
  pending,
  submit,
  initialChange = "add",
  initialChoice = noChoice,
}: {
  query: string;
  total: number;
  tags: readonly SelectionTag[];
  backHref: string;
  state: BulkTagsActionState;
  pending: boolean;
  submit: Submit;
  initialChange?: BulkTagChange;
  initialChoice?: BulkTagChoice;
}) {
  const fieldRef = useRef<HTMLInputElement>(null);
  const [change, setChange] = useState<BulkTagChange>(initialChange);
  const [choice, setChoice] = useState(initialChoice);
  const offered = offeredTags(change, tags);
  const nothingToRemove = change === "remove" && offered.length === 0;
  const chosen = chosenForChange(change, choice, tags);
  const rows: ChosenTag[] = [
    ...chosen.tags,
    ...chosen.newNames.map((name) => ({ name, color: null, selectedCount: 0 })),
  ];
  // A refusal from before a new submit would be stale while it runs.
  const error =
    !pending && state.status === "error" && state.field === "tags" ? state.message : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-heading text-base">{bulkTagsTexts.chosen(total)}</CardTitle>
        <CardDescription>{bulkTagsTexts.effect}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          action={submit.action}
          onSubmit={submit.onSubmit}
          aria-busy={pending}
          aria-label={bulkTagsTexts.title}
          className="flex flex-col gap-5"
        >
          <input type="hidden" name="query" value={query} />
          <input type="hidden" name="expectedCount" value={total} />
          <div className="flex flex-col gap-5 md:max-w-md">
            <SwitchField
              legend={bulkTagsTexts.changeLegend}
              name="change"
              options={CHANGE_OPTIONS}
              defaultValue={initialChange}
              onValueChange={setChange}
            />
            <Field
              label={bulkTagsTexts.field[change]}
              term="tag"
              error={error}
              note={nothingToRemove ? bulkTagsTexts.nothingToRemove : bulkTagsTexts.note[change]}
            >
              {({ id, describedBy, invalid }) => (
                <TagInput
                  ref={fieldRef}
                  id={id}
                  tags={offered}
                  chosenIds={chosen.tags.map((tag) => tag.id)}
                  chosenNames={chosen.newNames}
                  disabled={pending || nothingToRemove}
                  placeholder={bulkTagsTexts.placeholder[change]}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  allowCreate={change === "add"}
                  onPick={(tag) => setChoice({ ...choice, tagIds: [...choice.tagIds, tag.id] })}
                  onCreate={(name) =>
                    setChoice({ ...choice, newNames: [...choice.newNames, name] })
                  }
                />
              )}
            </Field>
          </div>
          {rows.length > 0 && (
            <ChosenTags
              tags={rows}
              total={total}
              disabled={pending}
              onRemove={(tag) => {
                setChoice(withoutTag(choice, tag));
                // The button goes away with its chip and would take the focus along.
                fieldRef.current?.focus();
              }}
            />
          )}
          {chosen.tags.map((tag) => (
            <input key={tag.id} type="hidden" name="tagId" value={tag.id} />
          ))}
          {chosen.newNames.map((name) => (
            <input key={name} type="hidden" name="newTag" value={name} />
          ))}
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button type="submit" disabled={pending || rows.length === 0}>
              {pending ? <Spinner /> : <Hash aria-hidden="true" data-icon="inline-start" />}
              {pending ? bulkTagsTexts.pending[change] : bulkTagsTexts.submit[change]}
            </Button>
            <Button variant="outline" asChild>
              <Link href={backHref}>{bulkTagsTexts.cancel}</Link>
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/**
 * The confirmation form of the page: `total` transactions chosen, `tags` every
 * tag there is with the number of them that have it.
 */
export function BulkTagsForm({
  query,
  total,
  tags,
  backHref,
}: {
  query: string;
  total: number;
  tags: readonly SelectionTag[];
  backHref: string;
}) {
  const [state, action, pending] = useActionState(
    changeTransactionTagsAction,
    initialBulkTagsActionState,
  );
  useAnswerToast(messageAnswer(state), state);
  return (
    <BulkTagsView
      query={query}
      total={total}
      tags={tags}
      backHref={backHref}
      state={state}
      pending={pending}
      submit={{ action }}
    />
  );
}

/** The confirmation form with a made-up choice and state; it never submits. */
export function BulkTagsFormPreview({
  total,
  tags,
  initialChange,
  initialChoice,
  state = initialBulkTagsActionState,
}: {
  total: number;
  tags: readonly SelectionTag[];
  initialChange?: BulkTagChange;
  initialChoice?: BulkTagChoice;
  state?: BulkTagsActionState;
}) {
  return (
    <BulkTagsView
      query=""
      total={total}
      tags={tags}
      backHref="/transactions"
      state={state}
      pending={false}
      submit={preventSubmit}
      initialChange={initialChange}
      initialChoice={initialChoice}
    />
  );
}

/** No transaction to change: none chosen, or none of them there any more. */
export function NothingToTag({ backHref }: { backHref: string }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchX aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{bulkTagsTexts.nothingTitle}</EmptyTitle>
        <EmptyDescription>{bulkTagsTexts.nothingDescription}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" asChild>
          <Link href={backHref}>{bulkTagsTexts.nothingBack}</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/** The shape of the confirmation while it loads. */
export function BulkTagsSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label={bulkTagsTexts.loading}>
      <Card>
        <CardHeader className="gap-2">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-5 w-full" />
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="flex flex-col gap-2 md:max-w-md">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-11 md:h-10" />
          </div>
          <div className="flex flex-col gap-2 md:max-w-md">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-11 md:h-10" />
            <Skeleton className="h-5 w-3/4" />
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Skeleton className="h-11 sm:w-32 md:h-10" />
            <Skeleton className="h-11 sm:w-24 md:h-10" />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
