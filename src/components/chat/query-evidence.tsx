"use client";

// "Jak policzono" under an answer: every query of the model in the order it
// ran, in monospace, with its result table or its error, and the rows of the
// month totals it asked for, folded until opened. Amounts of the views go
// through <Amount> and dates through <DateText>; the tables scroll sideways on
// a phone. Amounts keep the colour of the text, because the sign of a column
// of the views does not always mean money in or out (an expense is positive).

import { ChevronDown, ChevronUp } from "lucide-react";

import { Amount } from "@/components/amount";
import { DateText } from "@/components/date-text";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { chatTexts, reportingViewNames } from "@/i18n/pl";
import type {
  ChatEvidence,
  ChatQueryEvidence,
  ChatTotalsEvidence,
} from "@/lib/chat/conversation";
import { type ChatCellValue, chatCell } from "@/lib/chat/evidence";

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

function QueryBlock({ query, index }: { query: ChatQueryEvidence; index: number }) {
  return (
    <section aria-label={chatTexts.queryName(index)} className="flex min-w-0 flex-col gap-2">
      <h3 className="text-sm font-medium">{chatTexts.queryName(index)}</h3>
      <pre className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs whitespace-pre-wrap break-words">
        <code>{query.sql}</code>
      </pre>
      {query.error !== undefined ? (
        <div className="flex flex-col gap-1 text-sm">
          <p className="text-muted-foreground">{chatTexts.queryFailed}</p>
          <p className="font-mono text-xs break-words">{query.error}</p>
        </div>
      ) : query.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{chatTexts.noRows}</p>
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                {query.columns.map((column, index) => (
                  <TableHead key={index} className="font-mono text-xs">
                    {column}
                  </TableHead>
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
          {query.truncated && (
            <p className="text-sm text-muted-foreground">{chatTexts.truncated(query.rowCount)}</p>
          )}
        </>
      )}
    </section>
  );
}

function TotalsBlock({ totals }: { totals: ChatTotalsEvidence }) {
  const names = chatTexts.totalsColumns;
  return (
    <section aria-label={chatTexts.totalsName} className="flex min-w-0 flex-col gap-2">
      <h3 className="text-sm font-medium">{chatTexts.totalsName}</h3>
      {totals.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{chatTexts.noRows}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{names.month}</TableHead>
              <TableHead>{names.currency}</TableHead>
              <TableHead>{names.view}</TableHead>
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
        </Table>
      )}
    </section>
  );
}

/** The queries and totals an answer was counted from, folded under "Jak policzono". */
export function QueryEvidence({
  evidence,
  defaultOpen = false,
}: {
  evidence: readonly ChatEvidence[];
  defaultOpen?: boolean;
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
            <QueryBlock key={index} query={item} index={queryNumbers[index]} />
          ),
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
