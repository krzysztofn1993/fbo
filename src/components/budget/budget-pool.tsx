// The card "Pula" of the budget page, above the plan: the balance of each
// account of the currency on the first day of the month (both views
// together) with where it comes from, the computed balance next to a stored
// one and possible duplicates in its period, their sum, the planned income and
// expense, and what is left to share out ("Do rozdzielenia"), highlighted
// below zero. Without the balance of an account the sum and what is left show
// "—" with the accounts that lack one; a stored balance with a difference that
// waits for a decision counts as stored, with a warning.
//
// Each account's row holds its forms in place: an account without a balance
// has its field open at once, a stored or computed balance is corrected behind
// "Popraw" or "Wpisz saldo", and a difference that waits is decided with
// "Przyjmij wyliczone" or "Zostaw wpisane". A save re-renders the page with
// the new pool. The card has the anchor `pula`, which the month overview
// links to.
//
// Takes the pool worked out (`budgetPool`) and the rows of the opening
// balances, and reads nothing: the page passes the pool of the plan saved, the
// editor of the plan the pool of its draft, which follows the typing, with
// the same forms (it sits before the form of the editor, never inside it).
// Only one of the two is on the page at a time. With made-up states of the forms (`previews`, the kitchen sink) every form
// is a preview that never submits, and the card has no anchor. Renders on the
// server and in the editor alike.
//
// The card folds (the key `pool`, one for the pool of the plan saved and of
// the draft): folded, its header keeps the title, the toggle and what is left
// to share out, and the account rows with their forms, the sums and the
// warnings are hidden, out of the tab order. It never reads the fold itself,
// as it renders on the server: `FoldToggle` and `FoldRegion`
// (`budget-folds.tsx`) do, and outside their provider it is always open. The
// anchor and the region stay on the card in both states.

import { Info, TriangleAlert } from "lucide-react";
import { useId } from "react";

import { Amount } from "@/components/amount";
import { FoldRegion, FoldToggle } from "@/components/budget/budget-folds";
import {
  BalanceDecision,
  BalanceDecisionPreview,
  BalanceRowStatus,
  OpeningBalanceEditor,
  type OpeningBalanceEditorProps,
  OpeningBalanceEditorPreview,
  type OpeningBalancePreviews,
} from "@/components/budget/opening-balance-form";
import { BalanceRowSummary } from "@/components/month-overview/balance-row";
import { BUDGET_POOL_ID } from "@/components/month-overview/month-plan";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Term, TermBadge } from "@/components/ui/term";
import {
  budgetPoolTexts,
  type TermKey,
  computedFromMonthText,
  missingPoolBalanceText,
  unresolvedBalanceDifferenceNote,
  unresolvedBalanceDifferenceText,
} from "@/i18n/pl";
import { isUnresolved } from "@/lib/balances/opening-balance-rules";
import type { OpeningBalanceRow } from "@/lib/balances/opening-balances";
import type { BudgetPool as Pool } from "@/lib/budget/pool";
import { formatSignedAmountInput } from "@/lib/money/parse";
import type { Month } from "@/lib/reporting/month";
import { cn } from "@/lib/utils";

/** A warning of the pool, with what to do about it in the rows above. */
function BalancesWarning({ text, note }: { text: string; note: string }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-start gap-2 text-sm text-warning-foreground">
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span className="fbo-label">{text}</span>
      </p>
      <p className="text-sm text-muted-foreground">{note}</p>
    </div>
  );
}

/** What the editor of the balance of a row starts from. */
function balanceEditorProps(
  row: OpeningBalanceRow,
  month: Month,
  currency: string,
): OpeningBalanceEditorProps {
  const stored = row.status === "migrated" || row.status === "manual";
  return {
    accountId: row.accountId,
    accountName: row.accountName,
    month,
    currency,
    storedAmount:
      stored && row.amountMinor !== null ? formatSignedAmountInput(row.amountMinor, currency) : null,
    deletable: row.status === "manual",
    computedFrom: row.computed === null ? null : computedFromMonthText(row.computed.fromMonth),
    alwaysOpen: row.status === "missing",
  };
}

