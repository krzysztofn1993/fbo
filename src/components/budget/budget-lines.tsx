// The sections of the budget page: "Wpływy" and "Wydatki", each a group per
// root category with its sums, a row per category and label with the plan,
// the execution and what is left, and the total of the section; and the
// group "Do poprawy" of the items whose category can no longer be planned as
// they are. In a month with fixed items the plan is shown in two more
// columns too, "Stałe" (the occurrences of fixed items, read only, each
// named under its row with a link to its item) and "Ręcznie" (the item
// planned by hand). A table from `md`, cards on a phone. Every group with a
// header folds by the root's name, keeping its sums in the header, and the
// lists of fixed occurrences under the rows hide all at once
// (`budget-folds.tsx`): this file renders on the server, so it only places
// the toggles and the regions, which read the fold. Takes the grouped lines
// (`budgetSections`) as props and reads nothing, so the kitchen sink can show
// it with made-up numbers.

import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useId } from "react";

import { cn } from "@/lib/utils";

import { Amount } from "@/components/amount";
import { DateText } from "@/components/date-text";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Term, TermBadge } from "@/components/ui/term";
import {
  budgetItemProblemTexts,
  budgetPlanningMethodText,
  budgetSectionNames,
  budgetTexts,
  categoryMatrixDirectRowName,
  occurrenceStatusNames,
  reportingClassNames,
} from "@/i18n/pl";
import type {
  BudgetFixRow,
  BudgetGroup,
  BudgetRow,
  BudgetSection,
} from "@/lib/budget/budget-groups";
import { rootFoldKey } from "@/lib/budget/folds";
import type { BudgetLine } from "@/lib/budget/month-budget";
import { planningSuggestionMethod } from "@/lib/budget/suggestions";

import { FoldNameToggle, FoldRegion, FoldRow } from "./budget-folds";

/**
 * The name of a row in its group: the subcategory, the label, or the root
 * itself; the parts booked on a root next to its subcategories as the term
 * that explains them.
 */
function rowName(row: BudgetRow, group: BudgetGroup): ReactNode {
  const { line } = row;
  if (!row.isRoot) {
    const name = row.categoryName ?? budgetTexts.unknownCategory;
    return line.label === null ? name : `${name} · ${line.label}`;
  }
  if (line.label !== null) {
    return line.label;
  }
  // The root alone in its group is the group itself; next to its subcategories,
  // the parts booked on the root.
  return group.rows.length === 1 ? (
    (group.rootName ?? budgetTexts.unknownCategory)
  ) : (
    <Term term="directInCategory">{categoryMatrixDirectRowName}</Term>
  );
}

/** The group is one row: a root without subcategories or labels, with no header and no fold. */
function isSoleRow(group: BudgetGroup): boolean {
  return group.rows.length === 1 && group.rows[0].isRoot && group.rows[0].line.label === null;
}

/** Badges of a row: outside the plan, an overrun, the class of the item and how it was planned. */
function RowMarks({ row }: { row: BudgetRow }) {
  const { item } = row.line;
  const method =
    item === null ? null : budgetPlanningMethodText(item.planningMethod, item.lookbackMonths);
  if (!row.outsidePlan && !row.overrun && item?.reportingClass === "standard" && method === null) {
    return null;
  }
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {row.outsidePlan && (
        <TermBadge term="outsidePlan" variant="secondary">
          {budgetTexts.outsidePlan}
        </TermBadge>
      )}
      {row.overrun && (
        <TermBadge term="overrun" variant="warning">
          <TriangleAlert aria-hidden="true" />
          {budgetTexts.overrun}
        </TermBadge>
      )}
      {item !== null && item.reportingClass !== "standard" && (
        <TermBadge term={`reportingClass.${item.reportingClass}`} variant="outline">
          {reportingClassNames[item.reportingClass]}
        </TermBadge>
      )}
      {item !== null && item.planningMethod !== "manual" && method !== null && (
        <Term
          term={`suggestionMethod.${planningSuggestionMethod[item.planningMethod]}`}
          className="text-xs text-muted-foreground"
        >
          {method}
        </Term>
      )}
    </span>
  );
}

