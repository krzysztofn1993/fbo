"use client";

// The confirmation of a move of transactions to another account: how many are
// chosen, the account to move them to (only accounts of their currency), and
// for the account chosen what the move changes: how many move, how many are on
// it already, how many take its reporting scope or person and how many keep
// their own, and whether the totals of approved months change. "Przenieś"
// sends the selection and the count shown back to the action, which refuses
// when the set changed in between. A selection in several currencies cannot be
// moved: the page says so and leads to the list narrowed to each currency.
//
// `MoveTransactionsForm` holds the action state, `MoveTransactionsFormPreview`
// shows made-up states in the kitchen sink and never submits, and both render
// the same view. The rest takes its data as props and reads nothing.

import { ArrowRightLeft, CircleAlert, Loader2, SearchX, TriangleAlert } from "lucide-react";
import Link from "next/link";
import {
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
  useActionState,
  useId,
  useState,
} from "react";

import { FieldError } from "@/components/transactions/split-editor";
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
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Term } from "@/components/ui/term";
import { moveImpactTexts, reportingScopeNames, transactionCountName } from "@/i18n/pl";
import type { AccountListItem } from "@/lib/catalog/queries";
import type { AccountId } from "@/lib/ids";
import { moveTransactionsAction } from "@/lib/transactions/actions";
import { type TransactionFilters, transactionsHref } from "@/lib/transactions/filters";
import {
  initialMoveActionState,
  type MoveActionState,
} from "@/lib/transactions/move-action-state";
import {
  groupCurrencies,
  groupTotal,
  type MoveGroup,
  type MoveImpact,
  moveImpact,
} from "@/lib/transactions/move-impact";

/** An account to move to, with what the move takes from it. */
export type MoveTargetOption = Pick<
  AccountListItem,
  "id" | "name" | "reportingScope" | "personId" | "personName"
>;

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

/**
 * React resets a form after its action to the defaults of its fields: the
 * default of the list follows the choice, so a refused move keeps the account
 * chosen and the impact shown for it.
 */
function useKeptChoice(initial: string) {
  const [value, setValue] = useState(initial);
  const keepChoice = (event: ChangeEvent<HTMLSelectElement>) => {
    for (const option of event.currentTarget.options) {
      option.defaultSelected = option.selected;
    }
    setValue(event.currentTarget.value);
  };
  return [value, keepChoice] as const;
}