/**
 * The forms of one row by the state of its balance: the field open at once
 * without a balance, the editor behind its button with one, and the decision
 * about a difference that waits.
 */
function BalanceRowForms({
  row,
  month,
  currency,
  previews,
}: {
  row: OpeningBalanceRow;
  month: Month;
  currency: string;
  previews: OpeningBalancePreviews | undefined;
}) {
  const editor = balanceEditorProps(row, month, currency);
  const decision =
    isUnresolved(row) && row.computed !== null
      ? {
          accountId: row.accountId,
          accountName: row.accountName,
          month,
          expectedComputedMinor: row.computed.amountMinor.toString(),
        }
      : null;
  if (previews !== undefined) {
    return (
      <>
        <OpeningBalanceEditorPreview {...editor} preview={previews.editors?.[row.accountId]} />
        {decision !== null && (
          <BalanceDecisionPreview {...decision} state={previews.decisions?.[row.accountId]} />
        )}
      </>
    );
  }
  return (
    <>
      <OpeningBalanceEditor {...editor} />
      {decision !== null && <BalanceDecision {...decision} />}
    </>
  );
}

/** One line of the sum: its name (a term when `term` is given) and its amount, or "—" when unknown. */
function SumLine({
  name,
  term,
  amount,
  currency,
  className,
}: {
  name: string;
  term?: TermKey;
  amount: bigint | null;
  currency: string;
  className?: string;
}) {
  return (
    <>
      <dt className="pr-4 text-muted-foreground">
        {term === undefined ? name : <Term term={term}>{name}</Term>}
      </dt>
      <dd className="text-right">
        {amount === null ? (
          <span className="text-muted-foreground">{budgetPoolTexts.unknown}</span>
        ) : (
          <Amount amountMinor={amount} currency={currency} className={className} />
        )}
      </dd>
    </>
  );
}

/** What is left to share out, "—" when unknown, below zero in red with a warning. */
function ToAllocateValue({
  toAllocate,
  currency,
  className,
}: {
  toAllocate: bigint | null;
  currency: string;
  className: string;
}) {
  if (toAllocate === null) {
    return (
      <span className={cn(className, "text-muted-foreground")}>{budgetPoolTexts.unknown}</span>
    );
  }
  const negative = toAllocate < 0n;
  return (
    <>
      <Amount
        amountMinor={toAllocate}
        currency={currency}
        className={cn(className, negative ? "text-expense" : "text-foreground")}
      />
      {negative && (
        <TermBadge term="budgetOverPool" variant="warning">
          <TriangleAlert aria-hidden="true" />
          {budgetPoolTexts.negative}
        </TermBadge>
      )}
    </>
  );
}

