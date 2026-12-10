// The card "Pula" of the budget page, above the plan: the balance of each
// account of the currency on the first day of the month (both views
// together) with where it comes from, their sum, the planned income and
// expense, and what is left to share out ("Do rozdzielenia"), highlighted
// below zero. Without the balance of an account the sum and what is left show
// "—" with the accounts that lack one; a stored balance with a difference that
// waits for a decision counts as stored, with a warning. Both lead to the
// section "Salda otwarcia" of the month overview of the month and currency.
//
// Takes the pool worked out (`budgetPool`) and reads nothing: the page passes
// the pool of the plan saved, the editor of the plan the pool of its draft,
// which follows the typing. Renders on the server and in the editor alike.

import { Info, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useId } from "react";

import { Amount } from "@/components/amount";
import {
  BalanceStatusBadge,
  OPENING_BALANCES_ID,
} from "@/components/month-overview/balance-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  budgetPoolTexts,
  missingPoolBalanceText,
  unresolvedBalanceDifferenceNote,
  unresolvedBalanceDifferenceText,
} from "@/i18n/pl";
import type { BudgetPool as Pool } from "@/lib/budget/pool";
import type { Month } from "@/lib/reporting/month";
import { cn } from "@/lib/utils";

/** The section "Salda otwarcia" of the month overview of the month and currency, both views. */
export function openingBalancesHref(month: Month, currency: string): string {
  const query = new URLSearchParams({ month, currency, scope: "all" });
  return `/?${query.toString()}#${OPENING_BALANCES_ID}`;
}

/** A warning of the pool with the link to the opening balances. */
function BalancesWarning({ text, note, href }: { text: string; note: string; href: string }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-start gap-2 text-sm text-warning-foreground">
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span className="fbo-label">{text}</span>
      </p>
      <p className="text-sm text-muted-foreground">{note}</p>
      <Button variant="outline" asChild className="w-full sm:w-fit">
        <Link href={href}>{budgetPoolTexts.showBalances}</Link>
      </Button>
    </div>
  );
}

/** One line of the sum: its name and its amount, or "—" when unknown. */
function SumLine({
  name,
  amount,
  currency,
  className,
}: {
  name: string;
  amount: bigint | null;
  currency: string;
  className?: string;
}) {
  return (
    <>
      <dt className="pr-4 text-muted-foreground">{name}</dt>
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

export function BudgetPool({
  pool,
  month,
  currency,
  draft = null,
  headingLevel = 2,
}: {
  pool: Pool;
  month: Month;
  currency: string;
  /** The level of its title: 2 on the page, 3 inside the editor, under its own title. */
  headingLevel?: 2 | 3;
  /** In the editor: the pool follows the draft; `unread` when an amount of it cannot be read. */
  draft?: { unread: boolean } | null;
}) {
  const id = useId();
  const titleId = `${id}-title`;
  const href = openingBalancesHref(month, currency);
  const { toAllocate } = pool;
  const negative = toAllocate !== null && toAllocate < 0n;
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <Card role="region" aria-labelledby={titleId}>
      <CardHeader>
        <CardTitle>
          <Heading id={titleId}>{budgetPoolTexts.title}</Heading>
        </CardTitle>
        <CardDescription>
          {budgetPoolTexts.description}
          {draft !== null && <> {budgetPoolTexts.draftNote}</>}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {pool.accounts.length === 0 ? (
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span>{budgetPoolTexts.noAccounts}</span>
            </p>
          ) : (
            <ul aria-label={budgetPoolTexts.accounts} className="flex flex-col gap-2">
              {pool.accounts.map((account) => (
                <li
                  key={account.accountId}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-md border px-3 py-2"
                >
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="fbo-label font-medium">{account.name}</span>
                    <BalanceStatusBadge status={account.status} />
                  </span>
                  {account.amountMinor === null ? (
                    <span className="text-muted-foreground">{budgetPoolTexts.unknown}</span>
                  ) : (
                    <Amount
                      amountMinor={account.amountMinor}
                      currency={currency}
                      className="text-foreground"
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-col gap-3 rounded-md border p-3">
            <dl className="grid grid-cols-[1fr_auto] items-baseline gap-y-2">
              <SumLine
                name={budgetPoolTexts.openingTotal}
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
                <dt className="pr-4 font-medium">{budgetPoolTexts.toAllocate}</dt>
                <dd
                  className="flex flex-col items-end gap-1"
                  role={draft !== null ? "status" : undefined}
                >
                  {toAllocate === null ? (
                    <span className="text-amount-lead font-semibold text-muted-foreground">
                      {budgetPoolTexts.unknown}
                    </span>
                  ) : (
                    <Amount
                      amountMinor={toAllocate}
                      currency={currency}
                      className={cn(
                        "text-amount-lead font-semibold",
                        negative ? "text-expense" : "text-foreground",
                      )}
                    />
                  )}
                  {negative && (
                    <Badge variant="warning">
                      <TriangleAlert aria-hidden="true" />
                      {budgetPoolTexts.negative}
                    </Badge>
                  )}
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
            href={href}
          />
        )}
        {pool.unresolvedDifferenceCount > 0 && (
          <BalancesWarning
            text={unresolvedBalanceDifferenceText(pool.unresolvedDifferenceCount)}
            note={unresolvedBalanceDifferenceNote}
            href={href}
          />
        )}
      </CardContent>
    </Card>
  );
}