/**
 * The ID of the region of the rows of a group, which its toggle controls: one
 * per side and layout, as both layouts are on the page.
 */
function groupRowsId(
  idBase: string,
  side: BudgetSection["side"],
  layout: "tabela" | "karty",
  group: BudgetGroup,
): string {
  return `${idBase}-${side}-${layout}-${group.rootCategoryId}`;
}

/**
 * The occurrences of fixed items in a row, read only: each with its item,
 * which it links to, its due date, its amount and its state. Hidden with
 * every other list by the toggle of the fixed lists (`fixed`).
 */
function FixedOccurrenceList({ line, currency }: { line: BudgetLine; currency: string }) {
  if (line.fixedOccurrences.length === 0) {
    return null;
  }
  return (
    <FoldRegion foldKey="fixed">
      {/* 12 px between the lines, so the press areas of the states meet without
          covering the state of the next line; the names, links, take the press
          where a press area of a term reaches over them. */}
      <ul aria-label={budgetTexts.fixedOccurrences} className="flex flex-col gap-3 text-sm">
        {line.fixedOccurrences.map((occurrence) => (
          <li
            key={`${occurrence.itemId}-${occurrence.dueDate}`}
            className="flex flex-wrap items-baseline gap-x-2 text-muted-foreground"
          >
            <Link
              href={`/fixed-items/${occurrence.itemId}`}
              className="fbo-label fbo-term-neighbour font-medium text-foreground underline-offset-4 hover:underline"
            >
              {occurrence.name}
            </Link>
            <DateText value={occurrence.dueDate} />
            <Amount
              amountMinor={occurrence.amountMinor}
              currency={currency}
              className={cn(
                "text-muted-foreground",
                occurrence.status === "skipped" && "line-through",
              )}
            />
            <Term term={`occurrenceStatus.${occurrence.status}`}>
              {occurrenceStatusNames[occurrence.status]}
            </Term>
          </li>
        ))}
      </ul>
    </FoldRegion>
  );
}

/** A planned or executed amount, in the text colour: the section says which side it is. */
function PlainAmount({ amountMinor, currency }: { amountMinor: bigint; currency: string }) {
  return <Amount amountMinor={amountMinor} currency={currency} className="text-foreground" />;
}

/** What is left: in the expense colour only for an overrun of expense. */
function LeftAmount({
  amountMinor,
  currency,
  overrun,
}: {
  amountMinor: bigint;
  currency: string;
  overrun: boolean;
}) {
  return (
    <Amount
      amountMinor={amountMinor}
      currency={currency}
      className={cn(overrun ? "font-semibold text-expense" : "text-foreground")}
    />
  );
}

function NoAmount() {
  return <span className="text-muted-foreground">—</span>;
}

type RowAmounts = { fixed: ReactNode; manual: ReactNode; planned: ReactNode; left: ReactNode };

/** The amounts of a row; a dash outside the plan, and for a part of the plan it has not. */
function rowAmounts(row: BudgetRow, currency: string): RowAmounts {
  if (row.outsidePlan) {
    return { fixed: <NoAmount />, manual: <NoAmount />, planned: <NoAmount />, left: <NoAmount /> };
  }
  const { line } = row;
  return {
    fixed:
      line.fixedOccurrences.length === 0 ? (
        <NoAmount />
      ) : (
        <PlainAmount amountMinor={line.plannedFixed} currency={currency} />
      ),
    manual:
      line.item === null ? (
        <NoAmount />
      ) : (
        <PlainAmount amountMinor={line.plannedManual} currency={currency} />
      ),
    planned: <PlainAmount amountMinor={row.planned} currency={currency} />,
    left: <LeftAmount amountMinor={row.left} currency={currency} overrun={row.overrun} />,
  };
}

