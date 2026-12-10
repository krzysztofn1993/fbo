// The read-only part of the row of an account's opening balance, which the
// section "Salda otwarcia" of the month overview and the card "Pula" of the
// budget page share: the name of the account, the badge of where its balance
// comes from, the amount or "brak", the computed balance next to a stored one
// with the difference and whether it is kept, and the transactions with a
// possible duplicate in the period of the computed balance, with a link to
// them. Also the props the forms of a row start from. Takes the data as props
// and reads nothing; renders on the server and in a client component alike.

import { TriangleAlert } from "lucide-react";
import Link from "next/link";

import { Amount } from "@/components/amount";
import type { OpeningBalanceEditorProps } from "@/components/budget/opening-balance-form";
import { Button } from "@/components/ui/button";
import { computedFromMonthText, openingBalanceRowTexts } from "@/i18n/pl";
import type { OpeningBalanceRow } from "@/lib/balances/opening-balances";
import { formatSignedAmountInput } from "@/lib/money/parse";
import { addMonths, type Month, monthLastDay } from "@/lib/reporting/month";
import { transactionsHref } from "@/lib/transactions/filters";

import { BalanceStatusBadge } from "./balance-status";

/** The stored balance next to the computed one, and whether the difference is decided. */
function DifferenceLine({ row, currency }: { row: OpeningBalanceRow; currency: string }) {
  if (row.computed === null || row.difference === null || row.difference === 0n) {
    return null;
  }
  return (
    <p className="text-sm text-muted-foreground">
      {openingBalanceRowTexts.computed}{" "}
      <Amount amountMinor={row.computed.amountMinor} currency={currency} />,{" "}
      {openingBalanceRowTexts.difference} <Amount amountMinor={row.difference} currency={currency} />
      .{" "}
      {row.differenceKept
        ? openingBalanceRowTexts.differenceKept
        : openingBalanceRowTexts.differenceWaiting}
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
        {openingBalanceRowTexts.possibleDuplicates(row.possibleDuplicateCount)}
      </p>
      <Button
        variant="outline"
        asChild
        className="h-auto min-h-11 w-full py-2 text-center whitespace-normal sm:w-fit md:h-auto md:min-h-10"
      >
        <Link href={href}>{openingBalanceRowTexts.showDuplicates}</Link>
      </Button>
    </div>
  );
}

/**
 * The read-only part of the row of one account, as siblings for the column
 * of the list item that holds it.
 */
export function BalanceRowSummary({
  row,
  month,
  currency,
}: {
  row: OpeningBalanceRow;
  month: Month;
  currency: string;
}) {
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          <span className="fbo-label font-medium">{row.accountName}</span>
          <BalanceStatusBadge status={row.status} computedFrom={row.computed?.fromMonth ?? null} />
        </div>
        {row.amountMinor === null ? (
          <span className="text-muted-foreground">{openingBalanceRowTexts.missingAmount}</span>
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
    </>
  );
}

/** What the editor of the balance of a row starts from. */
export function balanceEditorProps(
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
