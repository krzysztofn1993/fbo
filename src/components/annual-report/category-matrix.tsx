"use client";

// A category matrix of the annual report, of expense or of income: a row for
// each root category with its twelve months and the sum of the year, and a
// row of the column totals, which are the expense (income) of the months in
// the table above. A root with subcategories or labels unfolds into them,
// one at a time or all at once; what is unfolded lives only in the page. Each
// amount that is not zero leads to the approved transactions behind it, in
// the same currency and view. A client component only for the folding; it
// takes the data as props and reads nothing, so the kitchen sink can show it
// with made-up numbers.

import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useId, useState } from "react";

import { cn } from "@/lib/utils";

import { Amount } from "@/components/amount";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Term } from "@/components/ui/term";
import { categoryMatrixDirectRowName, categoryMatrixTexts, UNLABELED_PART_LABEL } from "@/i18n/pl";
import { labelKey } from "@/lib/catalog/labels";
import { formatMonthOnlyName } from "@/lib/dates/format";
import type { CategoryId } from "@/lib/ids";
import type {
  CategoryMatrix,
  CategoryMatrixChildRow,
  CategoryMatrixRow,
} from "@/lib/reporting/category-matrix";
import { type Month, monthLastDay, type Year } from "@/lib/reporting/month";
import type { ReportingView } from "@/lib/reporting/month-totals";
import { transactionsHref } from "@/lib/transactions/filters";

/** What a month still to come shows, as in the table of the months. */
const NO_VALUE = "—";

// The first column stays in view while the table scrolls sideways on a phone.
const STICKY = "sticky left-0 z-10 bg-card";

/** The selection of the report, which every link of a cell keeps. */
export type MatrixLinkBase = { year: Year; currency: string; view: ReportingView };

/** The records a cell of a row filters the list by. */
type RowFilter = { category: CategoryId; label?: string };

/** The list of the approved transactions of a cell: a month, or the year with `month` null. */
function cellHref(base: MatrixLinkBase, filter: RowFilter, month: Month | null): string {
  return transactionsHref({
    from: month === null ? `${base.year}-01-01` : `${month}-01`,
    to: month === null ? `${base.year}-12-31` : monthLastDay(month),
    currency: base.currency,
    scope: base.view,
    category: filter.category,
    label: filter.label,
    state: "approved",
  });
}

/**
 * The name of a row under a root: its subcategory, its label, or the parts
 * booked on the root itself; the last and the label of the parts that had
 * none when the category became labeled are terms with their explanation.
 */
function childName(row: CategoryMatrixChildRow): ReactNode {
  switch (row.kind) {
    case "subcategory":
      return row.name;
    case "label":
      return labelKey(row.label) === labelKey(UNLABELED_PART_LABEL) ? (
        <Term term="noLabel">{row.label}</Term>
      ) : (
        row.label
      );
    case "direct":
      return <Term term="directInCategory">{categoryMatrixDirectRowName}</Term>;
  }
}

/** A subcategory and the direct row filter by their category, a label by its root and itself. */
function childFilter(row: CategoryMatrixChildRow): RowFilter {
  return row.kind === "label"
    ? { category: row.categoryId, label: row.label }
    : { category: row.categoryId };
}

/**
 * One amount. Shown in the text colour whatever its sign: a cell below zero
 * (a refund in an expense category) is correct, not an error.
 */
function AmountCell({
  amount,
  currency,
  href,
  future = false,
}: {
  amount: bigint;
  currency: string;
  /** The list behind the amount; null for none (a total of the columns). */
  href: string | null;
  future?: boolean;
}) {
  return (
    <TableCell className="px-2 text-right">
      {future ? (
        <span className="text-muted-foreground">{NO_VALUE}</span>
      ) : amount === 0n ? (
        <Amount amountMinor={amount} currency={currency} className="text-muted-foreground" />
      ) : href === null ? (
        <Amount amountMinor={amount} currency={currency} className="text-foreground" />
      ) : (
        <Link href={href} className="underline-offset-3 hover:underline">
          <Amount amountMinor={amount} currency={currency} className="text-foreground" />
        </Link>
      )}
    </TableCell>
  );
}

function RowCells({
  cells,
  total,
  matrix,
  linkBase,
  futureMonths,
  filter,
}: {
  cells: readonly bigint[];
  total: bigint;
  matrix: CategoryMatrix;
  linkBase: MatrixLinkBase;
  futureMonths: ReadonlySet<Month>;
  /** What the amounts lead to; null for the totals of the columns. */
  filter: RowFilter | null;
}) {
  return (
    <>
      {matrix.months.map((month, index) => (
        <AmountCell
          key={month}
          amount={cells[index]}
          currency={linkBase.currency}
          href={filter === null ? null : cellHref(linkBase, filter, month)}
          future={futureMonths.has(month)}
        />
      ))}
      <AmountCell
        amount={total}
        currency={linkBase.currency}
        href={filter === null ? null : cellHref(linkBase, filter, null)}
      />
    </>
  );
}