/** The sums of a group or a section, as the cells of its row show them. */
function sumAmounts(
  sums: BudgetGroup | BudgetSection,
  side: BudgetSection["side"],
  currency: string,
): RowAmounts {
  return {
    fixed: <PlainAmount amountMinor={sums.plannedFixed} currency={currency} />,
    manual: <PlainAmount amountMinor={sums.plannedManual} currency={currency} />,
    planned: <PlainAmount amountMinor={sums.planned} currency={currency} />,
    left: (
      <LeftAmount amountMinor={sums.left} currency={currency} overrun={overspent(side, sums.left)} />
    ),
  };
}

/** An expense group or section left below zero. */
function overspent(side: BudgetSection["side"], left: bigint): boolean {
  return side === "expense" && left < 0n;
}

/** The cells of the plan of a row: fixed and by hand when shown, then the whole plan. */
function PlanCells({
  amounts,
  showFixed,
  className,
}: {
  amounts: RowAmounts;
  showFixed: boolean;
  className?: string;
}) {
  return (
    <>
      {showFixed && (
        <>
          <TableCell className={cn("text-right", className)}>{amounts.fixed}</TableCell>
          <TableCell className={cn("text-right", className)}>{amounts.manual}</TableCell>
        </>
      )}
      <TableCell className={cn("text-right", className)}>{amounts.planned}</TableCell>
    </>
  );
}

function SectionTable({
  section,
  currency,
  showFixed,
  idBase,
}: {
  section: BudgetSection;
  currency: string;
  showFixed: boolean;
  /** Unique to the section on the page, for the IDs of its rows. */
  idBase: string;
}) {
  const amountColumn = showFixed ? "w-32 text-right" : "w-36 text-right";
  return (
    <Table className="hidden md:table">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col">{budgetTexts.category}</TableHead>
          {showFixed && (
            <>
              <TableHead scope="col" className={amountColumn}>
                <Term term="plannedFixed">{budgetTexts.plannedFixed}</Term>
              </TableHead>
              <TableHead scope="col" className={amountColumn}>
                <Term term="plannedManual">{budgetTexts.plannedManual}</Term>
              </TableHead>
            </>
          )}
          <TableHead scope="col" className={amountColumn}>
            {budgetTexts.plan}
          </TableHead>
          <TableHead scope="col" className={amountColumn}>
            <Term term="budgetExecution">{budgetTexts.executed}</Term>
          </TableHead>
          <TableHead scope="col" className={amountColumn}>
            <Term term="budgetLeft">{budgetTexts.left}</Term>
          </TableHead>
        </TableRow>
      </TableHeader>
      {section.groups.map((group) => {
        const sole = isSoleRow(group);
        const sums = sumAmounts(group, section.side, currency);
        const foldKey = rootFoldKey(group.rootCategoryId);
        const rowsId = groupRowsId(idBase, section.side, "tabela", group);
        const rowIds = group.rows.map((_, index) => `${rowsId}-${index}`);
        const rows = group.rows.map((row, index) => {
          const amounts = rowAmounts(row, currency);
          const cells = (
            <>
              <TableHead
                scope="row"
                // The name of a root alone lines up with the names of the
                // headers after their chevron, and a row of a group goes
                // further in, as in the annual report.
                className={cn(
                  "py-2.5 whitespace-normal text-foreground",
                  sole ? "pl-9 font-medium" : "pl-14 font-normal",
                )}
              >
                <div className="flex flex-col gap-1">
                  <span className="fbo-label">{rowName(row, group)}</span>
                  <RowMarks row={row} />
                  <FixedOccurrenceList line={row.line} currency={currency} />
                </div>
              </TableHead>
              <PlanCells amounts={amounts} showFixed={showFixed} />
              <TableCell className="text-right">
                <PlainAmount amountMinor={row.line.executed} currency={currency} />
              </TableCell>
              <TableCell className="text-right">{amounts.left}</TableCell>
            </>
          );
          const key = `${row.line.categoryId}-${row.line.labelKey ?? ""}`;
          // A row of a group hides while the group is folded, as the rows of
          // the annual report; a root alone has nothing to fold.
          return sole ? (
            <TableRow key={key}>{cells}</TableRow>
          ) : (
            <FoldRow key={key} foldKey={foldKey} id={rowIds[index]}>
              {cells}
            </FoldRow>
          );
        });
        // One body per group, so the header (`rowgroup`) heads its rows for a
        // screen reader also while they can fold.
        return (
          <TableBody key={group.rootCategoryId} className="border-b last:border-b-0">
            {!sole && (
              <TableRow className="bg-muted/50 hover:bg-muted/50">
                <TableHead
                  scope="rowgroup"
                  className="font-medium whitespace-normal text-foreground"
                >
                  <FoldNameToggle
                    foldKey={foldKey}
                    name={group.rootName ?? budgetTexts.unknownCategory}
                    controls={rowIds.join(" ")}
                  />
                </TableHead>
                <PlanCells amounts={sums} showFixed={showFixed} className="font-medium" />
                <TableCell className="text-right font-medium">
                  <PlainAmount amountMinor={group.executed} currency={currency} />
                </TableCell>
                <TableCell className="text-right font-medium">{sums.left}</TableCell>
              </TableRow>
            )}
            {rows}
          </TableBody>
        );
      })}
      <TableFooter>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="row" className="text-foreground">
            {budgetTexts.total}
          </TableHead>
          <PlanCells amounts={sumAmounts(section, section.side, currency)} showFixed={showFixed} />
          <TableCell className="text-right">
            <PlainAmount amountMinor={section.executed} currency={currency} />
          </TableCell>
          <TableCell className="text-right">
            {sumAmounts(section, section.side, currency).left}
          </TableCell>
        </TableRow>
      </TableFooter>
    </Table>
  );
}