export function BudgetPool({
  pool,
  rows,
  month,
  currency,
  draft = null,
  headingLevel = 2,
  previews,
}: {
  pool: Pool;
  /** The opening balances of the accounts (`OpeningBalancesSummary.accounts`), in its order. */
  rows: readonly OpeningBalanceRow[];
  month: Month;
  currency: string;
  /** The level of its title: 2 on the page, 3 inside the editor, under its own title. */
  headingLevel?: 2 | 3;
  /** In the editor: the pool follows the draft; `unread` when an amount of it cannot be read. */
  draft?: { unread: boolean } | null;
  /**
   * Made-up states of the forms by account, for the kitchen sink: with them
   * (even none) every form is a preview that never submits, and the card has
   * no anchor.
   */
  previews?: OpeningBalancePreviews;
}) {
  const id = useId();
  const titleId = `${id}-title`;
  const bodyId = `${id}-body`;
  const { toAllocate } = pool;
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <Card
      id={previews === undefined ? BUDGET_POOL_ID : undefined}
      role="region"
      aria-labelledby={titleId}
      className="scroll-mt-4"
    >
      <CardHeader>
        <CardTitle>
          <Heading id={titleId}>
            <Term term="budgetPool">{budgetPoolTexts.title}</Term>
          </Heading>
        </CardTitle>
        <FoldRegion foldKey="pool">
          <CardDescription>
            {budgetPoolTexts.description}
            {draft !== null && <> {budgetPoolTexts.draftNote}</>}
          </CardDescription>
        </FoldRegion>
        <FoldRegion foldKey="pool" show="folded">
          <dl className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <dt className="text-muted-foreground">
              <Term term="budgetToAllocate">{budgetPoolTexts.toAllocate}</Term>
            </dt>
            {/* Announced while the draft's pool is folded, as the copy in its body when open. */}
            <dd
              className="flex flex-wrap items-center gap-2"
              role={draft !== null ? "status" : undefined}
            >
              <ToAllocateValue
                toAllocate={toAllocate}
                currency={currency}
                className="font-semibold"
              />
            </dd>
          </dl>
        </FoldRegion>
        <CardAction>
          <FoldToggle foldKey="pool" name={budgetPoolTexts.title} controls={bodyId} />
        </CardAction>
      </CardHeader>
      {/* Hidden while folded: the card's gap skips it. */}
      <FoldRegion foldKey="pool" id={bodyId}>
        <CardContent className="flex flex-col gap-4">
          <div className="grid items-start gap-4 lg:grid-cols-2">
            {rows.length === 0 ? (
              <p className="flex items-start gap-2 text-sm text-muted-foreground">
                <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span>{budgetPoolTexts.noAccounts}</span>
              </p>
            ) : (
              <ul aria-label={budgetPoolTexts.accounts} className="flex flex-col divide-y">
                {rows.map((row) => (
                  <li
                    // A new month starts with the forms closed.
                    key={`${month}-${row.accountId}`}
                    className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <BalanceRowStatus>
                      <BalanceRowSummary row={row} month={month} currency={currency} />
                      <BalanceRowForms
                        row={row}
                        month={month}
                        currency={currency}
                        previews={previews}
                      />
                    </BalanceRowStatus>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-col gap-3 rounded-md border p-3">
              <dl className="grid grid-cols-[1fr_auto] items-baseline gap-y-2">
                <SumLine
                  name={budgetPoolTexts.openingTotal}
                  term="openingTotal"
                  amount={pool.openingTotal}
                  currency={currency}
                  className="text-foreground"
                />
                <SumLine
                  name={budgetPoolTexts.plannedIncome}
                  amount={pool.plannedIncome}
                  currency={currency}
                />
                <SumLine
                  name={budgetPoolTexts.plannedExpense}
                  amount={-pool.plannedExpense}
                  currency={currency}
                />
                {/* One rule across both columns above the result. */}
                <div className="col-span-2 grid grid-cols-subgrid items-baseline border-t pt-3">
                  <dt className="pr-4 font-medium">
                    <Term term="budgetToAllocate">{budgetPoolTexts.toAllocate}</Term>
                  </dt>
                  <dd
                    className="flex flex-col items-end gap-1"
                    role={draft !== null ? "status" : undefined}
                  >
                    <ToAllocateValue
                      toAllocate={toAllocate}
                      currency={currency}
                      className="text-amount-lead font-semibold"
                    />
                  </dd>
                </div>
              </dl>
              {draft?.unread === true && (
                <p className="text-sm text-muted-foreground">{budgetPoolTexts.draftUnread}</p>
              )}
            </div>
          </div>
          {pool.missingAccounts.length > 0 && (
            <BalancesWarning
              text={missingPoolBalanceText(pool.missingAccounts.map((account) => account.name))}
              note={budgetPoolTexts.unknownNote}
            />
          )}
          {pool.unresolvedDifferenceCount > 0 && (
            <BalancesWarning
              text={unresolvedBalanceDifferenceText(pool.unresolvedDifferenceCount)}
              note={unresolvedBalanceDifferenceNote}
            />
          )}
        </CardContent>
      </FoldRegion>
    </Card>
  );
}
