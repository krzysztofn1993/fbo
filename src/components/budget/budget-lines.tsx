// The sections of the budget page: "Wpływy" and "Wydatki", each a group per
// root category with its sums, a row per category and label with the plan,
// the execution and what is left, and the total of the section; and the
// group "Do poprawy" of the items whose category can no longer be planned as
// they are. A table from `md`, cards on a phone. Takes the grouped lines
// (`budgetSections`) as props and reads nothing, so the kitchen sink can show
// it with made-up numbers.

import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { Amount } from "@/components/amount";
import { Badge } from "@/components/ui/badge";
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
import {
  budgetItemProblemTexts,
  budgetPlanningMethodText,
  budgetSectionNames,
  budgetTexts,
  categoryMatrixDirectRowName,
  reportingClassNames,
} from "@/i18n/pl";
import type {
  BudgetFixRow,
  BudgetGroup,
  BudgetRow,
  BudgetSection,
} from "@/lib/budget/budget-groups";

/** The name of a row in its group: the subcategory, the label, or the root itself. */
function rowName(row: BudgetRow, group: BudgetGroup): string {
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
  return group.rows.length === 1
    ? (group.rootName ?? budgetTexts.unknownCategory)
    : categoryMatrixDirectRowName;
}

/** The group is one row: a root without subcategories or labels. */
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
      {row.outsidePlan && <Badge variant="secondary">{budgetTexts.outsidePlan}</Badge>}
      {row.overrun && (
        <Badge variant="warning">
          <TriangleAlert aria-hidden="true" />
          {budgetTexts.overrun}
        </Badge>
      )}
      {item !== null && item.reportingClass !== "standard" && (
        <Badge variant="outline">{reportingClassNames[item.reportingClass]}</Badge>
      )}
      {method !== null && <span className="text-xs text-muted-foreground">{method}</span>}
    </span>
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

/** The planned and the left amount of a row; a dash outside the plan. */
function rowAmounts(row: BudgetRow, currency: string): { planned: ReactNode; left: ReactNode } {
  if (row.outsidePlan) {
    return { planned: <NoAmount />, left: <NoAmount /> };
  }
  return {
    planned: <PlainAmount amountMinor={row.line.plannedManual} currency={currency} />,
    left: <LeftAmount amountMinor={row.left} currency={currency} overrun={row.overrun} />,
  };
}

/** An expense group or section left below zero. */
function overspent(side: BudgetSection["side"], left: bigint): boolean {
  return side === "expense" && left < 0n;
}

