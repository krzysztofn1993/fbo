// One question of the conversation with its answer: the question at once, the
// step the answer is at (in a polite live region, with a spinner) until it
// ends, the answer as plain text with its line breaks (links in it are not
// clickable), the card of each proposal it stored with the link to it, the
// problem that ended it, and "Jak policzono" with the queries and totals it
// was counted from.

import { Spinner } from "@/components/form-field";
import { Card, CardContent } from "@/components/ui/card";
import { chatProgressText } from "@/i18n/pl";
import type { ChatTurn } from "@/lib/chat/conversation";

import { ChatProblem } from "./chat-states";
import { ProposalCard } from "./proposal-card";
import { QueryEvidence } from "./query-evidence";

export function ChatMessage({
  turn,
  evidenceOpen = false,
}: {
  turn: ChatTurn;
  /** Unfolds "Jak policzono" at first, for the kitchen sink. */
  evidenceOpen?: boolean;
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
          <QueryEvidence evidence={turn.evidence} defaultOpen={evidenceOpen} />
        </CardContent>
      </Card>
    </li>
  );
}
