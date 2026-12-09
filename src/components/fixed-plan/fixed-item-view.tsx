// The page of one fixed item: what it is today with the link to its history,
// its change "od miesiąca" (from the current month, or from the month of a
// later start, at first), the history of its terms, its end and its delete
// when it is allowed. What may change is worked out from the day `today` (in
// Poland): the schedule only while the item has no occurrence before the
// current month and no stored decision about one, the end from the last day
// of the previous month, the delete while the item has no occurrence before
// the current month. Takes the item as props and reads nothing, so the
// kitchen sink can show it with made-up data and a given day.

import type { CategoryApprovalOption } from "@/lib/catalog/category-options";
import { termFor } from "@/lib/fixed-plan/occurrences";
import {
  type FixedItemDetails,
  fixedItemSummary,
} from "@/lib/fixed-plan/queries";
import type { FixedItemActionState } from "@/lib/fixed-plan/fixed-item-action-state";
import { type FixedPlanSchedule, monthOfDate } from "@/lib/fixed-plan/recurrence";
import { formatAmountInput } from "@/lib/money/parse";
import { addMonths, monthLastDay } from "@/lib/reporting/month";

import { FixedItemSummaryCard, FixedItemTermsHistory } from "./fixed-item-details";
import {
  ChangeFixedItemForm,
  ChangeFixedItemFormPreview,
  type ChangeFixedItemFormProps,
  DeleteFixedItemCard,
  DeleteFixedItemCardPreview,
  type DeleteFixedItemCardProps,
  EndFixedItemCard,
  EndFixedItemCardPreview,
  type EndFixedItemCardProps,
  type FixedItemAccountOption,
  type FixedItemScheduleValues,
} from "./fixed-item-form";

/** The schedule of an item as the fields of a form. */
function scheduleValues(schedule: FixedPlanSchedule): FixedItemScheduleValues {
  return {
    frequency: schedule.frequency,
    interval: String(schedule.interval),
    startDate: schedule.startDate,
    endDate: schedule.endDate ?? "",
  };
}

/** Made-up states of the forms, for the kitchen sink; its forms never submit. */
export type FixedItemViewPreview = {
  change?: FixedItemActionState;
  end?: FixedItemActionState;
  confirmingDelete?: boolean;
};

export function FixedItemView({
  item,
  today,
  options,
  accounts,
  preview,
}: {
  item: FixedItemDetails;
  /** `YYYY-MM-DD`, today in Poland. */
  today: string;
  options: readonly CategoryApprovalOption[];
  accounts: readonly FixedItemAccountOption[];
  preview?: FixedItemViewPreview;
}) {
  const summary = fixedItemSummary(item, today);
  if (summary === null) {
    return null;
  }
  const currentMonth = monthOfDate(today);
  const startMonth = monthOfDate(item.schedule.startDate);
  const fromMonth = startMonth > currentMonth ? startMonth : currentMonth;
  const terms = termFor(item.terms, fromMonth) ?? item.terms[0];
  const notBeforeThisMonth = item.schedule.startDate >= `${currentMonth}-01`;
  const lastOfPrevious = monthLastDay(addMonths(currentMonth, -1));

  const change: ChangeFixedItemFormProps = {
    itemId: item.id,
    version: item.version,
    direction: item.direction,
    currency: item.currency,
    fromMonth,
    minMonth: currentMonth,
    values: {
      name: item.name,
      amount: formatAmountInput(terms.amountMinor, item.currency),
      categoryId: terms.categoryId,
      label: terms.label ?? "",
      reportingClass: terms.reportingClass,
      accountId: terms.accountId,
      note: item.note ?? "",
    },
    schedule: notBeforeThisMonth && item.eventCount === 0 ? scheduleValues(item.schedule) : null,
    options,
    accounts,
  };
  const end: EndFixedItemCardProps = {
    itemId: item.id,
    version: item.version,
    endDate: item.schedule.endDate,
    minDate: item.schedule.startDate > lastOfPrevious ? item.schedule.startDate : lastOfPrevious,
    once: item.schedule.frequency === "once",
  };
  const remove: DeleteFixedItemCardProps = {
    itemId: item.id,
    version: item.version,
    name: item.name,
    allowed: notBeforeThisMonth,
  };

  return (
    <div className="flex flex-col gap-6">
      <FixedItemSummaryCard item={summary} />
      {preview === undefined ? (
        <ChangeFixedItemForm {...change} />
      ) : (
        <ChangeFixedItemFormPreview {...change} state={preview.change} />
      )}
      <FixedItemTermsHistory terms={item.terms} currency={item.currency} />
      {preview === undefined ? (
        <EndFixedItemCard {...end} />
      ) : (
        <EndFixedItemCardPreview {...end} state={preview.end} />
      )}
      {preview === undefined ? (
        <DeleteFixedItemCard {...remove} />
      ) : (
        <DeleteFixedItemCardPreview {...remove} confirming={preview.confirmingDelete} />
      )}
    </div>
  );
}
