"use client";

// The tags of one transaction and the field that adds one, saved at once with
// each choice: a tag picked or made in the field, or taken off by the button
// of its chip. It shows the tags of the last answer, and those of its props
// again whenever the page gives new ones. While a write runs the controls are
// disabled, and after it the focus goes back to the field, unless the user has
// moved on to something else.
//
// Each answer is a toast, fired where the answer comes and not by an effect,
// so it is said also when the editor is gone by then. The toasts of one
// transaction share a base ID, so each answer closes the one before it. A
// refusal of what was typed also stays under the field.
// `TransactionTagEditor` holds the action state, `TransactionTagEditorPreview`
// shows a made-up one in the kitchen sink and never saves, and both render the
// same view.

import {
  type ReactNode,
  type RefObject,
  startTransition,
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { showAnswerToast } from "@/components/answer-toast";
import { useFieldIds } from "@/components/form-field";
import { FieldError } from "@/components/transactions/split-editor";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Term } from "@/components/ui/term";
import { tagTexts } from "@/i18n/pl";
import { messageAnswer } from "@/lib/answer-toast";
import type { TagId, TransactionId } from "@/lib/ids";
import { addTransactionTagAction, removeTransactionTagAction } from "@/lib/tags/actions";
import type { TagSummary } from "@/lib/tags/queries";
import {
  initialTransactionTagsActionState,
  type TransactionTagsActionState,
} from "@/lib/tags/tag-action-state";
import { transactionsHref } from "@/lib/transactions/filters";

import { TagChip } from "./tag-chip";
import { TagInput } from "./tag-input";

/** One change of the tags: the field of its form and which action takes it. */
type TagChange =
  | { change: "add"; field: "tagId" | "name"; value: string }
  | { change: "remove"; field: "tagId"; value: TagId };