function RootRows({
  row,
  expanded,
  onToggle,
  idPrefix,
  ...cellProps
}: {
  row: CategoryMatrixRow;
  expanded: boolean;
  onToggle: () => void;
  idPrefix: string;
  matrix: CategoryMatrix;
  linkBase: MatrixLinkBase;
  futureMonths: ReadonlySet<Month>;
}) {
  const childIds = row.children.map((_, index) => `${idPrefix}-${row.categoryId}-${index}`);
  const Icon = expanded ? ChevronDown : ChevronRight;
  return (
    <>
      <TableRow className="hover:bg-transparent has-aria-expanded:bg-transparent">
        <TableHead scope="row" className={cn(STICKY, "min-w-44 text-foreground")}>
          {row.children.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              aria-expanded={expanded}
              aria-controls={childIds.join(" ")}
              onClick={onToggle}
              // The row says it is unfolded by the rows below it, not by a fill.
              className="-ml-2 h-auto min-h-11 justify-start px-2 py-1 text-left whitespace-normal aria-expanded:bg-transparent aria-expanded:hover:bg-muted md:h-auto md:min-h-10"
            >
              <Icon aria-hidden="true" data-icon="inline-start" />
              <span className="fbo-label fbo-label-words">{row.name}</span>
            </Button>
          ) : (
            <span className="fbo-label fbo-label-words block pl-7">{row.name}</span>
          )}
        </TableHead>
        <RowCells
          cells={row.cells}
          total={row.total}
          filter={{ category: row.categoryId }}
          {...cellProps}
        />
      </TableRow>
      {row.children.map((child, index) => (
        <TableRow
          key={childIds[index]}
          id={childIds[index]}
          hidden={!expanded}
          className="hover:bg-transparent"
        >
          <TableHead scope="row" className={cn(STICKY, "pl-14 font-normal text-muted-foreground")}>
            <span className="fbo-label fbo-label-words block">{childName(child)}</span>
          </TableHead>
          <RowCells
            cells={child.cells}
            total={child.total}
            filter={childFilter(child)}
            {...cellProps}
          />
        </TableRow>
      ))}
    </>
  );
}

export type CategoryMatrixViewProps = {
  matrix: CategoryMatrix;
  title: string;
  linkBase: MatrixLinkBase;
  /** The months after the current month: their cells show a dash. */
  futureMonths?: readonly Month[];
  /** Every root starts unfolded; for the kitchen sink. */
  defaultExpanded?: boolean;
};

export function CategoryMatrixView({
  matrix,
  title,
  linkBase,
  futureMonths = [],
  defaultExpanded = false,
}: CategoryMatrixViewProps) {
  const idPrefix = useId();
  const titleId = `${idPrefix}-title`;
  const unfolding = matrix.rows
    .filter((row) => row.children.length > 0)
    .map((row) => row.categoryId);
  const [expanded, setExpanded] = useState<ReadonlySet<CategoryId>>(
    () => new Set(defaultExpanded ? unfolding : []),
  );
  const allExpanded = unfolding.every((id) => expanded.has(id));
  const future = new Set(futureMonths);

  function toggle(id: CategoryId) {
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });
  }

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id={titleId} className="font-heading text-lg font-medium">
          {title}
        </h3>
        {unfolding.length > 0 && (
          <Button
            type="button"
            variant="outline"
            onClick={() => setExpanded(new Set(allExpanded ? [] : unfolding))}
          >
            {allExpanded ? (
              <ChevronsDownUp aria-hidden="true" data-icon="inline-start" />
            ) : (
              <ChevronsUpDown aria-hidden="true" data-icon="inline-start" />
            )}
            {allExpanded ? "Zwiń wszystkie" : "Rozwiń wszystkie"}
          </Button>
        )}
      </div>

      {matrix.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{categoryMatrixTexts[matrix.side].empty}</p>
      ) : (
        <Card className="gap-0 py-0">
          <Table aria-labelledby={titleId}>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead scope="col" className={cn(STICKY, "h-auto py-2 align-bottom")}>
                  Kategoria
                </TableHead>
                {matrix.months.map((month) => (
                  <TableHead
                    key={month}
                    scope="col"
                    className="h-auto px-2 py-2 text-right align-bottom"
                  >
                    {formatMonthOnlyName(month)}
                  </TableHead>
                ))}
                <TableHead scope="col" className="h-auto px-2 py-2 text-right align-bottom">
                  Suma
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {matrix.rows.map((row) => (
                <RootRows
                  key={row.categoryId}
                  row={row}
                  expanded={expanded.has(row.categoryId)}
                  onToggle={() => toggle(row.categoryId)}
                  idPrefix={idPrefix}
                  matrix={matrix}
                  linkBase={linkBase}
                  futureMonths={future}
                />
              ))}
            </TableBody>
            <TableFooter className="bg-card">
              <TableRow className="hover:bg-transparent">
                <TableHead scope="row" className={cn(STICKY, "text-foreground")}>
                  Razem
                </TableHead>
                <RowCells
                  cells={matrix.columnTotals}
                  total={matrix.grandTotal}
                  matrix={matrix}
                  linkBase={linkBase}
                  futureMonths={future}
                  filter={null}
                />
              </TableRow>
            </TableFooter>
          </Table>
        </Card>
      )}
    </section>
  );
}
