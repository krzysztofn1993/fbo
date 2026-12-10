// The section "Salda otwarcia" of the month overview: the sum of the known
// balances of the accounts of the selection on the first day of the month,
// how many accounts have none, and each account with its balance, where it
// comes from, the difference from the computed balance and the transactions
// with a possible duplicate in the period of the computed balance, with the
// form that enters or corrects its balance. Takes the data as props and reads
// nothing, so the kitchen sink can show it with made-up numbers.

import { Info } from "lucide-react";

import { Amount } from "@/components/amount";
import {
  OpeningBalanceEditor,
  OpeningBalanceEditorPreview,
  type OpeningBalancePreviews,
} from "@/components/budget/opening-balance-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { accountsWithoutBalanceText } from "@/i18n/pl";
import type { OpeningBalanceRow, OpeningBalancesSummary } from "@/lib/balances/opening-balances";
import type { Month } from "@/lib/reporting/month";

import { balanceEditorProps, BalanceRowSummary } from "./balance-row";
import { OPENING_BALANCES_ID } from "./balance-status";

/** The anchor of the section, which the item about missing balances and the budget link to. */
export { OPENING_BALANCES_ID };

function BalanceRow({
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
  // The field of an account without a balance opens behind its button here,
  // as before; the pool of the budget keeps it open.
  const editor = { ...balanceEditorProps(row, month, currency), alwaysOpen: false };
  return (
    <li className="flex flex-col gap-3 rounded-md border p-3">
      <BalanceRowSummary row={row} month={month} currency={currency} />
      {previews === undefined ? (
        <OpeningBalanceEditor {...editor} />
      ) : (
        <OpeningBalanceEditorPreview {...editor} preview={previews.editors?.[row.accountId]} />
      )}
    </li>
  );
}

export function OpeningBalances({
  summary,
  month,
  currency,
  previews,
}: {
  summary: OpeningBalancesSummary;
  month: Month;
  currency: string;
  previews?: OpeningBalancePreviews;
}) {
  const titleId = `${OPENING_BALANCES_ID}-title`;
  return (
    <Card id={OPENING_BALANCES_ID} role="region" aria-labelledby={titleId} className="scroll-mt-4">
      <CardHeader>
        <CardTitle>
          <h2 id={titleId}>Salda otwarcia</h2>
        </CardTitle>
        <CardDescription>
          Saldo każdego konta tej waluty i ujęcia na 1. dzień miesiąca: zapisane albo wyliczone z
          wcześniejszego salda i transakcji konta.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {summary.accounts.length === 0 ? (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Info aria-hidden="true" className="size-4 shrink-0" />
            <span>Brak kont w tej walucie i ujęciu — nie ma sald do pokazania.</span>
          </p>
        ) : (
          <>
            <dl className="flex flex-col gap-1">
              <dt className="fbo-label font-medium text-muted-foreground">Suma sald na 1. dzień</dt>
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
            <ul aria-label="Konta" className="grid items-start gap-3 lg:grid-cols-2">
              {summary.accounts.map((row) => (
                <BalanceRow
                  // A new month starts with the forms closed.
                  key={`${month}-${row.accountId}`}
                  row={row}
                  month={month}
                  currency={currency}
                  previews={previews}
                />
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}

