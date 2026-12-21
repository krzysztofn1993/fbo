// The page of one fixed item, read only: what it is (direction, amount and
// category of today, account, class, schedule, next due date, note), "Do
// poprawy" when its terms of today plan a category it cannot keep, the link
// to its history of decisions, and the history of its terms (each from the
// first day of its month to the next change). Takes the item as props and
// reads nothing, so the kitchen sink can show it with made-up data.

import { History, TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { Amount } from "@/components/amount";
import { DateText } from "@/components/date-text";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Term, TermBadge } from "@/components/ui/term";
import {
  fixedItemTexts,
  fixedPlanDirectionNames,
  fixedPlanFrequencyText,
  fixedTermProblemTexts,
  reportingClassNames,
} from "@/i18n/pl";
import { formatMonthName } from "@/lib/dates/format";
import type { FixedItemSummary, FixedItemTermsView } from "@/lib/fixed-plan/queries";
import { historyHref } from "@/lib/history/filters";

function Entry({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{term}</dt>
      <dd className="fbo-label min-w-0">{children}</dd>
    </>
  );
}

/** What the item is today, with the link to its history. */
export function FixedItemSummaryCard({ item }: { item: FixedItemSummary }) {
  const { terms, schedule } = item;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="fbo-label font-heading text-lg">{item.name}</h2>
        </CardTitle>
        <CardDescription>
          {fixedPlanDirectionNames[item.direction]},{" "}
          {fixedPlanFrequencyText(schedule.frequency, schedule.interval)}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {item.termProblem !== null && (
          <div className="flex flex-col gap-1">
            <TermBadge term="fixedTermsToFix" variant="warning">
              <TriangleAlert aria-hidden="true" />
              {fixedItemTexts.toFix}
            </TermBadge>
            <p className="text-sm text-warning-foreground">
              {fixedTermProblemTexts[item.termProblem]}
            </p>
          </div>
        )}
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          <Entry term={fixedItemTexts.amount}>
            <Amount
              amountMinor={terms.amountMinor}
              currency={item.currency}
              className="font-medium text-foreground"
            />
          </Entry>
          <Entry term={fixedItemTexts.category}>
            {terms.category.path}
            {terms.label !== null && ` · ${terms.label}`}
          </Entry>
          <Entry term={fixedItemTexts.account}>
            {terms.accountName ?? fixedItemTexts.noAccount}
          </Entry>
          <Entry term={fixedItemTexts.reportingClass}>
            {reportingClassNames[terms.reportingClass]}
          </Entry>
          <Entry term={fixedItemTexts.from}>
            <DateText value={schedule.startDate} />
          </Entry>
          {schedule.frequency !== "once" && (
            <Entry term={fixedItemTexts.to}>
              {schedule.endDate === null ? (
                fixedItemTexts.noEnd
              ) : (
                <DateText value={schedule.endDate} />
              )}
            </Entry>
          )}
          <Entry term={fixedItemTexts.nextDue}>
            {item.nextDueDate === null ? fixedItemTexts.none : <DateText value={item.nextDueDate} />}
          </Entry>
          {item.note !== null && <Entry term={fixedItemTexts.note}>{item.note}</Entry>}
        </dl>
        <div>
          <Button variant="outline" asChild className="w-full sm:w-auto">
            <Link href={historyHref({ subject: { kind: "fixed_plan_item", id: item.id } })}>
              <History aria-hidden="true" data-icon="inline-start" />
              {fixedItemTexts.history}
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/** The terms of the item, each from the month it starts in; a table from `md`, a list on a phone. */
export function FixedItemTermsHistory({
  terms,
  currency,
}: {
  terms: readonly FixedItemTermsView[];
  currency: string;
}) {
  const titleId = "warunki-stalej-pozycji";
  return (
    <Card role="region" aria-labelledby={titleId} className="gap-0 pb-0">
      <CardHeader className="border-b">
        <CardTitle>
          <h2 id={titleId} className="font-heading text-base">
            <Term term="termsHistory">{fixedItemTexts.termsTitle}</Term>
          </h2>
        </CardTitle>
        <CardDescription>{fixedItemTexts.termsDescription}</CardDescription>
      </CardHeader>
      <Table className="hidden md:table">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead scope="col">{fixedItemTexts.fromMonth}</TableHead>
            <TableHead scope="col" className="text-right">
              {fixedItemTexts.amount}
            </TableHead>
            <TableHead scope="col">{fixedItemTexts.category}</TableHead>
            <TableHead scope="col">{fixedItemTexts.account}</TableHead>
            <TableHead scope="col">{fixedItemTexts.reportingClass}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {terms.map((term) => (
            <TableRow key={term.effectiveFrom}>
              <TableHead scope="row" className="font-normal text-foreground first-letter:uppercase">
                {formatMonthName(term.effectiveFrom.slice(0, 7))}
              </TableHead>
              <TableCell className="text-right">
                <Amount amountMinor={term.amountMinor} currency={currency} className="text-foreground" />
              </TableCell>
              <TableCell className="fbo-label whitespace-normal">
                {term.category.path}
                {term.label !== null && ` · ${term.label}`}
              </TableCell>
              <TableCell className="fbo-label whitespace-normal">
                {term.accountName ?? fixedItemTexts.noAccount}
              </TableCell>
              <TableCell>{reportingClassNames[term.reportingClass]}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <ul aria-label={fixedItemTexts.termsTitle} className="flex flex-col divide-y md:hidden">
        {terms.map((term) => (
          <li key={term.effectiveFrom} className="flex flex-col gap-1 px-4 py-3 text-sm">
            <span className="flex items-baseline justify-between gap-4">
              <span className="font-medium first-letter:uppercase">
                {formatMonthName(term.effectiveFrom.slice(0, 7))}
              </span>
              <Amount amountMinor={term.amountMinor} currency={currency} className="text-foreground" />
            </span>
            <span className="fbo-label text-muted-foreground">
              {term.category.path}
              {term.label !== null && ` · ${term.label}`}
              {` · ${term.accountName ?? fixedItemTexts.noAccount}`}
              {` · ${reportingClassNames[term.reportingClass]}`}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** The page of an item while it loads. */
export function FixedItemSkeleton() {
  return (
    <div aria-busy="true" aria-label="Ładowanie stałej pozycji" className="flex flex-col gap-6">
      <Skeleton className="h-80 w-full rounded-xl" />
      <Skeleton className="h-160 w-full rounded-xl" />
      <Skeleton className="h-48 w-full rounded-xl" />
    </div>
  );
}
