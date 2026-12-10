"use client";

// The merge of one account into another of the same currency, on its own page:
// the choice of the account it goes into (only accounts of its currency, sent
// in the address, so the server counts the preview), the preview of what the
// merge does (how many transactions move, how many of them are approved, how
// many take the reporting scope or person of the other account, whether the
// totals of approved months change, and, when there are any, how many stored
// opening balances are summed or deleted, without amounts), and "Scal konta"
// after the warning that a merge cannot be undone. The confirmation sends the
// numbers it showed, and the action refuses when they changed in between. An
// account without another account of its currency gets an explanation
// instead of the form.
//
// `AccountMergeForm` holds the action state, `AccountMergeFormPreview` shows
// made-up states in the kitchen sink and never submits, and both render the
// same view. The rest takes its data as props and reads nothing.

import { CircleAlert, Eye, Loader2, Merge, TriangleAlert, WalletCards } from "lucide-react";
import Form from "next/form";
import Link from "next/link";
import { type FormEvent, useActionState, useId } from "react";

import { keepChoice } from "@/components/form-field";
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
import {
  accountMergeBalanceNames,
  accountMergeClassificationRulesName,
  accountMergeFixedPlanTermsName,
  accountMergeBalancesText,
  reportingScopeNames,
} from "@/i18n/pl";
import { mergeAccountsAction } from "@/lib/catalog/account-actions";
import {
  initialMergeActionState,
  MERGE_BANK_ENTRY_CONFLICT_MESSAGE,
  MERGE_BANK_MAPPED_BOTH_MESSAGE,
  MERGE_CURRENCY_MESSAGE,
  MERGE_SAME_ACCOUNT_MESSAGE,
  type MergeActionState,
} from "@/lib/catalog/merge-action-state";
import type {
  AccountMergeCounts,
  AccountMergePreview,
  AccountMergeRefusal,
  AccountMergeSide,
} from "@/lib/catalog/merge-queries";
import type { AccountListItem } from "@/lib/catalog/queries";

/** An account to merge into, with what its transactions would take from it. */
export type MergeTargetOption = Pick<
  AccountListItem,
  "id" | "name" | "reportingScope" | "personName"
>;

/** The account being merged away, as the page names it. */
export type MergeSource = Pick<AccountListItem, "id" | "name" | "currency">;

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

/** The address of the merge page of an account, with the account to merge into when chosen. */
export function accountMergeHref(id: AccountListItem["id"], targetId?: string): string {
  const base = `/accounts/${id}/merge`;
  return targetId === undefined ? base : `${base}?${new URLSearchParams({ target: targetId })}`;
}

/** Why the preview of the chosen account cannot be shown. */
const refusalMessages: Record<AccountMergeRefusal, string> = {
  "same-account": MERGE_SAME_ACCOUNT_MESSAGE,
  "currency-mismatch": MERGE_CURRENCY_MESSAGE,
  "not-found": "Nie ma takiego konta. Wybierz konto z listy.",
  "bank-mapped-both": MERGE_BANK_MAPPED_BOTH_MESSAGE,
  "bank-entry-conflict": MERGE_BANK_ENTRY_CONFLICT_MESSAGE,
};

