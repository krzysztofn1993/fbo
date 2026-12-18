"use client";

// "Jak policzono" under an answer: every query of the model in the order it
// ran, with its result table (Polish column headings from `chatColumnNames`,
// an unknown alias as the model wrote it, in monospace) or its error, then its
// SQL folded behind "Pokaż SQL"; and the rows of the month totals it asked
// for, with a "Razem" row per view and currency for a range of months
// (`totalsRangeSums`). All of it is folded until opened. Amounts of the views
// go through <Amount> and dates through <DateText>, right-aligned under a
// right-aligned heading; a table wider than its box scrolls sideways (on a
// phone) with a hint above it that says so. Amounts keep the colour of the
// text, because the sign of a column of the views does not always mean money
// in or out (an expense is positive).

import { ChevronDown, ChevronUp, MoveHorizontal } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { Amount } from "@/components/amount";
import { DateText } from "@/components/date-text";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Term } from "@/components/ui/term";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { chatColumnNames, chatTexts, reportingViewNames } from "@/i18n/pl";
import { totalsRangeSums } from "@/lib/chat/amounts";
import type {
  ChatEvidence,
  ChatQueryEvidence,
  ChatTotalsEvidence,
} from "@/lib/chat/conversation";
import { type ChatCellValue, chatCell } from "@/lib/chat/evidence";
import { cn } from "@/lib/utils";

function Cell({
  columns,
  row,
  column,
}: {
  columns: readonly string[];
  row: readonly ChatCellValue[];
  column: number;
}) {
  const cell = chatCell(columns, row, column);
  switch (cell.kind) {
    case "amount":
      return (
        <TableCell className="text-right">
          <Amount amountMinor={cell.amountMinor} currency={cell.currency} className="text-foreground" />
        </TableCell>
      );
    case "date":
      return (
        <TableCell>
          <DateText value={cell.value} />
        </TableCell>
      );
    case "empty":
      return <TableCell className="text-muted-foreground">—</TableCell>;
    case "text":
      return <TableCell className="fbo-label-words">{cell.text}</TableCell>;
  }
}

/**
 * The heading of a result column: its Polish name, or the alias as written;
 * right-aligned over a column of amounts, like its cells.
 */
function ColumnHead({ column, amounts }: { column: string; amounts: boolean }) {
  return Object.hasOwn(chatColumnNames, column) ? (
    <TableHead className={cn(amounts && "text-right")}>{chatColumnNames[column]}</TableHead>
  ) : (
    <TableHead className={cn("font-mono text-xs", amounts && "text-right")}>{column}</TableHead>
  );
}

/**
 * A table with a hint above it while it is wider than its box, so a phone
 * user knows the columns off screen are there. Measured in the browser: the
 * hint appears after the first layout and follows every change of size.
 */
function ScrollingTable({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const container = ref.current?.querySelector<HTMLElement>('[data-slot="table-container"]');
    if (container === null || container === undefined) {
      return;
    }
    // Called once at the start of observing, then on every change of size.
    const observer = new ResizeObserver(() =>
      setOverflows(container.scrollWidth > container.clientWidth),
    );
    observer.observe(container);
    if (container.firstElementChild !== null) {
      observer.observe(container.firstElementChild);
    }
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className="flex min-w-0 flex-col gap-1">
      {overflows && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <MoveHorizontal aria-hidden="true" className="size-4 shrink-0" />
          {chatTexts.tableScrolls}
        </p>
      )}
      {children}
    </div>
  );
}

/** The SQL of a query, folded behind its own button. */
function QuerySql({ sql, open }: { sql: string; open: boolean }) {
  return (
    <Collapsible defaultOpen={open} className="flex min-w-0 flex-col gap-2">
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost" className="self-start px-2">
          <ChevronDown
            aria-hidden="true"
            data-icon="inline-start"
            className="group-data-[state=open]/button:hidden"
          />
          <ChevronUp
            aria-hidden="true"
            data-icon="inline-start"
            className="hidden group-data-[state=open]/button:block"
          />
          <span className="group-data-[state=open]/button:hidden">{chatTexts.showSql}</span>
          <span className="hidden group-data-[state=open]/button:inline">{chatTexts.hideSql}</span>
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <pre className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs whitespace-pre-wrap break-words">
          <code>{sql}</code>
        </pre>
      </CollapsibleContent>
    </Collapsible>
  );
}

