// What a side panel of a row of the transaction list shows of its transaction
// at its top: the description, the date, the account and the amount. Shared by
// the manual approval (`quick-approval.tsx`) and the panel of the tags
// (`src/components/tags/row-tags.tsx`).

import { Amount } from "@/components/amount";
import { DateText } from "@/components/date-text";
import { quickApprovalTexts } from "@/i18n/pl";
import type { TransactionListItem } from "@/lib/transactions/queries";

export function TransactionSummary({
  transaction,
}: {
  transaction: Pick<
    TransactionListItem,
    "description" | "bookingDate" | "accountName" | "amountMinor" | "currency"
  >;
}) {
  return (
    <section aria-label={quickApprovalTexts.summaryName}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-muted-foreground">{quickApprovalTexts.summaryDescription}</dt>
        <dd className="kn-label font-medium">
          {transaction.description ?? quickApprovalTexts.noDescription}
        </dd>
        <dt className="text-muted-foreground">{quickApprovalTexts.summaryDate}</dt>
        <dd>
          <DateText value={transaction.bookingDate} />
        </dd>
        <dt className="text-muted-foreground">{quickApprovalTexts.summaryAccount}</dt>
        <dd className="kn-label">{transaction.accountName}</dd>
        <dt className="text-muted-foreground">{quickApprovalTexts.summaryAmount}</dt>
        <dd>
          <Amount amountMinor={transaction.amountMinor} currency={transaction.currency} />
        </dd>
      </dl>
    </section>
  );
}
