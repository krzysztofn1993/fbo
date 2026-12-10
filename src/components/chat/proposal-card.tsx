// A proposal the chat stored while it answered, under the answer: its category
// and label, how many transactions it holds and how many of them are approved
// already, the transactions left out as split or as already in that category,
// and the link to its page, where the user approves or rejects it. Nothing
// changes until then. Every text comes from `src/i18n/pl.ts`.

import { ArrowRight, ListChecks } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { proposalCardTexts } from "@/i18n/pl";
import type { ChatProposalSummary } from "@/lib/chat/conversation";

export function ProposalCard({ proposal }: { proposal: ChatProposalSummary }) {
  const texts = proposalCardTexts;
  const notes = [
    proposal.approvedCount > 0 ? texts.approved(proposal.approvedCount) : null,
    proposal.skippedSplit > 0 ? texts.skippedSplit(proposal.skippedSplit) : null,
    proposal.skippedUnchanged > 0 ? texts.skippedUnchanged(proposal.skippedUnchanged) : null,
  ].filter((note) => note !== null);
  return (
    <section
      aria-label={texts.title}
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-muted p-4"
    >
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <ListChecks aria-hidden="true" className="size-4 shrink-0" />
        {texts.title}
      </h3>
      <p className="fbo-label font-medium break-words">
        {proposal.categoryPath}
        {proposal.label !== null && (
          <span className="text-muted-foreground"> · {proposal.label}</span>
        )}
      </p>
      <ul className="flex flex-col gap-1 text-sm">
        <li>{texts.items(proposal.itemCount)}</li>
        {notes.map((note) => (
          <li key={note} className="text-muted-foreground">
            {note}
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">{texts.note}</p>
      <Button asChild className="w-full sm:w-fit">
        <Link href={`/proposals/${proposal.id}`}>
          {texts.link}
          <ArrowRight aria-hidden="true" data-icon="inline-end" />
        </Link>
      </Button>
    </section>
  );
}
