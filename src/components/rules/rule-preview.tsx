// The preview of a rule under its form: how many transactions the rule would
// match, by state and by target, and the newest of them (a table on wide
// screens, cards on a phone), or that it matches none. For a rule made from a
// transaction it says first how many others it would cover, and warns when
// some of them are approved with another target. Takes the preview as a prop
// and reads nothing, so the kitchen sink can show it with made-up data.

import { TriangleAlert } from "lucide-react";

import { Amount } from "@/components/amount";
import { DateText } from "@/components/date-text";
import { StateBadge } from "@/components/transactions/badges";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Term } from "@/components/ui/term";
import { ruleFromTransactionTexts, rulePreviewTexts, type TermKey } from "@/i18n/pl";
import type { PreviewSampleItem, RulePreview } from "@/lib/rules/preview";

/** The current category of a matched transaction: its path and label, a split, or none. */
function currentCategory(item: PreviewSampleItem): string {
  if (item.category !== null) {
    const { path, label } = item.category;
    return label === null ? path : `${path} (${label})`;
  }
  return item.parts > 1 ? rulePreviewTexts.split(item.parts) : rulePreviewTexts.noCategory;
}

function CountField({ name, term, value }: { name: string; term?: TermKey; value: number }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-sm text-muted-foreground">
        {term === undefined ? name : <Term term={term}>{name}</Term>}
      </dt>
      <dd className="font-heading text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function SampleTable({ items }: { items: readonly PreviewSampleItem[] }) {
  return (
    <Table className="hidden md:table">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col" className="text-right">
            {rulePreviewTexts.columns.date}
          </TableHead>
          <TableHead scope="col">{rulePreviewTexts.columns.description}</TableHead>
          <TableHead scope="col" className="text-right">
            {rulePreviewTexts.columns.amount}
          </TableHead>
          <TableHead scope="col">{rulePreviewTexts.columns.state}</TableHead>
          <TableHead scope="col">{rulePreviewTexts.columns.category}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <TableRow key={item.id}>
            <TableCell className="text-right">
              <DateText value={item.bookingDate} />
            </TableCell>
            <TableCell className="fbo-label min-w-48">
              {item.description ?? rulePreviewTexts.noDescription}
            </TableCell>
            <TableCell className="text-right">
              <Amount amountMinor={BigInt(item.amountMinor)} currency={item.currency} />
            </TableCell>
            <TableCell>
              <StateBadge state={item.state} />
            </TableCell>
            <TableCell className="fbo-label">{currentCategory(item)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function SampleCards({ items }: { items: readonly PreviewSampleItem[] }) {
  return (
    <ul aria-label={rulePreviewTexts.sample(items.length)} className="divide-y md:hidden">
      {items.map((item) => (
        <li key={item.id} className="flex flex-col gap-3 py-4">
          <div className="flex items-center justify-between gap-4">
            <DateText value={item.bookingDate} className="text-sm text-muted-foreground" />
            <Amount amountMinor={BigInt(item.amountMinor)} currency={item.currency} />
          </div>
          <span className="fbo-label">
            {item.description ?? rulePreviewTexts.noDescription}
          </span>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">{rulePreviewTexts.columns.category}</dt>
            <dd className="fbo-label">{currentCategory(item)}</dd>
            <dt className="text-muted-foreground">{rulePreviewTexts.columns.state}</dt>
            <dd>
              <StateBadge state={item.state} />
            </dd>
          </dl>
        </li>
      ))}
    </ul>
  );
}

/** What the rule of the form would match; nothing was written. */
export function RulePreviewView({ preview }: { preview: RulePreview }) {
  const approved =
    preview.approvedSameTarget === null
      ? [{ name: rulePreviewTexts.approved, value: preview.approvedOtherTarget }]
      : [
          { name: rulePreviewTexts.approvedSameTarget, value: preview.approvedSameTarget },
          { name: rulePreviewTexts.approvedOtherTarget, value: preview.approvedOtherTarget },
        ];
  return (
    <section aria-label={rulePreviewTexts.title} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="font-heading text-base font-semibold">
          {/* The whole heading is the term, so it stays the name of the heading. */}
          <Term term="rulePreviewMatches">{rulePreviewTexts.matched(preview.matched)}</Term>
        </h2>
        <p className="text-sm text-muted-foreground">{rulePreviewTexts.note}</p>
      </div>
      {preview.others !== null && (
        <div className="flex flex-col gap-3">
          <p className="text-sm font-medium">
            {ruleFromTransactionTexts.others(preview.others.matched, preview.others.unclassified)}
          </p>
          {preview.others.approvedOtherTarget > 0 && (
            <div className="flex items-start gap-2 rounded-lg bg-warning px-4 py-3 text-sm text-warning-foreground">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <div className="flex flex-col gap-1">
                <p className="font-medium">
                  {ruleFromTransactionTexts.otherTarget(preview.others.approvedOtherTarget)}
                </p>
                <p>{ruleFromTransactionTexts.otherTargetNote}</p>
              </div>
            </div>
          )}
        </div>
      )}
      {preview.matched === 0 ? (
        <div className="flex flex-col gap-1 rounded-lg bg-muted px-4 py-3">
          <p className="text-sm font-medium">{rulePreviewTexts.none}</p>
          <p className="text-sm text-muted-foreground">{rulePreviewTexts.noneNote}</p>
        </div>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-4 rounded-lg bg-muted px-4 py-3 md:grid-cols-4">
            <CountField name={rulePreviewTexts.unclassified} value={preview.unclassified} />
            <CountField
              name={rulePreviewTexts.needsReview}
              term="rulePreviewToCheck"
              value={preview.needsReview}
            />
            {approved.map((count) => (
              <CountField key={count.name} name={count.name} value={count.value} />
            ))}
          </dl>
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">{rulePreviewTexts.sample(preview.sample.length)}</h3>
            <SampleTable items={preview.sample} />
            <SampleCards items={preview.sample} />
          </div>
        </>
      )}
    </section>
  );
}