/** One number of the impact, its name above it. */
function ImpactField({ name, value }: { name: ReactNode; value: number }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-sm text-muted-foreground">{name}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

/** What the move does to the totals of the month overview. */
function totalsText(impact: MoveImpact, target: MoveTargetOption): string {
  if (impact.moving === 0) {
    return "Wszystkie wybrane transakcje są już na tym koncie, więc nic się nie zmieni.";
  }
  if (impact.approvedScopeChanges === 0) {
    return "Sumy zatwierdzonych miesięcy się nie zmienią: żadna zatwierdzona transakcja nie zmieni zakresu.";
  }
  const changed = `Zatwierdzone transakcje, które przyjmą zakres konta (${impact.approvedScopeChanges})`;
  return `Sumy miesięcy się zmienią. ${changed}, będą liczone w widoku „${reportingScopeNames[target.reportingScope]}”.`;
}

/** What moving the selection to `target` changes. */
function Impact({ groups, target }: { groups: readonly MoveGroup[]; target: MoveTargetOption }) {
  const impact = moveImpact(groups, target);
  return (
    <div className="flex flex-col gap-4 rounded-lg bg-muted px-4 py-3">
      <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <ImpactField name="Do przeniesienia" value={impact.moving} />
        <ImpactField name="Już na tym koncie" value={impact.alreadyThere} />
        <ImpactField name="Zatwierdzone" value={impact.approved} />
        <ImpactField
          name={
            <>
              <Term term="scopeFollowsAccount">{moveImpactTexts.scopeFollows}</Term> „
              {reportingScopeNames[target.reportingScope]}”
            </>
          }
          value={impact.scopeChanges}
        />
        <ImpactField name={`Przyjmą osobę „${target.personName}”`} value={impact.personChanges} />
        <ImpactField
          name={<Term term="scopeKept">{moveImpactTexts.scopeKept}</Term>}
          value={impact.ownScope}
        />
        <ImpactField name="Zachowają własną osobę" value={impact.ownPerson} />
      </dl>
      <p className="text-sm font-medium">{totalsText(impact, target)}</p>
    </div>
  );
}

/** A refusal that names no field, above the form. */
function GeneralError({ state }: { state: MoveActionState }) {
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

function MoveFormView({
  query,
  groups,
  targets,
  backHref,
  state,
  pending,
  submit,
  initialTarget,
}: {
  query: string;
  groups: readonly MoveGroup[];
  targets: readonly MoveTargetOption[];
  backHref: string;
  state: MoveActionState;
  pending: boolean;
  submit: Submit;
  initialTarget?: AccountId;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  const noteId = `${id}-note`;
  const [targetId, keepChoice] = useKeptChoice(initialTarget ?? "");
  // A message from before a new submit would be stale while it runs.
  const shown = pending ? initialMoveActionState : state;
  const fieldError = shown.status === "error" && shown.field !== undefined ? shown.message : null;
  const target = targets.find((account) => account.id === targetId);
  const total = groupTotal(groups);
  const [currency] = groupCurrencies(groups);
  const approved = groups.reduce((sum, group) => sum + (group.approved ? group.count : 0), 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-heading text-base">
          Wybrano {transactionCountName(total)}
        </CardTitle>
        <CardDescription>
          Waluta: {currency}. Zatwierdzone: {approved}. Przenieść można tylko na konto w tej
          walucie; zakres i osoba ustawione ręcznie na transakcji zostają, pozostałe transakcje
          przyjmą zakres i osobę nowego konta.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          action={submit.action}
          onSubmit={submit.onSubmit}
          aria-busy={pending}
          aria-label="Przeniesienie na inne konto"
          className="flex flex-col gap-5"
        >
          <input type="hidden" name="query" value={query} />
          <input type="hidden" name="expectedCount" value={total} />
          <GeneralError state={shown} />
          <div className="flex flex-col gap-2 md:max-w-md">
            <Label htmlFor={id}>Konto docelowe</Label>
            <NativeSelect
              id={id}
              name="targetAccountId"
              defaultValue={initialTarget ?? ""}
              onChange={keepChoice}
              aria-invalid={fieldError !== null || undefined}
              aria-describedby={[fieldError !== null ? errorId : null, noteId]
                .filter((part) => part !== null)
                .join(" ")}
              className="w-full"
            >
              <NativeSelectOption value="" disabled>
                Wybierz konto…
              </NativeSelectOption>
              {targets.map((account) => (
                <NativeSelectOption key={account.id} value={account.id}>
                  {account.name} — {reportingScopeNames[account.reportingScope]},{" "}
                  {account.personName}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {fieldError !== null && <FieldError id={errorId}>{fieldError}</FieldError>}
            <p id={noteId} className="text-sm text-muted-foreground">
              Konta w walucie {currency}, z zakresem i osobą, które przyjmą przenoszone transakcje.
            </p>
          </div>
          {target !== undefined && <Impact groups={groups} target={target} />}
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button
              type="submit"
              disabled={
                pending || target === undefined || moveImpact(groups, target).moving === 0
              }
            >
              {pending ? (
                <Loader2
                  aria-hidden="true"
                  data-icon="inline-start"
                  className="animate-spin motion-reduce:animate-none"
                />
              ) : (
                <ArrowRightLeft aria-hidden="true" data-icon="inline-start" />
              )}
              {pending ? "Przenoszenie…" : "Przenieś"}
            </Button>
            <Button variant="outline" asChild>
              <Link href={backHref}>Anuluj</Link>
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/** The confirmation form of the move page. */
export function MoveTransactionsForm({
  query,
  groups,
  targets,
  backHref,
}: {
  query: string;
  groups: readonly MoveGroup[];
  targets: readonly MoveTargetOption[];
  backHref: string;
}) {
  const [state, action, pending] = useActionState(moveTransactionsAction, initialMoveActionState);
  return (
    <MoveFormView
      query={query}
      groups={groups}
      targets={targets}
      backHref={backHref}
      state={state}
      pending={pending}
      submit={{ action }}
    />
  );
}

/** The confirmation form with a made-up state and account chosen; it never submits. */
export function MoveTransactionsFormPreview({
  groups,
  targets,
  initialTarget,
  state = initialMoveActionState,
}: {
  groups: readonly MoveGroup[];
  targets: readonly MoveTargetOption[];
  initialTarget?: AccountId;
  state?: MoveActionState;
}) {
  return (
    <MoveFormView
      query=""
      groups={groups}
      targets={targets}
      backHref="/transactions"
      state={state}
      pending={false}
      submit={preventSubmit}
      initialTarget={initialTarget}
    />
  );
}

/**
 * A selection in several currencies: why it cannot be moved, and the list
 * narrowed to each currency, with the number of chosen transactions in it.
 */
export function MixedCurrencies({
  groups,
  filters,
}: {
  groups: readonly MoveGroup[];
  filters: TransactionFilters;
}) {
  const currencies = groupCurrencies(groups);
  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <Alert>
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>Wybrane transakcje mają różne waluty: {currencies.join(", ")}</AlertTitle>
          <AlertDescription>
            Przenieść można tylko transakcje jednej waluty, na konto w tej walucie. Zawęź listę
            filtrem waluty i wybierz transakcje jeszcze raz.
          </AlertDescription>
        </Alert>
        <ul className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          {currencies.map((currency) => (
            <li key={currency}>
              <Button variant="outline" asChild className="w-full sm:w-auto">
                <Link href={transactionsHref({ ...filters, currency })}>
                  Pokaż tylko {currency} (
                  {groupTotal(groups.filter((group) => group.currency === currency))})
                </Link>
              </Button>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** No transaction to move: none chosen, or none of them there any more. */
export function NothingToMove({ backHref }: { backHref: string }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchX aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>Nie ma transakcji do przeniesienia</EmptyTitle>
        <EmptyDescription>
          Zaznacz transakcje na liście albo wybierz wszystkie z filtra i wróć tu przyciskiem
          „Przenieś na konto…”.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" asChild>
          <Link href={backHref}>Wróć do listy</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/** The shape of the confirmation while it loads. */
export function MoveConfirmationSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Ładowanie przeniesienia">
      <Card>
        <CardHeader className="gap-2">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-5 w-full" />
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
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
