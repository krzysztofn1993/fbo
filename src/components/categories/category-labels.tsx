"use client";

// The labels of a labeled category, on their own page: each label with the
// number of its parts in every state and of its rows in the plan (items of
// budgets, fixed items; a label only the plan uses has no parts), and
// "Zmień nazwę", which opens the
// rename of that label below the list. The new name goes in the address
// (`?label=<key>&to=<name>`), so the server counts what the rename changes:
// the parts and rows of the plan of the label, and, when the new name is the
// name of another label of the category, those of the label it joins.
// "Zapisz" sends the numbers shown, and the action refuses when they changed
// in between.
//
// `CategoryLabels` holds the action state, `CategoryLabelsPreview` shows
// made-up states in the kitchen sink and never submits, and both render the
// same view. The rest takes its data as props and reads nothing.

import { CircleAlert, Eye, Loader2, Pencil, Save, Tags } from "lucide-react";
import Form from "next/form";
import Link from "next/link";
import { type FormEvent, useActionState, useId } from "react";

import { FieldError } from "@/components/transactions/split-editor";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { labelJoinText, labelUsageText } from "@/i18n/pl";
import {
  initialRenameLabelActionState,
  LABEL_NOT_FOUND_MESSAGE,
  LABEL_REQUIRED_MESSAGE,
  LABEL_UNCHANGED_MESSAGE,
  type RenameLabelActionState,
} from "@/lib/catalog/category-action-state";
import { renameLabelAction } from "@/lib/catalog/category-actions";
import type { CategoryLabelGroup, LabelRenamePreview } from "@/lib/catalog/queries";
import type { CategoryId } from "@/lib/ids";
import { LABEL_TOO_LONG_MESSAGE } from "@/lib/transactions/approval-action-state";
import { LABEL_MAX_LENGTH } from "@/lib/transactions/classification-approval";
import { cn } from "@/lib/utils";

import { categoryEditHref, categoryLabelsHref } from "./category-hrefs";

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

/** Why the preview of a new name cannot be shown. */
const previewProblems: Record<Extract<LabelRenamePreview, { ok: false }>["reason"], string> = {
  "label-not-found": LABEL_NOT_FOUND_MESSAGE,
  "label-required": LABEL_REQUIRED_MESSAGE,
  "label-too-long": LABEL_TOO_LONG_MESSAGE,
  unchanged: LABEL_UNCHANGED_MESSAGE,
};

type LabelsViewProps = {
  category: { id: CategoryId; name: string };
  labels: readonly CategoryLabelGroup[];
  /** The key of the label being renamed, from the address; null for none. */
  selectedKey: string | null;
  /** The new name typed, from the address; null before "Pokaż skutki". */
  to: string | null;
  /** What the new name would change; null before "Pokaż skutki". */
  preview: LabelRenamePreview | null;
};

/** The list of the labels and the rename of the chosen one. */
export function CategoryLabels(props: LabelsViewProps) {
  const [state, action, pending] = useActionState(
    renameLabelAction.bind(null, props.category.id, props.selectedKey ?? ""),
    initialRenameLabelActionState,
  );
  return <CategoryLabelsView {...props} state={state} pending={pending} submit={{ action }} />;
}

/** The labels page with a made-up state; it never submits. */
export function CategoryLabelsPreview({
  state = initialRenameLabelActionState,
  ...props
}: LabelsViewProps & { state?: RenameLabelActionState }) {
  return <CategoryLabelsView {...props} state={state} pending={false} submit={preventSubmit} />;
}

