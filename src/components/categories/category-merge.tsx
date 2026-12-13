"use client";

// The merge of one category into another, on its own page: the choice of the
// category it goes into (only categories a part can be in, labeled ones only
// for a labeled category, sent in the address so the server counts the
// preview), the preview of what the merge does (how many parts move, how many
// transactions are approved, whether the kind and with it the totals of the
// months change, which labels the parts get, and how many items of budgets,
// terms and matches of fixed items move, when any do), and "Scal kategorie" after
// the warning that a merge cannot be undone. The confirmation sends the
// numbers it showed, and the action refuses when they changed in between. A
// category that cannot be merged gets an explanation instead of the form.
//
// `CategoryMergeForm` holds the action state, `CategoryMergeFormPreview` shows
// made-up states in the kitchen sink and never submits, and both render the
// same view. The rest takes its data as props and reads nothing.

import { CircleAlert, Eye, FolderTree, Loader2, Merge, TriangleAlert } from "lucide-react";
import Form from "next/form";
import Link from "next/link";
import { type FormEvent, useActionState, useId } from "react";

import { CategoryCombobox } from "@/components/transactions/category-combobox";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import {
  categoryKindNames,
  categoryMergeBudgetJoinText,
  categoryMergePlanNames,
  partCountName,
} from "@/i18n/pl";
import { mergeCategoriesAction } from "@/lib/catalog/category-actions";
import {
  type CategoryPlaceActionState,
  categoryMergeMessage,
  initialCategoryPlaceActionState,
} from "@/lib/catalog/category-action-state";
import type { CategoryOption } from "@/lib/catalog/category-options";
import type {
  CategoryMergeCounts,
  CategoryMergePreview,
  CategoryMergeRefused,
  CategoryMergeRelabel,
} from "@/lib/catalog/merge-queries";
import type { CategoryDetails } from "@/lib/catalog/queries";

import { categoryMergeHref } from "./category-hrefs";

