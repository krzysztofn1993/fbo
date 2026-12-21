// "Ostatnie pobrania" of the page of a connection: its last downloads, the
// latest first, each with its start, what started it, how it ended and its
// numbers (what started it and the name of each number as terms), and an
// empty state before the first one. Takes the downloads as props and reads
// nothing, so the kitchen sink shows it with made-up rows.

import { CircleAlert, CircleCheck, History, LoaderCircle, TriangleAlert } from "lucide-react";

import { DateTimeText } from "@/components/date-time-text";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Term, TermBadge, TermSentence } from "@/components/ui/term";
import {
  bankSyncOutcomeNames,
  bankSyncRunListTexts,
  bankSyncRunNumbersParts,
  bankSyncTriggerNames,
} from "@/i18n/pl";
import type { BankSyncRunItem } from "@/lib/banking/queries";

/** How a download ended, as a badge with its icon and name. */
function OutcomeBadge({ outcome }: { outcome: BankSyncRunItem["outcome"] }) {
  switch (outcome) {
    case "succeeded":
      return (
        <TermBadge term="bankSyncOutcome.succeeded" variant="approved">
          <CircleCheck aria-hidden="true" />
          {bankSyncOutcomeNames.succeeded}
        </TermBadge>
      );
    case "running":
      return (
        <TermBadge term="bankSyncOutcome.running" variant="info">
          <LoaderCircle aria-hidden="true" />
          {bankSyncOutcomeNames.running}
        </TermBadge>
      );
    case "rate_limited":
    case "reconnect_required":
      return (
        <TermBadge term={`bankSyncOutcome.${outcome}`} variant="warning">
          <TriangleAlert aria-hidden="true" />
          {bankSyncOutcomeNames[outcome]}
        </TermBadge>
      );
    case "failed":
      return (
        <TermBadge term="bankSyncOutcome.failed" variant="destructive">
          <CircleAlert aria-hidden="true" />
          {bankSyncOutcomeNames.failed}
        </TermBadge>
      );
  }
}

export function SyncRunList({ runs }: { runs: readonly BankSyncRunItem[] }) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-3">
        <History aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
        <CardTitle className="font-heading text-base">
          <h2>{bankSyncRunListTexts.title}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {runs.length === 0 ? (
          <p className="text-sm text-muted-foreground">{bankSyncRunListTexts.empty}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border" aria-label={bankSyncRunListTexts.title}>
            {runs.map((run) => (
              <li
                key={run.id}
                className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-1 py-3 text-sm first:pt-0 last:pb-0"
                data-testid="sync-run"
              >
                <DateTimeText value={run.startedAt} />
                <div className="flex flex-wrap items-center gap-2">
                  <OutcomeBadge outcome={run.outcome} />
                  <Term term={`bankSyncTrigger.${run.trigger}`} className="text-muted-foreground">
                    {bankSyncTriggerNames[run.trigger]}
                  </Term>
                </div>
                <p className="col-start-2 text-muted-foreground">
                  {run.outcome === "succeeded" ? (
                    <TermSentence parts={bankSyncRunNumbersParts(run)} />
                  ) : run.errorCode !== null ? (
                    bankSyncRunListTexts.errorCode(run.errorCode)
                  ) : null}
                </p>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