/** The card "Tagi" of the details, around the editor. */
export function TransactionTagsCard({ children }: { children: ReactNode }) {
  const headingId = useId();
  return (
    <Card role="region" aria-labelledby={headingId}>
      <CardHeader>
        <CardTitle>
          <h2 id={headingId}>
            <Term term="tag">{tagTexts.cardTitle}</Term>
          </h2>
        </CardTitle>
        <CardDescription>{tagTexts.cardDescription}</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function TagEditorView({
  tags,
  allTags,
  state,
  pending,
  linked,
  onChange,
  onOpenChange,
  rootRef,
  fieldRef,
}: {
  tags: readonly TagSummary[];
  allTags: readonly TagSummary[];
  state: TransactionTagsActionState;
  pending: boolean;
  /** Whether each chip leads to the list filtered by its tag. */
  linked: boolean;
  onChange: (change: TagChange) => void;
  onOpenChange?: (open: boolean) => void;
  rootRef?: RefObject<HTMLDivElement | null>;
  fieldRef?: RefObject<HTMLInputElement | null>;
}) {
  // A refusal from before a new change would be stale while it runs.
  const error =
    !pending && state.status === "error" && state.field === "tag" ? state.message : null;
  const { id, errorId, describedBy } = useFieldIds(error, false);
  return (
    <div ref={rootRef} aria-busy={pending} className="flex flex-col gap-5">
      {tags.length === 0 ? (
        <p className="text-sm text-muted-foreground">{tagTexts.empty}</p>
      ) : (
        <ul aria-label={tagTexts.listName} className="flex flex-wrap gap-3">
          {tags.map((tag) => (
            <li key={tag.id} className="flex max-w-full min-w-0">
              <TagChip
                tag={tag}
                href={linked ? transactionsHref({ tags: [tag.id] }) : undefined}
                disabled={pending}
                onRemove={() => onChange({ change: "remove", field: "tagId", value: tag.id })}
              />
            </li>
          ))}
        </ul>
      )}
      <div className="flex w-full max-w-sm flex-col gap-2">
        <Label htmlFor={id}>{tagTexts.addLabel}</Label>
        <TagInput
          ref={fieldRef}
          id={id}
          tags={allTags}
          chosenIds={tags.map((tag) => tag.id)}
          disabled={pending}
          placeholder={tagTexts.addPlaceholder}
          aria-invalid={error !== null || undefined}
          aria-describedby={describedBy}
          allowCreate
          onPick={(tag) => onChange({ change: "add", field: "tagId", value: tag.id })}
          onCreate={(name) => onChange({ change: "add", field: "name", value: name })}
          onOpenChange={onOpenChange}
        />
        {error !== null && <FieldError id={errorId}>{error}</FieldError>}
      </div>
    </div>
  );
}

/**
 * Puts the focus in the field once a write has ended, when the write took the
 * focus away: it is nowhere, on a box around the editor (a panel takes the
 * focus of a control that is gone) or still in the editor. A control elsewhere
 * that the user went to meanwhile keeps it.
 */
function useFocusAfterWrite(
  pending: boolean,
  root: RefObject<HTMLDivElement | null>,
  field: RefObject<HTMLInputElement | null>,
): void {
  const wasPending = useRef(false);
  useEffect(() => {
    if (pending) {
      wasPending.current = true;
      return;
    }
    if (!wasPending.current) {
      return;
    }
    wasPending.current = false;
    const focused = document.activeElement;
    if (
      root.current !== null &&
      (focused === null || focused.contains(root.current) || root.current.contains(focused))
    ) {
      field.current?.focus();
    }
  }, [pending, root, field]);
}

/**
 * The editor of the tags of a transaction. `tags` are its tags as the page
 * read them, and `allTags` every tag there is. A panel around it gives
 * `fieldRef`, to put the focus in the field, and `onOpenChange`, called when
 * the suggestions of the field open or close; it must stay the same function.
 * With `linked`, on the page of the transaction, each chip leads to the list
 * filtered by its tag.
 */
export function TransactionTagEditor({
  transactionId,
  tags,
  allTags,
  linked = false,
  fieldRef: givenFieldRef,
  onOpenChange,
}: {
  transactionId: TransactionId;
  tags: readonly TagSummary[];
  allTags: readonly TagSummary[];
  linked?: boolean;
  fieldRef?: RefObject<HTMLInputElement | null>;
  onOpenChange?: (open: boolean) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const ownFieldRef = useRef<HTMLInputElement>(null);
  const fieldRef = givenFieldRef ?? ownFieldRef;
  const [state, dispatch, pending] = useActionState(
    async (previous: TransactionTagsActionState, { change, field, value }: TagChange) => {
      const formData = new FormData();
      formData.set(field, value);
      const action = change === "add" ? addTransactionTagAction : removeTransactionTagAction;
      const result = await action(transactionId, previous, formData);
      const answer = messageAnswer(result);
      if (answer !== null) {
        showAnswerToast(answer, `tags-${transactionId}`);
      }
      return result;
    },
    initialTransactionTagsActionState,
  );
  useFocusAfterWrite(pending, rootRef, fieldRef);

  // What is shown follows whichever came last: the tags of an answer, or new
  // props, which win when both come together, as the page was read after the
  // write.
  const [shown, setShown] = useState({ tags, props: tags, state });
  if (shown.props !== tags || shown.state !== state) {
    setShown({
      tags:
        shown.props !== tags ? tags : state.status === "saved" ? state.tags : shown.tags,
      props: tags,
      state,
    });
  }

  return (
    <TagEditorView
      tags={shown.tags}
      allTags={allTags}
      state={state}
      pending={pending}
      linked={linked}
      onChange={(change) => startTransition(() => dispatch(change))}
      onOpenChange={onOpenChange}
      rootRef={rootRef}
      fieldRef={fieldRef}
    />
  );
}

/** The editor with a made-up state, whose refusal it shows; it never saves. */
export function TransactionTagEditorPreview({
  tags,
  allTags,
  linked = false,
  state = initialTransactionTagsActionState,
}: {
  tags: readonly TagSummary[];
  allTags: readonly TagSummary[];
  linked?: boolean;
  state?: TransactionTagsActionState;
}) {
  return (
    <TagEditorView
      tags={tags}
      allTags={allTags}
      state={state}
      pending={false}
      linked={linked}
      onChange={() => undefined}
    />
  );
}