function SectionTable({ section, currency }: { section: BudgetSection; currency: string }) {
  return (
    <Table className="hidden md:table">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col">{budgetTexts.category}</TableHead>
          <TableHead scope="col" className="w-36 text-right">
            {budgetTexts.plan}
          </TableHead>
          <TableHead scope="col" className="w-36 text-right">
            {budgetTexts.executed}
          </TableHead>
          <TableHead scope="col" className="w-36 text-right">
            {budgetTexts.left}
          </TableHead>
        </TableRow>
      </TableHeader>
      {section.groups.map((group) => {
        const sole = isSoleRow(group);
        return (
          <TableBody key={group.rootCategoryId} className="border-b last:border-b-0">
            {!sole && (
              <TableRow className="bg-muted/50 hover:bg-muted/50">
                <TableHead
                  scope="rowgroup"
                  className="font-medium whitespace-normal text-foreground"
                >
                  <span className="fbo-label">{group.rootName ?? budgetTexts.unknownCategory}</span>
                </TableHead>
                <TableCell className="text-right font-medium">
                  <PlainAmount amountMinor={group.planned} currency={currency} />
                </TableCell>
                <TableCell className="text-right font-medium">
                  <PlainAmount amountMinor={group.executed} currency={currency} />
                </TableCell>
                <TableCell className="text-right font-medium">
                  <LeftAmount
                    amountMinor={group.left}
                    currency={currency}
                    overrun={overspent(section.side, group.left)}
                  />
                </TableCell>
              </TableRow>
            )}
            {group.rows.map((row) => {
              const { planned, left } = rowAmounts(row, currency);
              return (
                <TableRow key={`${row.line.categoryId}-${row.line.labelKey ?? ""}`}>
                  <TableHead
                    scope="row"
                    className={cn(
                      "py-2.5 whitespace-normal text-foreground",
                      sole ? "font-medium" : "pl-8 font-normal",
                    )}
                  >
                    <span className="flex flex-col gap-1">
                      <span className="fbo-label">{rowName(row, group)}</span>
                      <RowMarks row={row} />
                    </span>
                  </TableHead>
                  <TableCell className="text-right">{planned}</TableCell>
                  <TableCell className="text-right">
                    <PlainAmount amountMinor={row.line.executed} currency={currency} />
                  </TableCell>
                  <TableCell className="text-right">{left}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        );
      })}
      <TableFooter>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="row" className="text-foreground">
            {budgetTexts.total}
          </TableHead>
          <TableCell className="text-right">
            <PlainAmount amountMinor={section.planned} currency={currency} />
          </TableCell>
          <TableCell className="text-right">
            <PlainAmount amountMinor={section.executed} currency={currency} />
          </TableCell>
          <TableCell className="text-right">
            <LeftAmount
              amountMinor={section.left}
              currency={currency}
              overrun={overspent(section.side, section.left)}
            />
          </TableCell>
        </TableRow>
      </TableFooter>
    </Table>
  );
}

/** Plan, execution and what is left, one under another, as on a phone card. */
function AmountList({
  planned,
  executed,
  left,
}: {
  planned: ReactNode;
  executed: ReactNode;
  left: ReactNode;
}) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      <dt className="text-muted-foreground">{budgetTexts.plan}</dt>
      <dd className="text-right">{planned}</dd>
      <dt className="text-muted-foreground">{budgetTexts.executed}</dt>
      <dd className="text-right">{executed}</dd>
      <dt className="text-muted-foreground">{budgetTexts.left}</dt>
      <dd className="text-right">{left}</dd>
    </dl>
  );
}

function SectionCards({ section, currency }: { section: BudgetSection; currency: string }) {
  return (
    <div className="flex flex-col md:hidden">
      {section.groups.map((group) => {
        const sole = isSoleRow(group);
        return (
          <div key={group.rootCategoryId} className="flex flex-col border-t first:border-t-0">
            {!sole && (
              <div className="flex flex-col gap-2 bg-muted/50 px-4 py-3">
                <h3 className="fbo-label font-medium">
                  {group.rootName ?? budgetTexts.unknownCategory}
                </h3>
                <AmountList
                  planned={<PlainAmount amountMinor={group.planned} currency={currency} />}
                  executed={<PlainAmount amountMinor={group.executed} currency={currency} />}
                  left={
                    <LeftAmount
                      amountMinor={group.left}
                      currency={currency}
                      overrun={overspent(section.side, group.left)}
                    />
                  }
                />
              </div>
            )}
            <ul
              aria-label={group.rootName ?? budgetTexts.unknownCategory}
              className="flex flex-col divide-y"
            >
              {group.rows.map((row) => {
                const { planned, left } = rowAmounts(row, currency);
                return (
                  <li
                    key={`${row.line.categoryId}-${row.line.labelKey ?? ""}`}
                    className="flex flex-col gap-2 px-4 py-3"
                  >
                    <span className={cn("fbo-label", sole && "font-medium")}>
                      {rowName(row, group)}
                    </span>
                    <RowMarks row={row} />
                    <AmountList
                      planned={planned}
                      executed={<PlainAmount amountMinor={row.line.executed} currency={currency} />}
                      left={left}
                    />
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      <div className="flex flex-col gap-2 border-t bg-muted/50 px-4 py-3 font-medium">
        <span>{budgetTexts.total}</span>
        <AmountList
          planned={<PlainAmount amountMinor={section.planned} currency={currency} />}
          executed={<PlainAmount amountMinor={section.executed} currency={currency} />}
          left={
            <LeftAmount
              amountMinor={section.left}
              currency={currency}
              overrun={overspent(section.side, section.left)}
            />
          }
        />
      </div>
    </div>
  );
}

/** A section of the plan: its title, then the table or the cards of its groups. */
export function BudgetSectionCard({
  section,
  currency,
}: {
  section: BudgetSection;
  currency: string;
}) {
  const titleId = `budzet-${section.side}`;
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
          <SectionTable section={section} currency={currency} />
          <SectionCards section={section} currency={currency} />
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
          <h2 id="budzet-do-poprawy">{budgetTexts.toFixTitle}</h2>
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
                <PlainAmount amountMinor={line.plannedManual} currency={currency} />
              </span>
            </div>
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