function CategoryLabelsView({
  category,
  labels,
  selectedKey,
  to,
  preview,
  state,
  pending,
  submit,
}: LabelsViewProps & { state: RenameLabelActionState; pending: boolean; submit: Submit }) {
  const selected = labels.find((group) => group.key === selectedKey) ?? null;
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="fbo-label font-heading text-base">
            Etykiety kategorii „{category.name}”
          </CardTitle>
          <CardDescription>
            Liczba części z każdą etykietą, we wszystkich stanach, i pozycji planu (budżetu i
            stałych pozycji). Wielkość liter nie odróżnia etykiet.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {labels.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Kategoria nie ma jeszcze etykiet. Nadasz je, klasyfikując transakcje.
            </p>
          ) : (
            <ul aria-label={`Etykiety: ${category.name}`} className="flex flex-col">
              {labels.map((group) => (
                <li
                  key={group.key}
                  aria-current={group.key === selectedKey || undefined}
                  className={cn(
                    "flex items-center justify-between gap-4 border-b py-2 last:border-b-0",
                    group.key === selectedKey && "bg-muted",
                  )}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5 px-2">
                    <span className="fbo-label text-sm font-medium">{group.label}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {labelUsageText(group)}
                    </span>
                  </div>
                  <Button asChild variant="outline" className="shrink-0">
                    <Link
                      href={categoryLabelsHref(category.id, { label: group.key })}
                      aria-label={`Zmień nazwę: ${group.label}`}
                    >
                      <Pencil aria-hidden="true" data-icon="inline-start" />
                      Zmień nazwę
                    </Link>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {selectedKey !== null && selected === null && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>{LABEL_NOT_FOUND_MESSAGE}</AlertTitle>
        </Alert>
      )}
      {selected !== null && (
        <RenameCard
          categoryId={category.id}
          group={selected}
          to={to}
          preview={preview}
          state={state}
          pending={pending}
          submit={submit}
        />
      )}
    </div>
  );
}

/** The rows of other areas with either label, which the rename changes too. */
function referenceRows(preview: Extract<LabelRenamePreview, { ok: true }>): number {
  return preview.references.reduce((sum, reference) => sum + reference.rows, 0);
}

/** The new name of the chosen label, what it changes, and "Zapisz". */
function RenameCard({
  categoryId,
  group,
  to,
  preview,
  state,
  pending,
  submit,
}: {
  categoryId: CategoryId;
  group: CategoryLabelGroup;
  to: string | null;
  preview: LabelRenamePreview | null;
  state: RenameLabelActionState;
  pending: boolean;
  submit: Submit;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  const errorId = `${id}-error`;
  const problem = preview !== null && !preview.ok ? previewProblems[preview.reason] : null;
  // A message from before a new submit would be stale while it runs.
  const shown = pending ? initialRenameLabelActionState : state;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="fbo-label font-heading text-base">
          Zmień nazwę etykiety „{group.label}”
        </CardTitle>
        <CardDescription>
          Nowa nazwa trafi do wszystkich części i pozycji planu tej kategorii z tą etykietą. Nazwa
          innej etykiety tej kategorii połączy obie etykiety w jedną.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {/* Keyed by the address: a page kept hidden after navigation must not keep a stale name. */}
        <Form
          key={`${group.key}\n${to ?? ""}`}
          action={categoryLabelsHref(categoryId)}
          aria-label="Nowa nazwa etykiety"
          className="flex flex-col gap-4"
        >
          <input type="hidden" name="label" value={group.key} />
          <div className="flex min-w-0 flex-col gap-2 md:max-w-md">
            <Label htmlFor={id}>Nowa nazwa</Label>
            <Input
              id={id}
              name="to"
              type="text"
              autoComplete="off"
              maxLength={LABEL_MAX_LENGTH + 1}
              required
              defaultValue={to ?? group.label}
              aria-invalid={problem !== null || undefined}
              aria-describedby={[problem !== null ? errorId : null, noteId]
                .filter((part) => part !== null)
                .join(" ")}
            />
            {problem !== null && <FieldError id={errorId}>{problem}</FieldError>}
            <p id={noteId} className="text-sm text-muted-foreground">
              Wielką pierwszą literę etykieta dostanie sama. Wpisz tę samą nazwę inaczej, żeby
              zmienić tylko wielkość liter.
            </p>
          </div>
          <Button type="submit" variant="outline" className="w-full sm:w-fit">
            <Eye aria-hidden="true" data-icon="inline-start" />
            Pokaż skutki
          </Button>
        </Form>
        {preview !== null && preview.ok && (
          <form
            action={submit.action}
            onSubmit={submit.onSubmit}
            aria-busy={pending}
            aria-label="Zmiana nazwy etykiety"
            className="flex flex-col gap-4"
          >
            <input type="hidden" name="to" value={preview.to} />
            <input type="hidden" name="expectedParts" value={preview.from.parts} />
            <input type="hidden" name="expectedJoinedParts" value={preview.joined?.parts ?? 0} />
            <input type="hidden" name="expectedPlanRows" value={preview.from.planRows} />
            <input
              type="hidden"
              name="expectedJoinedPlanRows"
              value={preview.joined?.planRows ?? 0}
            />
            <div className="flex flex-col gap-1 rounded-lg bg-muted px-4 py-3 text-sm">
              <p className="fbo-label font-medium">
                „{preview.from.label}” → „{preview.to}”: {labelUsageText(preview.from)}
              </p>
              {preview.joined !== null && (
                <p className="fbo-label">{labelJoinText(preview.joined, preview.from.parts)}</p>
              )}
              {referenceRows(preview) > 0 && (
                <p>Zmienią się też inne zapisy z tą etykietą: {referenceRows(preview)}.</p>
              )}
            </div>
            {shown.status === "error" && (
              <Alert variant="destructive">
                <CircleAlert aria-hidden="true" />
                <AlertTitle>{shown.message}</AlertTitle>
              </Alert>
            )}
            <div className="flex flex-col gap-3 sm:flex-row">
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
                {pending ? "Zapisywanie…" : "Zapisz"}
              </Button>
              <Button variant="outline" asChild className="w-full sm:w-auto">
                <Link href={categoryLabelsHref(categoryId)}>Anuluj</Link>
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

/** A category without labels, whose labels page has nothing to list. */
export function CategoryWithoutLabels({ category }: { category: { id: CategoryId; name: string } }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Tags aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle className="fbo-label">Kategoria „{category.name}” nie ma etykiet</EmptyTitle>
        <EmptyDescription>Etykiety włączysz na stronie edycji kategorii głównej.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" asChild>
          <Link href={categoryEditHref(category.id)}>Edytuj kategorię</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/** The shape of the labels page while it loads. */
export function CategoryLabelsSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Ładowanie etykiet">
      <Card>
        <CardHeader className="gap-2">
          <Skeleton className="h-6 w-56" />
          <Skeleton className="h-5 w-full" />
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-center justify-between gap-4 py-2">
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-3 w-16" />
              </div>
              <Skeleton className="h-11 w-36 md:h-10" />
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
