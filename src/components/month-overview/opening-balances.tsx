// The section "Salda otwarcia" of the month overview: the sum of the known
// balances of the accounts of the selection on the first day of the month,
// how many accounts have none, and each account with its balance, where it
// comes from, the difference from the computed balance and the transactions
// with a possible duplicate in the period of the computed balance, read only,
// with a link to the pool of the budget, where the balances are entered and
// decided. Takes the data as props and reads nothing, so the kitchen sink can
// show it with made-up numbers.

import { Info, Pencil } from "lucide-react";
import Link from "next/link";

import { Amount } from "@/components/amount";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Term } from "@/components/ui/term";
import { accountsWithoutBalanceText, openingBalancesSectionTexts as texts } from "@/i18n/pl";
import type { OpeningBalancesSummary } from "@/lib/balances/opening-balances";
import type { Month } from "@/lib/reporting/month";

import { BalanceRowSummary } from "./balance-row";
import { OPENING_BALANCES_ID } from "./balance-status";
import { budgetPoolHref } from "./month-plan";

export function OpeningBalances({
  summary,
  month,
  currency,
}: {
  summary: OpeningBalancesSummary;
  month: Month;
  currency: string;
}) {
  const titleId = `${OPENING_BALANCES_ID}-title`;
  return (
    <Card id={OPENING_BALANCES_ID} role="region" aria-labelledby={titleId} className="scroll-mt-4">
      <CardHeader>
        <CardTitle>
          <h2 id={titleId}>
            <Term term="openingBalances">{texts.title}</Term>
          </h2>
        </CardTitle>
        <CardDescription>{texts.description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {summary.accounts.length === 0 ? (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Info aria-hidden="true" className="size-4 shrink-0" />
            <span>{texts.noAccounts}</span>
          </p>
        ) : (
          <>
            <dl className="flex flex-col gap-1">
              <dt className="fbo-label font-medium text-muted-foreground">
                <Term term="openingTotal">{texts.total}</Term>
              </dt>
              <dd className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <Amount
                  amountMinor={summary.total}
                  currency={currency}
                  className="text-amount-lead font-semibold text-foreground"
                />
                {summary.missingCount > 0 && (
                  <span className="text-muted-foreground">
                    {accountsWithoutBalanceText(summary.missingCount)}
                  </span>
                )}
              </dd>
            </dl>
            <ul aria-label={texts.accounts} className="flex flex-col divide-y">
              {summary.accounts.map((row) => (
                <li
                  key={`${month}-${row.accountId}`}
                  className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <BalanceRowSummary row={row} month={month} currency={currency} />
                </li>
              ))}
            </ul>
            <Button variant="outline" asChild className="w-full sm:w-fit">
              <Link href={budgetPoolHref(month, currency)}>
                <Pencil aria-hidden="true" data-icon="inline-start" />
                {texts.editInBudget}
              </Link>
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