/** The plan (with its fixed and manual parts when shown), execution and what is left, as on a phone card. */
function AmountList({
  amounts,
  executed,
  showFixed,
}: {
  amounts: RowAmounts;
  executed: ReactNode;
  showFixed: boolean;
}) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      {showFixed && (
        <>
          <dt className="text-muted-foreground">
            <Term term="plannedFixed">{budgetTexts.plannedFixed}</Term>
          </dt>
          <dd className="text-right">{amounts.fixed}</dd>
          <dt className="text-muted-foreground">
            <Term term="plannedManual">{budgetTexts.plannedManual}</Term>
          </dt>
          <dd className="text-right">{amounts.manual}</dd>
        </>
      )}
      <dt className="text-muted-foreground">{budgetTexts.plan}</dt>
      <dd className="text-right">{amounts.planned}</dd>
      <dt className="text-muted-foreground">
        <Term term="budgetExecution">{budgetTexts.executed}</Term>
      </dt>
      <dd className="text-right">{executed}</dd>
      <dt className="text-muted-foreground">
        <Term term="budgetLeft">{budgetTexts.left}</Term>
      </dt>
      <dd className="text-right">{amounts.left}</dd>
    </dl>
  );
}

function SectionCards({
  section,
  currency,
  showFixed,
  idBase,
}: {
  section: BudgetSection;
  currency: string;
  showFixed: boolean;
  /** Unique to the section on the page, for the IDs of its lists. */
  idBase: string;
}) {
  return (
    <div className="flex flex-col md:hidden">
      {section.groups.map((group) => {
        const sole = isSoleRow(group);
        const foldKey = rootFoldKey(group.rootCategoryId);
        const rowsId = groupRowsId(idBase, section.side, "karty", group);
        const list = (
          <ul
            aria-label={group.rootName ?? budgetTexts.unknownCategory}
            className="flex flex-col divide-y"
          >
            {group.rows.map((row) => (
              <li
                key={`${row.line.categoryId}-${row.line.labelKey ?? ""}`}
                className="flex flex-col gap-2 px-4 py-3"
              >
                <span className={cn("fbo-label", sole && "font-medium")}>
                  {rowName(row, group)}
                </span>
                <RowMarks row={row} />
                <FixedOccurrenceList line={row.line} currency={currency} />
                <AmountList
                  amounts={rowAmounts(row, currency)}
                  executed={<PlainAmount amountMinor={row.line.executed} currency={currency} />}
                  showFixed={showFixed}
                />
              </li>
            ))}
          </ul>
        );
        return (
          <div key={group.rootCategoryId} className="flex flex-col border-t first:border-t-0">
            {sole ? (
              list
            ) : (
              <>
                <div className="flex flex-col gap-2 bg-muted/50 px-4 py-3">
                  <h3 className="font-medium">
                    <FoldNameToggle
                      foldKey={foldKey}
                      name={group.rootName ?? budgetTexts.unknownCategory}
                      controls={rowsId}
                    />
                  </h3>
                  <AmountList
                    amounts={sumAmounts(group, section.side, currency)}
                    executed={<PlainAmount amountMinor={group.executed} currency={currency} />}
                    showFixed={showFixed}
                  />
                </div>
                <FoldRegion foldKey={foldKey} id={rowsId}>
                  {list}
                </FoldRegion>
              </>
            )}
          </div>
        );
      })}
      <div className="flex flex-col gap-2 border-t bg-muted/50 px-4 py-3 font-medium">
        <span>{budgetTexts.total}</span>
        <AmountList
          amounts={sumAmounts(section, section.side, currency)}
          executed={<PlainAmount amountMinor={section.executed} currency={currency} />}
          showFixed={showFixed}
        />
      </div>
    </div>
  );
}

