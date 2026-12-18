"use client";

// The fixed items on the page "Stałe pozycje", in two tabs: "Aktywne" (with a
// due date from today on, by the next one) and "Zakończone". Each item links
// to its page and shows its amount, direction, schedule, category with label,
// account, its next due date or its end, and "Do poprawy" when its terms of
// today plan a category it cannot keep. Each tab has a real empty state.
// Takes the lists as props and reads nothing, so the kitchen sink can show it
// with made-up data.

import { CalendarClock, ListChecks, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { type KeyboardEvent, useId, useRef, useState } from "react";

import { Amount } from "@/components/amount";
import { DateText } from "@/components/date-text";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { TermBadge } from "@/components/ui/term";
import {
  fixedItemTexts,
  fixedPlanDirectionNames,
  fixedPlanFrequencyText,
  fixedTermProblemTexts,
  reportingClassNames,
} from "@/i18n/pl";
import type { FixedItemLists, FixedItemSummary } from "@/lib/fixed-plan/queries";
import { cn } from "@/lib/utils";

type Tab = "active" | "ended";

const TABS: readonly Tab[] = ["active", "ended"];

function FixedItemRow({ item }: { item: FixedItemSummary }) {
  const { terms, schedule } = item;
  return (
    <li className="flex flex-col gap-2 px-4 py-3 md:px-5">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <Link
            href={`/fixed-items/${item.id}`}
            className="fbo-label font-medium underline-offset-4 hover:underline"
          >
            {item.name}
          </Link>
          <span className="text-sm text-muted-foreground">
            {fixedPlanDirectionNames[item.direction]},{" "}
            {fixedPlanFrequencyText(schedule.frequency, schedule.interval)}
          </span>
          <span className="fbo-label text-sm text-muted-foreground">
            {terms.category.path}
            {terms.label !== null && ` · ${terms.label}`}
            {terms.accountName !== null && ` · ${terms.accountName}`}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end">
          <Amount
            amountMinor={terms.amountMinor}
            currency={item.currency}
            className="font-medium text-foreground"
          />
          {terms.reportingClass !== "standard" && (
            <TermBadge term={`reportingClass.${terms.reportingClass}`} variant="outline">
              {reportingClassNames[terms.reportingClass]}
            </TermBadge>
          )}
          <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <CalendarClock aria-hidden="true" className="size-4" />
            {item.nextDueDate !== null ? (
              <>
                {fixedItemTexts.nextDue}: <DateText value={item.nextDueDate} />
              </>
            ) : (
              <>
                {fixedItemTexts.lastDue}:{" "}
                <DateText value={schedule.endDate ?? schedule.startDate} />
              </>
            )}
          </span>
        </div>
      </div>
      {item.termProblem !== null && (
        <div className="flex flex-col gap-1">
          <TermBadge term="fixedTermsToFix" variant="warning">
            <TriangleAlert aria-hidden="true" />
            {fixedItemTexts.toFix}
          </TermBadge>
          <p className="text-sm text-warning-foreground">{fixedTermProblemTexts[item.termProblem]}</p>
        </div>
      )}
    </li>
  );
}

function EmptyTab({ tab }: { tab: Tab }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ListChecks aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{tab === "active" ? fixedItemTexts.noActive : fixedItemTexts.noEnded}</EmptyTitle>
        <EmptyDescription>
          {tab === "active" ? fixedItemTexts.noActiveNote : fixedItemTexts.noEndedNote}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** The two tabs of the items; the arrow keys move between them. */
export function FixedItemTabs({
  lists,
  initialTab = "active",
}: {
  lists: FixedItemLists;
  /** The tab shown first; the kitchen sink shows each. */
  initialTab?: Tab;
}) {
  const id = useId();
  const [tab, setTab] = useState<Tab>(initialTab);
  const buttons = useRef(new Map<Tab, HTMLButtonElement>());

  function keyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
      return;
    }
    event.preventDefault();
    const next = TABS[(TABS.indexOf(tab) + 1) % TABS.length];
    setTab(next);
    buttons.current.get(next)?.focus();
  }

  return (
    <div className="flex flex-col">
      <div
        role="tablist"
        aria-label={fixedItemTexts.listTitle}
        className="grid grid-cols-2 gap-1 border-b p-2 sm:flex"
      >
        {TABS.map((each) => {
          const selected = each === tab;
          return (
            <button
              key={each}
              ref={(element) => {
                if (element === null) {
                  buttons.current.delete(each);
                } else {
                  buttons.current.set(each, element);
                }
              }}
              type="button"
              role="tab"
              id={`${id}-${each}-tab`}
              aria-selected={selected}
              aria-controls={`${id}-${each}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setTab(each)}
              onKeyDown={keyDown}
              className={cn(
                "flex min-h-11 items-center justify-center gap-2 rounded-lg border border-transparent px-4 text-sm font-medium text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-10",
                selected && "border-border bg-muted text-foreground",
              )}
            >
              {each === "active" ? fixedItemTexts.active : fixedItemTexts.ended}
              <span className="text-muted-foreground">({lists[each].length})</span>
            </button>
          );
        })}
      </div>
      {TABS.map((each) => (
        <div
          key={each}
          role="tabpanel"
          id={`${id}-${each}-panel`}
          aria-labelledby={`${id}-${each}-tab`}
          hidden={each !== tab}
        >
          {lists[each].length === 0 ? (
            <EmptyTab tab={each} />
          ) : (
            <ul className="flex flex-col divide-y">
              {lists[each].map((item) => (
                <FixedItemRow key={item.id} item={item} />
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}
