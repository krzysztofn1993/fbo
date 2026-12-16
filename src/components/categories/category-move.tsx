"use client";

// The move of a category to another place in the tree, on its own page: the
// choice of the root it goes under (every other root, and those that take no
// subcategory, labeled, with parts of their own or with items of the plan,
// listed with their reasons but never chosen), or the level of the roots for a
// subcategory, sent in the address so the server checks it; the preview of
// where it goes; and "Przenieś kategorię". A category that cannot move (the
// built-in one, a root with subcategories, a labeled root, or one with no
// place to go) gets an explanation instead of the form.
//
// `CategoryMoveForm` holds the action state, `CategoryMoveFormPreview` shows
// made-up states in the kitchen sink and never submits, and both render the
// same view; `CategoryMoveListPreview` shows the list of places open. The rest
// takes its data as props and reads nothing.

import { ArrowRightLeft, CircleAlert, Eye, FolderTree, Loader2 } from "lucide-react";
import Form from "next/form";
import Link from "next/link";
import { type FormEvent, useActionState, useId } from "react";

import { SearchListPreview } from "@/components/search-combobox";
import {
  CategoryCombobox,
  categoryListTexts,
  categorySearchGroups,
} from "@/components/transactions/category-combobox";
import { Alert, AlertTitle } from "@/components/ui/alert";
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
import { categoryKindNames, categoryMoveTexts, moveParentUnavailableText } from "@/i18n/pl";
import { moveCategoryToParentAction } from "@/lib/catalog/category-actions";
import {
  type CategoryPlaceActionState,
  categoryMoveMessage,
  initialCategoryPlaceActionState,
} from "@/lib/catalog/category-action-state";
import type {
  CategoryMovePreview,
  CategoryMoveRefusal,
  CategoryPlace,
} from "@/lib/catalog/category-move-queries";
import type { CategoryMoveParentOption, CategoryOption } from "@/lib/catalog/category-options";
import type { CategoryDetails } from "@/lib/catalog/queries";

import { categoryMoveHref } from "./category-hrefs";