/** The category being merged away, as the page names it. */
export type CategoryMergeSource = Pick<CategoryDetails, "id" | "name" | "type"> & {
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

/** The choice of the category to merge into, sent in the address of the page. */
function TargetForm({
  source,
  targets,
  chosenId,
  refusal,
}: {
  source: CategoryMergeSource;
  targets: readonly CategoryOption[];
  chosenId: string | null;
  refusal: CategoryMergeRefused | null;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  const errorId = `${id}-error`;
  const chosen = targets.find((target) => target.id === chosenId);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="fbo-label font-heading text-base">
          Scal kategorię „{source.path}”
        </CardTitle>
        <CardDescription>
          Części transakcji tej kategorii przejdą do wybranej kategorii i przyjmą jej rodzaj, a
          kategoria „{source.name}” zniknie z drzewa.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {/* Keyed by the choice: a page kept hidden after navigation must not keep a stale one. */}
        <Form
          key={chosenId ?? ""}
          action={categoryMergeHref(source.id)}
          aria-label="Wybór kategorii docelowej"
          className="flex flex-col gap-4"
        >
          <div className="flex min-w-0 flex-col gap-2 md:max-w-md">
            <CategoryCombobox
              name="target"
              label="Kategoria docelowa"
              options={targets}
              defaultValue={chosen?.id}
              emptyLabel="Wybierz kategorię…"
              emptyChoosable={false}
              invalid={refusal !== null}
              describedBy={[refusal !== null ? errorId : null, noteId]
                .filter((part) => part !== null)
                .join(" ")}
            />
            <p id={noteId} className="text-sm text-muted-foreground">
              {source.type === "labeled"
                ? "Kategorie z etykietami: tylko w nich części zachowają etykiety."
                : "Podkategorie i kategorie główne bez podkategorii, bo tylko w nich mogą być części."}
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
            <AlertTitle id={errorId}>{categoryMergeMessage(
                refusal.reason,
                refusal.reason === "kind-mixes-splits" ? refusal.transactions : 0,
              )}</AlertTitle>
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}

/** One number of the preview, its name above it. */
function CountField({ name, value }: { name: string; value: number }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-sm text-muted-foreground">{name}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

/** What the merge does to the totals of the months: the kind the parts take. */
function kindText(preview: Extract<CategoryMergePreview, { ok: true }>): string {
  const { kindChange, counts, target } = preview;
  if (kindChange === null) {
    return `Obie kategorie mają rodzaj „${categoryKindNames[target.kind]}”, więc sumy miesięcy się nie zmienią.`;
  }
  const kinds = `Części przyjmą rodzaj „${categoryKindNames[kindChange.after]}” zamiast „${categoryKindNames[kindChange.before]}”`;
  if (counts.approvedTransactions === 0) {
    return `${kinds}, ale kategoria nie ma zatwierdzonych transakcji, więc sumy miesięcy się nie zmienią.`;
  }
  // "Dotyczy" takes the genitive.
  const transactions =
    counts.approvedTransactions === 1
      ? "1 zatwierdzonej transakcji"
      : `${counts.approvedTransactions} zatwierdzonych transakcji`;
  return `${kinds}: sumy wszystkich miesięcy z tymi częściami się zmienią, także minionych. Dotyczy to ${transactions}.`;
}

/** One label the parts get: from the name of the source, or the spelling of the target. */
function relabelText(relabel: CategoryMergeRelabel): string {
  return relabel.from === null
    ? `Części bez etykiety (${relabel.parts}) dostaną etykietę „${relabel.to}”, z nazwy scalanej kategorii.`
    : `„${relabel.from}” → „${relabel.to}” (${partCountName(relabel.parts)}): pisownia tej etykiety w kategorii docelowej.`;
}

/** Which labels the parts get, for a target with labels. */
function LabelsText({ preview }: { preview: Extract<CategoryMergePreview, { ok: true }> }) {
  if (preview.target.type !== "labeled") {
    return null;
  }
  if (preview.labels.length === 0) {
    return (
      <p className="text-sm">
        {preview.counts.parts === 0
          ? "Kategoria nie ma części, więc żadna etykieta się nie zmieni."
          : "Części zachowają swoje etykiety."}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm font-medium">Etykiety części:</p>
      <ul className="flex flex-col gap-1">
        {preview.labels.map((relabel) => (
          <li key={relabel.from ?? ""} className="fbo-label text-sm">
            {relabelText(relabel)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A refusal of the merge, above its button. */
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

/** The preview of the merge into the chosen category and the form that confirms it. */
function PreviewCard({
  preview,
  state,
  pending,
  submit,
}: {
  preview: Extract<CategoryMergePreview, { ok: true }>;
  state: CategoryPlaceActionState;
  pending: boolean;
  submit: Submit;
}) {
  const { source, target, counts } = preview;
  // A message from before a new submit would be stale while it runs.
  const shown = pending ? initialCategoryPlaceActionState : state;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="fbo-label font-heading text-base">
          Skutki scalenia z kategorią „{target.path}”
        </CardTitle>
        <CardDescription>Sprawdź, co się zmieni, i potwierdź scalenie.</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          action={submit.action}
          onSubmit={submit.onSubmit}
          aria-busy={pending}
          aria-label="Scalenie kategorii"
          className="flex flex-col gap-5"
        >
          <input type="hidden" name="targetId" value={target.id} />
          {(Object.keys(counts) as (keyof CategoryMergeCounts)[]).map((key) => (
            <input key={key} type="hidden" name={key} value={counts[key]} />
          ))}
          <div className="flex flex-col gap-4 rounded-lg bg-muted px-4 py-3">
            <dl className="grid grid-cols-2 gap-4 md:grid-cols-3">
              <CountField name="Części do przeniesienia" value={counts.parts} />
              <CountField name="Zatwierdzone transakcje" value={counts.approvedTransactions} />
              {counts.legacyResults > 0 && (
                <CountField name="Podpowiedzi ze starej wersji" value={counts.legacyResults} />
              )}
              {(
                [
                  "budgetItems",
                  "budgetItemsJoined",
                  "fixedPlanTerms",
                  "fixedPlanMatches",
                  "classificationRules",
                ] as const
              ).map((key) =>
                counts[key] > 0 ? (
                  <CountField key={key} name={categoryMergePlanNames[key]} value={counts[key]} />
                ) : null,
              )}
            </dl>
            <p className="text-sm font-medium">{kindText(preview)}</p>
            <LabelsText preview={preview} />
            {counts.budgetItemsJoined > 0 && (
              <p className="text-sm">{categoryMergeBudgetJoinText(counts.budgetItemsJoined)}</p>
            )}
          </div>
          <Alert>
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>Scalenia nie da się cofnąć</AlertTitle>
            <AlertDescription className="fbo-label">
              Kategoria „{source.path}” zniknie, a jej części zostaną w kategorii „{target.path}”.
              Historia zmian pokaże odtąd „{target.path}” także we wpisach o kategorii „
              {source.path}”.
            </AlertDescription>
          </Alert>
          <GeneralError state={shown} />
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button type="submit" variant="destructive" disabled={pending}>
              {pending ? (
                <Loader2
                  aria-hidden="true"
                  data-icon="inline-start"
                  className="animate-spin motion-reduce:animate-none"
                />
              ) : (
                <Merge aria-hidden="true" data-icon="inline-start" />
              )}
              {pending ? "Scalanie…" : "Scal kategorie"}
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

/** What the page shows: the choice, and the preview once a category is chosen. */
type MergeViewProps = {
  source: CategoryMergeSource;
  targets: readonly CategoryOption[];
  /** The category chosen in the address, null for none yet. */
  chosenId: string | null;
  /** The preview of the merge into the chosen category; null for none chosen. */
  preview: CategoryMergePreview | null;
};

function CategoryMergeView({
  source,
  targets,
  chosenId,
  preview,
  state,
  pending,
  submit,
}: MergeViewProps & {
  state: CategoryPlaceActionState;
  pending: boolean;
  submit: Submit;
}) {
  return (
    <div className="flex flex-col gap-6">
      <TargetForm
        source={source}
        targets={targets}
        chosenId={chosenId}
        refusal={preview !== null && !preview.ok ? preview : null}
      />
      {preview !== null && preview.ok && (
        <PreviewCard preview={preview} state={state} pending={pending} submit={submit} />
      )}
    </div>
  );
}

/** The merge page of a category: the choice, the preview and the confirmation. */
export function CategoryMergeForm(props: MergeViewProps) {
  const [state, action, pending] = useActionState(
    mergeCategoriesAction.bind(null, props.source.id),
    initialCategoryPlaceActionState,
  );
  return <CategoryMergeView {...props} state={state} pending={pending} submit={{ action }} />;
}

/** The merge page with a made-up state; it never submits. */
export function CategoryMergeFormPreview({
  state = initialCategoryPlaceActionState,
  ...props
}: MergeViewProps & { state?: CategoryPlaceActionState }) {
  return <CategoryMergeView {...props} state={state} pending={false} submit={preventSubmit} />;
}

/** Why a category cannot be merged, in place of the form. */
export type CategoryNotMergeableReason = "builtin" | "has-children" | "no-targets";

const notMergeableTexts: Record<
  CategoryNotMergeableReason,
  { title: string; description: string }
> = {
  builtin: {
    title: "Kategorii wbudowanej nie można scalić z inną",
    description:
      "Aplikacja rozpoznaje ją po tym, że jest. Może być za to kategorią docelową: scal z nią inną kategorię.",
  },
  "has-children": {
    title: "Kategoria ma podkategorie",
    description:
      "Scalić można tylko kategorię bez podkategorii. Scal albo przenieś najpierw jej podkategorie.",
  },
  "no-targets": {
    title: "Nie ma kategorii, z którą można ją scalić",
    description:
      "Kategorię z etykietami można scalić tylko z inną kategorią z etykietami. Dodaj taką kategorię albo wróć do listy kategorii.",
  },
};

/** A category that cannot be merged: why, and the way back to the tree. */
export function CategoryNotMergeable({ reason }: { reason: CategoryNotMergeableReason }) {
  const { title, description } = notMergeableTexts[reason];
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

/** The shape of the merge or move page of a category while it loads. */
export function CategoryPlaceSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label}>
      <Card>
        <CardHeader className="gap-2">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-3/4" />
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-2 md:max-w-md">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-11 md:h-10" />
            <Skeleton className="h-5 w-3/4" />
          </div>
          <Skeleton className="h-11 sm:w-36 md:h-10" />
        </CardContent>
      </Card>
    </div>
  );
}