/** The choice of the account to merge into, sent in the address of the page. */
function TargetForm({
  source,
  targets,
  chosenId,
  refusal,
}: {
  source: MergeSource;
  targets: readonly MergeTargetOption[];
  chosenId: string | null;
  refusal: AccountMergeRefusal | null;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  const errorId = `${id}-error`;
  const chosen = targets.some((target) => target.id === chosenId) ? chosenId : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="fbo-label font-heading text-base">
          Scal konto „{source.name}”
        </CardTitle>
        <CardDescription>
          Transakcje tego konta przejdą na wybrane konto w walucie {source.currency}, a konto „
          {source.name}” zniknie z listy. Zakres i osoba ustawione ręcznie na transakcji zostają,
          pozostałe transakcje przyjmą zakres i osobę wybranego konta.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {/* Keyed by the choice: a page kept hidden after navigation must not keep a stale one. */}
        <Form
          key={chosenId ?? ""}
          action={accountMergeHref(source.id)}
          aria-label="Wybór konta docelowego"
          className="flex flex-col gap-4"
        >
          <div className="flex min-w-0 flex-col gap-2 md:max-w-md">
            <Label htmlFor={id}>Konto docelowe</Label>
            <NativeSelect
              id={id}
              name="target"
              defaultValue={chosen ?? ""}
              onChange={keepChoice}
              required
              aria-invalid={refusal !== null || undefined}
              aria-describedby={[refusal !== null ? errorId : null, noteId]
                .filter((part) => part !== null)
                .join(" ")}
              className="w-full"
            >
              <NativeSelectOption value="" disabled>
                Wybierz konto…
              </NativeSelectOption>
              {targets.map((target) => (
                <NativeSelectOption key={target.id} value={target.id}>
                  {target.name} — {reportingScopeNames[target.reportingScope]},{" "}
                  {target.personName}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <p id={noteId} className="text-sm text-muted-foreground">
              Konta w walucie {source.currency}, z zakresem i osobą, które przyjmą transakcje.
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
            <AlertTitle id={errorId}>{refusalMessages[refusal]}</AlertTitle>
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

/** What the merge does to the totals of the month overview. */
function totalsText(counts: AccountMergeCounts, target: AccountMergeSide): string {
  if (counts.transactions === 0) {
    return "Konto nie ma transakcji, więc sumy miesięcy się nie zmienią.";
  }
  if (counts.approvedScopeChanges === 0) {
    return "Sumy zatwierdzonych miesięcy się nie zmienią: żadna zatwierdzona transakcja nie zmieni zakresu.";
  }
  const changed = `Zatwierdzone transakcje, które przyjmą zakres konta „${target.name}” (${counts.approvedScopeChanges})`;
  return target.reportingScope === "excluded"
    ? `Sumy miesięcy się zmienią. ${changed}, przestaną być liczone w przeglądzie miesiąca.`
    : `Sumy miesięcy się zmienią. ${changed}, będą liczone w widoku „${reportingScopeNames[target.reportingScope]}”.`;
}

/** A refusal of the merge, above its button. */
function GeneralError({ state }: { state: MergeActionState }) {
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

/** The preview of the merge into the chosen account and the form that confirms it. */
function PreviewCard({
  preview,
  state,
  pending,
  submit,
}: {
  preview: Extract<AccountMergePreview, { ok: true }>;
  state: MergeActionState;
  pending: boolean;
  submit: Submit;
}) {
  const { source, target, counts } = preview;
  // A message from before a new submit would be stale while it runs.
  const shown = pending ? initialMergeActionState : state;
  const balancesText = accountMergeBalancesText(
    { summed: counts.openingBalancesSummed, dropped: counts.openingBalancesDropped },
    target.name,
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="fbo-label font-heading text-base">
          Skutki scalenia z kontem „{target.name}”
        </CardTitle>
        <CardDescription>Sprawdź, co się zmieni, i potwierdź scalenie.</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          action={submit.action}
          onSubmit={submit.onSubmit}
          aria-busy={pending}
          aria-label="Scalenie kont"
          className="flex flex-col gap-5"
        >
          <input type="hidden" name="targetId" value={target.id} />
          {(Object.keys(counts) as (keyof AccountMergeCounts)[]).map((key) => (
            <input key={key} type="hidden" name={key} value={counts[key]} />
          ))}
          <div className="flex flex-col gap-4 rounded-lg bg-muted px-4 py-3">
            <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <CountField name="Do przeniesienia" value={counts.transactions} />
              <CountField name="Zatwierdzone" value={counts.approved} />
              <CountField
                name={`Przyjmą zakres „${reportingScopeNames[target.reportingScope]}”`}
                value={counts.scopeChanges}
              />
              <CountField name={`Przyjmą osobę „${target.personName}”`} value={counts.personChanges} />
              {counts.openingBalancesSummed > 0 && (
                <CountField
                  name={accountMergeBalanceNames.summed}
                  value={counts.openingBalancesSummed}
                />
              )}
              {counts.openingBalancesDropped > 0 && (
                <CountField
                  name={accountMergeBalanceNames.dropped}
                  value={counts.openingBalancesDropped}
                />
              )}
              {counts.fixedPlanTerms > 0 && (
                <CountField name={accountMergeFixedPlanTermsName} value={counts.fixedPlanTerms} />
              )}
              {counts.classificationRules > 0 && (
                <CountField
                  name={accountMergeClassificationRulesName}
                  value={counts.classificationRules}
                />
              )}
            </dl>
            <p className="text-sm font-medium">{totalsText(counts, target)}</p>
            {balancesText !== "" && <p className="fbo-label text-sm">{balancesText}</p>}
          </div>
          <Alert>
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>Scalenia nie da się cofnąć</AlertTitle>
            <AlertDescription className="fbo-label">
              Konto „{source.name}” zniknie, a jego transakcje zostaną na koncie „{target.name}”.
              Historia zmian pokaże odtąd „{target.name}” także we wpisach o koncie „{source.name}”.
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
              {pending ? "Scalanie…" : "Scal konta"}
            </Button>
            <Button variant="outline" asChild>
              <Link href="/accounts">Anuluj</Link>
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/** What the page shows below the choice of the account, besides the choice. */
type MergeViewProps = {
  source: MergeSource;
  targets: readonly MergeTargetOption[];
  /** The account chosen in the address, null for none yet. */
  chosenId: string | null;
  /** The preview of the merge into the chosen account; null for none chosen. */
  preview: AccountMergePreview | null;
};

function AccountMergeView({
  source,
  targets,
  chosenId,
  preview,
  state,
  pending,
  submit,
}: MergeViewProps & { state: MergeActionState; pending: boolean; submit: Submit }) {
  return (
    <div className="flex flex-col gap-6">
      <TargetForm
        source={source}
        targets={targets}
        chosenId={chosenId}
        refusal={preview !== null && !preview.ok ? preview.reason : null}
      />
      {preview !== null && preview.ok && (
        <PreviewCard preview={preview} state={state} pending={pending} submit={submit} />
      )}
    </div>
  );
}

/** The merge page of an account: the choice, the preview and the confirmation. */
export function AccountMergeForm(props: MergeViewProps) {
  const [state, action, pending] = useActionState(
    mergeAccountsAction.bind(null, props.source.id),
    initialMergeActionState,
  );
  return <AccountMergeView {...props} state={state} pending={pending} submit={{ action }} />;
}

/** The merge page with a made-up state; it never submits. */
export function AccountMergeFormPreview({
  state = initialMergeActionState,
  ...props
}: MergeViewProps & { state?: MergeActionState }) {
  return <AccountMergeView {...props} state={state} pending={false} submit={preventSubmit} />;
}

/** An account without another account of its currency to merge into. */
export function NoMergeTargets({ source }: { source: MergeSource }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <WalletCards aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>Nie ma innego konta w walucie {source.currency}</EmptyTitle>
        <EmptyDescription>
          Scalić można tylko konta tej samej waluty. Dodaj konto w walucie {source.currency} albo
          wróć do listy kont.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" asChild>
          <Link href="/accounts">Wróć do listy kont</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/** The shape of the merge page while it loads. */
export function AccountMergeSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Ładowanie scalania">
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
