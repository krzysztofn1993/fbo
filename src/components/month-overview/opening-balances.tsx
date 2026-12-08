// The section "Salda otwarcia" of the month overview: the sum of the known
// balances of the accounts of the selection on the first day of the month,
// how many accounts have none, and each account with its balance, where it
// comes from, the difference from the computed balance and the transactions
// with a possible duplicate in the period of the computed balance, with the
// form that enters or corrects its balance. Takes the data as props and reads
// nothing, so the kitchen sink can show it with made-up numbers.

import {
  Calculator,
  CircleDashed,
  History,
  Info,
  type LucideIcon,
  Pencil,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";

import { Amount } from "@/components/amount";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  accountsWithoutBalanceText,
  computedFromMonthText,
  openingBalanceStatusNames,
} from "@/i18n/pl";
import type {
  OpeningBalanceRow,
  OpeningBalanceStatus,
  OpeningBalancesSummary,
} from "@/lib/balances/opening-balances";
import type { BalanceActionState } from "@/lib/balances/balance-action-state";
import type { AccountId } from "@/lib/ids";
import { formatSignedAmountInput } from "@/lib/money/parse";
import { addMonths, type Month, monthLastDay } from "@/lib/reporting/month";
import { transactionsHref } from "@/lib/transactions/filters";

import {
  OpeningBalanceEditor,
  type OpeningBalanceEditorPreviewState,
  OpeningBalanceEditorPreview,
  type OpeningBalanceEditorProps,
} from "./opening-balance-form";

/** The anchor of the section, which the item about missing balances links to. */
export const OPENING_BALANCES_ID = "salda-otwarcia";

/**
 * The made-up states of the forms in the kitchen sink, by account. With them
 * every form of the section and of its attention items is a preview that
 * never submits.
 */
export type OpeningBalancePreviews = {
  editors?: Partial<Record<AccountId, OpeningBalanceEditorPreviewState>>;
  /** The state of "Przyjmij wyliczone" in the item of a difference. */
  decisions?: Partial<Record<AccountId, BalanceActionState>>;
};

const statusBadges: Record<
  OpeningBalanceStatus,
  {
    variant: "balanceMigrated" | "balanceManual" | "balanceComputed" | "balanceMissing";
    icon: LucideIcon;
  }
> = {
  migrated: { variant: "balanceMigrated", icon: History },
  manual: { variant: "balanceManual", icon: Pencil },
  computed: { variant: "balanceComputed", icon: Calculator },
  missing: { variant: "balanceMissing", icon: CircleDashed },
};

/** Where the balance comes from as a badge: its own colour, an icon and the full name. */
function BalanceStatusBadge({ row }: { row: OpeningBalanceRow }) {
  const { variant, icon: Icon } = statusBadges[row.status];
  const name = openingBalanceStatusNames[row.status];
  return (
    <Badge variant={variant}>
      <Icon aria-hidden="true" />
      {row.status === "computed" && row.computed !== null
        ? `${name} ${computedFromMonthText(row.computed.fromMonth)}`
        : name}
    </Badge>
  );
}

/** The stored balance next to the computed one, and whether the difference is decided. */
function DifferenceLine({ row, currency }: { row: OpeningBalanceRow; currency: string }) {
  if (row.computed === null || row.difference === null || row.difference === 0n) {
    return null;
  }
  return (
    <p className="text-sm text-muted-foreground">
      Wyliczone: <Amount amountMinor={row.computed.amountMinor} currency={currency} />, różnica:{" "}
      <Amount amountMinor={row.difference} currency={currency} />.{" "}
      {row.differenceKept
        ? "Różnica zostawiona."
        : "Różnica czeka na decyzję w „Wymaga uwagi”."}
    </p>
  );
}

/**
 * The transactions of the account with a possible duplicate in the period of
 * the computed balance, which they are counted in, with a link to them.
 */
function DuplicatesWarning({ row, month }: { row: OpeningBalanceRow; month: Month }) {
  if (row.computed === null || row.possibleDuplicateCount === 0) {
    return null;
  }
  const href = transactionsHref({
    from: `${row.computed.fromMonth}-01`,
    to: monthLastDay(addMonths(month, -1)),
    account: row.accountId,
    duplicates: true,
  });
  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-start gap-2 text-sm text-warning-foreground">
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        Transakcje z możliwym duplikatem w okresie wyliczenia: {row.possibleDuplicateCount}
      </p>
      <Button
        variant="outline"
        asChild
        className="h-auto min-h-11 w-full py-2 text-center whitespace-normal sm:w-fit md:h-auto md:min-h-10"
      >
        <Link href={href}>Pokaż duplikaty z okresu wyliczenia</Link>
      </Button>
    </div>
  );
}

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
  const stored = row.status === "migrated" || row.status === "manual";
  const editor: OpeningBalanceEditorProps = {
    accountId: row.accountId,
    accountName: row.accountName,
    month,
    currency,
    storedAmount:
      stored && row.amountMinor !== null ? formatSignedAmountInput(row.amountMinor, currency) : null,
    deletable: row.status === "manual",
    computedFrom: row.computed === null ? null : computedFromMonthText(row.computed.fromMonth),
  };
  return (
    <li className="flex flex-col gap-3 rounded-md border p-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          <span className="fbo-label font-medium">{row.accountName}</span>
          <BalanceStatusBadge row={row} />
        </div>
        {row.amountMinor === null ? (
          <span className="text-muted-foreground">brak</span>
        ) : (
          <Amount
            amountMinor={row.amountMinor}
            currency={currency}
            className="text-base font-semibold"
          />
        )}
      </div>
      <DifferenceLine row={row} currency={currency} />
      <DuplicatesWarning row={row} month={month} />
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

