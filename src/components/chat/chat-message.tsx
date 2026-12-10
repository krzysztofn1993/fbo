// One question of the conversation with its answer: the question at once, the
// step the answer is at (in a polite live region, with a spinner) until it
// ends, the answer as plain text with its line breaks (links in it are not
// clickable), the card of each proposal it stored with the link to it, the
// problem that ended it, a warning when amounts of a done answer are not in
// its results (`amountMismatches` of the turn), and "Jak policzono" with the
// queries and totals it was counted from.

import { TriangleAlert } from "lucide-react";

import { Amount } from "@/components/amount";
import { Spinner } from "@/components/form-field";
import { Card, CardContent } from "@/components/ui/card";
import { chatProgressText, chatTexts } from "@/i18n/pl";
import type { AnswerAmount } from "@/lib/chat/answer-check";
import type { ChatTurn } from "@/lib/chat/conversation";

import { ChatProblem } from "./chat-states";
import { ProposalCard } from "./proposal-card";
import { QueryEvidence } from "./query-evidence";

/**
 * The amounts of an answer that are not in its results. A plain text block
 * next to the answer, no live region: it appears once, with the end of the
 * answer.
 */
function AmountMismatchWarning({ amounts }: { amounts: readonly AnswerAmount[] }) {
  return (
    <p className="flex items-start gap-2 rounded-lg bg-warning px-3 py-2 text-sm text-warning-foreground">
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>
        {chatTexts.amountMismatch}{" "}
        {amounts.map((amount, index) => (
          <span key={`${amount.currency}-${amount.amountMinor}`}>
            {index > 0 && ", "}
            <Amount
              amountMinor={amount.amountMinor}
              currency={amount.currency}
              className="text-warning-foreground"
            />
          </span>
        ))}
        {" — "}
        {chatTexts.amountMismatchHint}
      </span>
    </p>
  );
}

export function ChatMessage({
  turn,
  evidenceOpen = false,
  sqlOpen = false,
}: {
  turn: ChatTurn;
  /** Unfolds "Jak policzono" at first, for the kitchen sink. */
  evidenceOpen?: boolean;
  /** Unfolds the SQL of every query at first, for the kitchen sink. */
  sqlOpen?: boolean;
}) {
  const pending = turn.status === "pending";
  return (
    <li className="flex min-w-0 flex-col gap-3">
      <div className="flex justify-end">
        <p className="max-w-prose rounded-xl bg-muted px-4 py-3 whitespace-pre-wrap break-words">
          {turn.question}
        </p>
      </div>
      <Card aria-busy={pending}>
        <CardContent className="flex min-w-0 flex-col gap-4">
          {turn.answer !== "" && (
            <p className="whitespace-pre-wrap break-words">{turn.answer}</p>
          )}
          {turn.status === "done" && turn.amountMismatches.length > 0 && (
            <AmountMismatchWarning amounts={turn.amountMismatches} />
          )}
          {turn.proposals.map((proposal) => (
            <ProposalCard key={proposal.id} proposal={proposal} />
          ))}
          <p
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 text-sm text-muted-foreground empty:hidden [&_svg]:size-4"
          >
            {pending && (
              <>
                <Spinner />
                {chatProgressText(turn.progress)}
              </>
            )}
          </p>
          {turn.problem !== undefined && <ChatProblem problem={turn.problem} />}
          <QueryEvidence evidence={turn.evidence} defaultOpen={evidenceOpen} sqlOpen={sqlOpen} />
        </CardContent>
      </Card>
    </li>
  );
}