/** A section of the plan: its title, then the table or the cards of its groups. */
export function BudgetSectionCard({
  section,
  currency,
  showFixed = false,
}: {
  section: BudgetSection;
  currency: string;
  /** Whether the plan is also shown in its fixed and manual parts. */
  showFixed?: boolean;
}) {
  const titleId = `budzet-${section.side}`;
  // The kitchen sink shows several budgets of one made-up tree on a page.
  const idBase = useId();
  return (
    <Card role="region" aria-labelledby={titleId} className="gap-0 pb-0">
      <CardHeader className="border-b">
        <CardTitle>
          <h2 id={titleId}>{budgetSectionNames[section.side]}</h2>
        </CardTitle>
      </CardHeader>
      {section.groups.length === 0 ? (
        <CardContent className="py-4 text-muted-foreground">{budgetTexts.noLines}</CardContent>
      ) : (
        <>
          <SectionTable
            section={section}
            currency={currency}
            showFixed={showFixed}
            idBase={idBase}
          />
          <SectionCards
            section={section}
            currency={currency}
            showFixed={showFixed}
            idBase={idBase}
          />
        </>
      )}
    </Card>
  );
}

/** The items whose category can no longer be planned as they are, each with its reason. */
export function BudgetToFix({
  rows,
  currency,
}: {
  rows: readonly BudgetFixRow[];
  currency: string;
}) {
  if (rows.length === 0) {
    return null;
  }
  return (
    <Card role="region" aria-labelledby="budzet-do-poprawy" className="gap-0 pb-0">
      <CardHeader className="border-b">
        <CardTitle>
          <h2 id="budzet-do-poprawy">
            <Term term="budgetItemToFix">{budgetTexts.toFixTitle}</Term>
          </h2>
        </CardTitle>
        <CardDescription>{budgetTexts.toFixDescription}</CardDescription>
      </CardHeader>
      <ul aria-label={budgetTexts.toFixTitle} className="flex flex-col divide-y">
        {rows.map(({ line, problem, categoryPath }) => (
          <li
            key={`${line.categoryId}-${line.labelKey ?? ""}`}
            className="flex flex-col gap-2 px-4 py-3 md:px-5"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <span className="fbo-label font-medium">
                {categoryPath ?? budgetTexts.unknownCategory}
                {line.label !== null && ` · ${line.label}`}
              </span>
              <span className="text-sm text-muted-foreground">
                {budgetTexts.plan}:{" "}
                <PlainAmount
                  amountMinor={line.plannedManual + line.plannedFixed}
                  currency={currency}
                />
              </span>
            </div>
            <FixedOccurrenceList line={line} currency={currency} />
            <p className="flex items-start gap-2 text-sm text-warning-foreground">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {budgetItemProblemTexts[problem]}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}
