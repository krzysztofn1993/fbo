"use client";

// The actions of a row of the category tree: the order buttons, which move the
// category one place up or down among its siblings, and the menu with the
// pages of the category (its edit page, a new subcategory under a root, the
// labels of a labeled one, the move to another place and the merge into
// another category, when the category can take them).
//
// The order buttons are one form with two submit buttons, so they work before
// the page's script has loaded too; the tree is shown again in the new order,
// and the button that moved the category takes the focus back (the other one
// when it now stands at the edge); a refusal is said in a toast. The kitchen
// sink shows them with a form that never submits.

import {
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  Ellipsis,
  Merge,
  Pencil,
  Plus,
  Tags,
} from "lucide-react";
import Link from "next/link";
import { type FormEvent, useActionState, useEffect, useRef } from "react";

import { useAnswerToast } from "@/components/answer-toast";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { Answer } from "@/lib/answer-toast";
import {
  initialMoveCategoryActionState,
  type MoveCategoryActionState,
} from "@/lib/catalog/category-action-state";
import { moveCategoryAction } from "@/lib/catalog/category-actions";
import type { CategoryId } from "@/lib/ids";

import {
  categoryEditHref,
  categoryLabelsHref,
  categoryMergeHref,
  categoryMoveHref,
  newCategoryHref,
} from "./category-hrefs";

type OrderButtonsProps = {
  id: CategoryId;
  name: string;
  /** First among its siblings: it does not move up. */
  first: boolean;
  /** Last among its siblings: it does not move down. */
  last: boolean;
};

const preventSubmit = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
};

/** The toast of a move: only a refusal; the new order of the tree says the rest. */
function orderAnswer(state: MoveCategoryActionState): Answer | null {
  return state.status === "error" ? { tone: "error", message: state.message } : null;
}

/** "W górę" and "W dół" of a category. */
export function CategoryOrderButtons(props: OrderButtonsProps) {
  const [state, action, pending] = useActionState(
    moveCategoryAction.bind(null, props.id),
    initialMoveCategoryActionState,
  );
  useAnswerToast(orderAnswer(state), state);
  return <OrderButtonsView {...props} state={state} pending={pending} action={action} />;
}

/** The order buttons with made-up data; they never submit. */
export function CategoryOrderButtonsPreview(props: OrderButtonsProps) {
  return (
    <OrderButtonsView
      {...props}
      state={initialMoveCategoryActionState}
      pending={false}
      onSubmit={preventSubmit}
    />
  );
}

function OrderButtonsView({
  name,
  first,
  last,
  state,
  pending,
  action,
  onSubmit,
}: OrderButtonsProps & {
  state: MoveCategoryActionState;
  pending: boolean;
  action?: (formData: FormData) => void;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const up = useRef<HTMLButtonElement>(null);
  const down = useRef<HTMLButtonElement>(null);
  // The button pressed, or the other one when the category now stands at the
  // edge and the pressed one is disabled.
  const focusUp =
    state.status === "moved" && ((state.direction === "up" && !first) || last);
  const focusDown = state.status === "moved" && !focusUp;
  const movedAt = state.status === "moved" ? state.at : null;
  useEffect(() => {
    if (movedAt === null) {
      return;
    }
    (focusUp ? up : down).current?.focus();
  }, [movedAt, focusUp]);

  return (
    <form
      action={action}
      onSubmit={onSubmit}
      aria-busy={pending}
      aria-label={`Kolejność: ${name}`}
      className="flex flex-wrap items-center justify-end gap-1"
    >
      <Button
        ref={up}
        type="submit"
        name="direction"
        value="up"
        variant="ghost"
        size="icon"
        disabled={first || pending}
        // Before the script loads, the page shown after a move puts the focus here.
        autoFocus={focusUp}
        aria-label={`W górę: ${name}`}
        title="W górę"
      >
        <ArrowUp aria-hidden="true" />
      </Button>
      <Button
        ref={down}
        type="submit"
        name="direction"
        value="down"
        variant="ghost"
        size="icon"
        disabled={last || pending}
        autoFocus={focusDown}
        aria-label={`W dół: ${name}`}
        title="W dół"
      >
        <ArrowDown aria-hidden="true" />
      </Button>
    </form>
  );
}

type ActionsMenuProps = {
  id: CategoryId;
  name: string;
  /** A root that takes subcategories: not labeled. */
  takesSubcategories: boolean;
  /** A labeled category, whose labels have a page. */
  labeled: boolean;
  /**
   * A category that may move to another place: not built in, and neither a
   * root with subcategories nor a labeled root, which stay roots.
   */
  movable: boolean;
  /** A category that may merge into another: not built in, without subcategories. */
  mergeable: boolean;
};

/** The menu of the pages of a category. */
export function CategoryActionsMenu({
  id,
  name,
  takesSubcategories,
  labeled,
  movable,
  mergeable,
}: ActionsMenuProps) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Działania: ${name}`} title="Działania">
          <Ellipsis aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60 p-1">
        <ul aria-label={`Działania: ${name}`} className="flex flex-col">
          <li>
            <Button asChild variant="ghost" className="w-full justify-start">
              <Link href={categoryEditHref(id)}>
                <Pencil aria-hidden="true" data-icon="inline-start" />
                Edytuj
              </Link>
            </Button>
          </li>
          {takesSubcategories && (
            <li>
              <Button asChild variant="ghost" className="w-full justify-start">
                <Link href={newCategoryHref(id)}>
                  <Plus aria-hidden="true" data-icon="inline-start" />
                  Dodaj podkategorię
                </Link>
              </Button>
            </li>
          )}
          {labeled && (
            <li>
              <Button asChild variant="ghost" className="w-full justify-start">
                <Link href={categoryLabelsHref(id)}>
                  <Tags aria-hidden="true" data-icon="inline-start" />
                  Etykiety
                </Link>
              </Button>
            </li>
          )}
          {movable && (
            <li>
              <Button asChild variant="ghost" className="w-full justify-start">
                <Link href={categoryMoveHref(id)}>
                  <ArrowRightLeft aria-hidden="true" data-icon="inline-start" />
                  Przenieś…
                </Link>
              </Button>
            </li>
          )}
          {mergeable && (
            <li>
              <Button asChild variant="ghost" className="w-full justify-start">
                <Link href={categoryMergeHref(id)}>
                  <Merge aria-hidden="true" data-icon="inline-start" />
                  Scal z…
                </Link>
              </Button>
            </li>
          )}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