function QueryBlock({
  query,
  index,
  sqlOpen,
}: {
  query: ChatQueryEvidence;
  index: number;
  sqlOpen: boolean;
}) {
  return (
    <section aria-label={chatTexts.queryName(index)} className="flex min-w-0 flex-col gap-2">
      <h3 className="text-sm font-medium">{chatTexts.queryName(index)}</h3>
      {query.error !== undefined ? (
        <div className="flex flex-col gap-1 text-sm">
          <p className="text-muted-foreground">{chatTexts.queryFailed}</p>
          <p className="font-mono text-xs break-words">{query.error}</p>
        </div>
      ) : query.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{chatTexts.noRows}</p>
      ) : (
        <>
          <ScrollingTable>
            <Table>
              <TableHeader>
                <TableRow>
                  {query.columns.map((column, index) => (
                    <ColumnHead
                      key={index}
                      column={column}
                      amounts={query.rows.some(
                        (row) => chatCell(query.columns, row, index).kind === "amount",
                      )}
                    />
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {query.rows.map((row, rowIndex) => (
                  <TableRow key={rowIndex}>
                    {query.columns.map((_, column) => (
                      <Cell key={column} columns={query.columns} row={row} column={column} />
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollingTable>
          {query.truncated && (
            <p className="text-sm text-muted-foreground">{chatTexts.truncated(query.rowCount)}</p>
          )}
        </>
      )}
      <QuerySql sql={query.sql} open={sqlOpen} />
    </section>
  );
}

function TotalsBlock({ totals }: { totals: ChatTotalsEvidence }) {
  const names = chatTexts.totalsColumns;
  // One "Razem" row per view and currency of a range of more than one month.
  const sums = totalsRangeSums(totals.rows);
  return (
    <section aria-label={chatTexts.totalsName} className="flex min-w-0 flex-col gap-2">
      <h3 className="text-sm font-medium">{chatTexts.totalsName}</h3>
      {totals.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{chatTexts.noRows}</p>
      ) : (
        <ScrollingTable>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{names.month}</TableHead>
                <TableHead>{names.currency}</TableHead>
                <TableHead>
                  <Term term="reportingView">{names.view}</Term>
                </TableHead>
                <TableHead className="text-right">{names.income}</TableHead>
                <TableHead className="text-right">{names.expense}</TableHead>
                <TableHead className="text-right">{names.net}</TableHead>
                <TableHead className="text-right">{names.approved}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {totals.rows.map((row) => (
                <TableRow key={`${row.view}-${row.month}-${row.currency}`}>
                  <TableCell className="whitespace-nowrap">{row.month}</TableCell>
                  <TableCell>{row.currency}</TableCell>
                  <TableCell>{reportingViewNames[row.view]}</TableCell>
                  {[row.income, row.expense, row.net].map((amount, index) => (
                    <TableCell key={index} className="text-right">
                      <Amount
                        amountMinor={BigInt(amount)}
                        currency={row.currency}
                        className="text-foreground"
                      />
                    </TableCell>
                  ))}
                  <TableCell className="text-right whitespace-nowrap">
                    {chatTexts.approvedOf(row.approvedCount, row.transactionCount)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            {sums.length > 0 && (
              <TableFooter>
                {sums.map((sum) => (
                  <TableRow key={`${sum.view}-${sum.currency}`}>
                    <TableCell className="whitespace-nowrap">{chatTexts.totalsRangeRow}</TableCell>
                    <TableCell>{sum.currency}</TableCell>
                    <TableCell>{reportingViewNames[sum.view]}</TableCell>
                    {[sum.income, sum.expense, sum.net].map((amount, index) => (
                      <TableCell key={index} className="text-right">
                        <Amount
                          amountMinor={BigInt(amount)}
                          currency={sum.currency}
                          className="text-foreground"
                        />
                      </TableCell>
                    ))}
                    <TableCell className="text-right whitespace-nowrap">
                      {chatTexts.approvedOf(sum.approvedCount, sum.transactionCount)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableFooter>
            )}
          </Table>
        </ScrollingTable>
      )}
    </section>
  );
}

/** The queries and totals an answer was counted from, folded under "Jak policzono". */
export function QueryEvidence({
  evidence,
  defaultOpen = false,
  sqlOpen = false,
}: {
  evidence: readonly ChatEvidence[];
  defaultOpen?: boolean;
  /** Unfolds the SQL of every query at first, for the kitchen sink. */
  sqlOpen?: boolean;
}) {
  if (evidence.length === 0) {
    return null;
  }
  // The number of each query among the queries, the totals left out.
  const queryNumbers = evidence.reduce<number[]>(
    (numbers, item) => [...numbers, (numbers.at(-1) ?? 0) + (item.kind === "query" ? 1 : 0)],
    [],
  );
  return (
    <Collapsible defaultOpen={defaultOpen} className="flex min-w-0 flex-col gap-3">
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost" className="self-start px-2">
          {/* Swapped, not rotated: a rotation caught mid-way shows a corner. */}
          <ChevronDown
            aria-hidden="true"
            data-icon="inline-start"
            className="group-data-[state=open]/button:hidden"
          />
          <ChevronUp
            aria-hidden="true"
            data-icon="inline-start"
            className="hidden group-data-[state=open]/button:block"
          />
          {chatTexts.howCounted}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="flex min-w-0 flex-col gap-5">
        {evidence.map((item, index) =>
          item.kind === "totals" ? (
            <TotalsBlock key={index} totals={item} />
          ) : (
            <QueryBlock
              key={index}
              query={item}
              index={queryNumbers[index]}
              sqlOpen={sqlOpen}
            />
          ),
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