/** The category being moved, as the page names it. */
export type CategoryMoveSource = Pick<CategoryDetails, "id" | "name" | "parentId"> & {
  /** "Root / Subcategory", or the name of a root. */
  path: string;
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

/** What the field shows for the level of the roots, a choice of a subcategory. */
const ROOT_LEVEL = categoryMoveTexts.rootLevel;

/** The places as options of the field: one that takes no subcategory says why. */
function placeOptions(parents: readonly CategoryMoveParentOption[]): CategoryOption[] {
  return parents.map((parent) =>
    parent.blockedBy.length === 0
      ? { id: parent.id, label: parent.label }
      : {
          id: parent.id,
          label: parent.label,
          unavailable: moveParentUnavailableText(parent.blockedBy),
        },
  );
}

/** A place in the tree, as the preview says where a category goes from or to. */
function placeText(place: CategoryPlace): string {
  return place === null ? "poziom główny" : `kategoria „${place.name}”`;
}

/** The choice of the place, sent in the address of the page. */
function PlaceForm({
  source,
  parents,
  chosen,
  refusal,
}: {
  source: CategoryMoveSource;
  parents: readonly CategoryMoveParentOption[];
  /** The root chosen, "" for the level of the roots, null for no choice yet. */
  chosen: string | null;
  refusal: CategoryMoveRefusal | null;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  const errorId = `${id}-error`;
  const subcategory = source.parentId !== null;
  // Only a root that takes the category is the value of the field: one named
  // in the address that does not leaves it empty, next to the refusal. For a
  // subcategory the empty field is "Poziom główny", so its preview would be
  // the move to the level of the roots, as before the list showed that root.
  const chosenParent = parents.find(
    (parent) => parent.id === chosen && parent.blockedBy.length === 0,
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="fbo-label font-heading text-base">
          Przenieś kategorię „{source.path}”
        </CardTitle>
        <CardDescription>
          Kategoria przejdzie na koniec wybranego miejsca razem ze swoimi transakcjami; jej rodzaj
          się nie zmieni.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {/* Keyed by the choice: a page kept hidden after navigation must not keep a stale one. */}
        <Form
          key={chosen ?? "none"}
          action={categoryMoveHref(source.id)}
          aria-label="Wybór nowego miejsca"
          className="flex flex-col gap-4"
        >
          <div className="flex min-w-0 flex-col gap-2 md:max-w-md">
            {/* The empty choice is the level of the roots, offered to a subcategory only. */}
            <CategoryCombobox
              name="parent"
              label="Nowe miejsce"
              options={placeOptions(parents)}
              defaultValue={chosenParent?.id}
              emptyLabel={subcategory ? ROOT_LEVEL : "Wybierz kategorię główną…"}
              emptyChoosable={subcategory}
              invalid={refusal !== null}
              describedBy={[refusal !== null ? errorId : null, noteId]
                .filter((part) => part !== null)
                .join(" ")}
            />
            <p id={noteId} className="text-sm text-muted-foreground">
              {subcategory ? categoryMoveTexts.subcategoryNote : categoryMoveTexts.rootNote}
            </p>
          </div>
          <Button type="submit" variant="outline" className="w-full sm:w-fit">
            <Eye aria-hidden="true" data-icon="inline-start" />
            Pokaż skutki
          </Button>
        </Form>
        {refusal !== null && (
          <Alert variant="destructive" className="mt-4">
            <CircleAlert aria-hidden="true" />
            <AlertTitle id={errorId}>{categoryMoveMessage(refusal)}</AlertTitle>
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}

/** A refusal of the move, above its button. */
function GeneralError({ state }: { state: CategoryPlaceActionState }) {
  if (state.status !== "error") {
    return null;
  }
  return (
    <Alert variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertTitle>{state.message}</AlertTitle>
    </Alert>
  );
}

/** The preview of the move to the chosen place and the form that confirms it. */
function PreviewCard({
  preview,
  state,
  pending,
  submit,
}: {
  preview: Extract<CategoryMovePreview, { ok: true }>;
  state: CategoryPlaceActionState;
  pending: boolean;
  submit: Submit;
}) {
  const { category, from, to } = preview;
  // A message from before a new submit would be stale while it runs.
  const shown = pending ? initialCategoryPlaceActionState : state;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="fbo-label font-heading text-base">Skutki przeniesienia</CardTitle>
        <CardDescription>Sprawdź, gdzie znajdzie się kategoria, i potwierdź.</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          action={submit.action}
          onSubmit={submit.onSubmit}
          aria-busy={pending}
          aria-label="Przeniesienie kategorii"
          className="flex flex-col gap-5"
        >
          <input type="hidden" name="parentId" value={to === null ? "" : to.id} />
          <div className="flex flex-col gap-2 rounded-lg bg-muted px-4 py-3">
            <p className="fbo-label text-sm font-medium">
              „{category.name}”: {placeText(from)} → {placeText(to)}
            </p>
            <p className="text-sm">
              {to === null
                ? "Stanie się kategorią główną, ostatnią na liście."
                : `Stanie się ostatnią podkategorią kategorii „${to.name}”.`}{" "}
              Rodzaj „{categoryKindNames[category.kind]}” i transakcje kategorii zostaną bez zmian,
              więc sumy miesięcy się nie zmienią.
            </p>
          </div>
          <GeneralError state={shown} />
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button type="submit" disabled={pending}>
              {pending ? (
                <Loader2
                  aria-hidden="true"
                  data-icon="inline-start"
                  className="animate-spin motion-reduce:animate-none"
                />
              ) : (
                <ArrowRightLeft aria-hidden="true" data-icon="inline-start" />
              )}
              {pending ? "Przenoszenie…" : "Przenieś kategorię"}
            </Button>
            <Button variant="outline" asChild>
              <Link href="/categories">Anuluj</Link>
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/** What the page shows: the choice, and the preview once a place is chosen. */
type MoveViewProps = {
  source: CategoryMoveSource;
  /** The other roots, each with the reasons it cannot take the category, if any. */
  parents: readonly CategoryMoveParentOption[];
  /** The place chosen in the address: a root, "" for the level of the roots, null for none. */
  chosen: string | null;
  /** The preview of the move to the chosen place; null for none chosen. */
  preview: CategoryMovePreview | null;
};

function CategoryMoveView({
  source,
  parents,
  chosen,
  preview,
  state,
  pending,
  submit,
}: MoveViewProps & {
  state: CategoryPlaceActionState;
  pending: boolean;
  submit: Submit;
}) {
  return (
    <div className="flex flex-col gap-6">
      <PlaceForm
        source={source}
        parents={parents}
        chosen={chosen}
        refusal={preview !== null && !preview.ok ? preview : null}
      />
      {preview !== null && preview.ok && (
        <PreviewCard preview={preview} state={state} pending={pending} submit={submit} />
      )}
    </div>
  );
}

/** The move page of a category: the choice, the preview and the confirmation. */
export function CategoryMoveForm(props: MoveViewProps) {
  const [state, action, pending] = useActionState(
    moveCategoryToParentAction.bind(null, props.source.id),
    initialCategoryPlaceActionState,
  );
  return <CategoryMoveView {...props} state={state} pending={pending} submit={{ action }} />;
}

/** The move page with a made-up state; it never submits. */
export function CategoryMoveFormPreview({
  state = initialCategoryPlaceActionState,
  ...props
}: MoveViewProps & { state?: CategoryPlaceActionState }) {
  return <CategoryMoveView {...props} state={state} pending={false} submit={preventSubmit} />;
}

/**
 * The list of places of a subcategory shown open in the page, as it opens
 * under the field: "Poziom główny" first, then the roots, those that cannot
 * take it with their reasons. For the kitchen sink; it chooses nothing.
 */
export function CategoryMoveListPreview({
  parents,
}: {
  parents: readonly CategoryMoveParentOption[];
}) {
  return (
    <SearchListPreview
      groups={categorySearchGroups(placeOptions(parents))}
      emptyLabel={ROOT_LEVEL}
      {...categoryListTexts}
    />
  );
}

/** Why a category cannot move, in place of the form. */
export type CategoryNotMovableReason = "builtin" | "has-children" | "labeled" | "no-places";

const notMovableTexts: Record<CategoryNotMovableReason, { title: string; description: string }> = {
  builtin: {
    title: "Kategorii wbudowanej nie można przenieść",
    description:
      "Zostaje kategorią główną, bo aplikacja ją po tym rozpoznaje. Jej miejsce na liście zmienisz przyciskami „W górę” i „W dół”.",
  },
  "has-children": {
    title: "Kategoria ma podkategorie",
    description:
      "Kategoria główna z podkategoriami nie może stać się podkategorią. Najpierw przenieś jej podkategorie albo je usuń.",
  },
  labeled: {
    title: "Kategoria z etykietami zostaje kategorią główną",
    description:
      "Etykiety ma tylko kategoria główna. Jej miejsce na liście zmienisz przyciskami „W górę” i „W dół”.",
  },
  "no-places": {
    title: "Nie ma kategorii głównej, pod którą można ją przenieść",
    description: categoryMoveTexts.noPlacesDescription,
  },
};

/** A category that cannot move: why, and the way back to the tree. */
export function CategoryNotMovable({ reason }: { reason: CategoryNotMovableReason }) {
  const { title, description } = notMovableTexts[reason];
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FolderTree aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" asChild>
          <Link href="/categories">Wróć do kategorii</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
