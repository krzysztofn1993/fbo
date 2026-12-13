// The conversation of the chat page as the browser tab keeps it (it is never
// stored): each question with what its answer has brought so far. The page
// starts a turn when a question is sent, applies each event of the stream to
// it, and sends the questions and answers of the finished turns along with
// the next question, within the limits of `limits.ts`.
//
// Read in the browser and by plain `node` tests, so it imports only packages
// and relative `.ts` paths.

import { type AnswerAmount, answerAmountMismatches, textAmounts } from "./answer-check.ts";
import type {
  ChatErrorCode,
  ChatEvent,
  ChatHistoryMessage,
  ChatRequest,
  ChatStepKind,
  ChatTotalsRow,
} from "./events.ts";
import { CHAT_HISTORY_MESSAGE_MAX_LENGTH, CHAT_MAX_HISTORY_MESSAGES } from "./limits.ts";

/** A query of the model with its result or its error, as the page shows it. */
export type ChatQueryEvidence = Omit<Extract<ChatEvent, { type: "query" }>, "type"> & {
  kind: "query";
};

/** The rows of a `month_totals` call. */
export type ChatTotalsEvidence = { kind: "totals"; rows: ChatTotalsRow[] };

/** What an answer was counted from, in the order it came. */
export type ChatEvidence = ChatQueryEvidence | ChatTotalsEvidence;

/** A proposal the chat stored while it answered, shown as a card that leads to it. */
export type ChatProposalSummary = Omit<Extract<ChatEvent, { type: "proposal" }>, "type">;

/**
 * Where a question is while it waits for its answer: sent and not confirmed
 * yet, confirmed, waiting in the queue at `position`, waiting for the model
 * busy with another process, or at a step.
 */
export type ChatProgress =
  | { kind: "sending" }
  | { kind: "accepted" }
  | { kind: "queued"; position: number }
  | { kind: "busy" }
  | { kind: ChatStepKind };

/**
 * Why a turn ended without its whole answer: an error of the chat, the
 * session that expired, or the user who stopped it.
 */
export type ChatTurnProblem = ChatErrorCode | "session-expired" | "aborted";

export type ChatTurn = {
  /** Unique within the tab, for React keys. */
  id: number;
  question: string;
  status: "pending" | "done" | "failed";
  progress: ChatProgress;
  /** The answer text received so far. */
  answer: string;
  evidence: ChatEvidence[];
  /** The proposals stored while answering, in the order they came. */
  proposals: ChatProposalSummary[];
  /**
   * The amounts the model read in the conversation before it answers: those
   * of the question, and of the earlier questions and answers sent with it
   * (`chatHistory`) that passed the check. An answer may repeat them.
   */
  knownAmounts: AnswerAmount[];
  /**
   * The amounts of a done answer that equal no amount of its evidence or of
   * `knownAmounts` (`answerAmountMismatches`); empty until `done` and for a
   * failed turn.
   */
  amountMismatches: AnswerAmount[];
  /** Set when `status` is `failed`. */
  problem?: ChatTurnProblem;
};

/** A question just sent after the turns `earlier` of the conversation. */
export function startTurn(id: number, question: string, earlier: readonly ChatTurn[] = []): ChatTurn {
  return {
    id,
    question,
    status: "pending",
    progress: { kind: "sending" },
    answer: "",
    evidence: [],
    proposals: [],
    knownAmounts: knownAmounts(question, earlier),
    amountMismatches: [],
  };
}

/** The currencies of the results in `evidence`: of the totals rows and of the `currency` column of queries. */
export function evidenceCurrencies(evidence: readonly ChatEvidence[]): Set<string> {
  const currencies = new Set<string>();
  for (const item of evidence) {
    if (item.kind === "totals") {
      item.rows.forEach((row) => currencies.add(row.currency));
    } else {
      const column = item.columns.indexOf("currency");
      if (column >= 0) {
        for (const row of item.rows) {
          const value = row[column];
          if (typeof value === "string") {
            currencies.add(value);
          }
        }
      }
    }
  }
  return currencies;
}

/**
 * The amounts the model reads before it answers `question`: those of the
 * question and of the history sent with it, without the amounts of an
 * earlier answer that failed the check.
 */
function knownAmounts(question: string, earlier: readonly ChatTurn[]): AnswerAmount[] {
  const turns = historyTurns(earlier);
  const currencies = evidenceCurrencies(turns.flatMap((turn) => turn.evidence));
  const known = textAmounts(question, currencies);
  for (const turn of turns) {
    const flagged = new Set(
      turn.amountMismatches.map((amount) => `${amount.currency}\u0000${amount.amountMinor}`),
    );
    known.push(
      ...textAmounts(historyText(turn.question), currencies),
      ...textAmounts(historyText(turn.answer.trim()), currencies).filter(
        (amount) => !flagged.has(`${amount.currency}\u0000${amount.amountMinor}`),
      ),
    );
  }
  return known;
}

/** The turn after one event of its stream; a finished turn takes no more events. */
export function applyChatEvent(turn: ChatTurn, event: ChatEvent): ChatTurn {
  if (turn.status !== "pending") {
    return turn;
  }
  switch (event.type) {
    case "accepted":
      return { ...turn, progress: { kind: "accepted" } };
    case "queued":
      return { ...turn, progress: { kind: "queued", position: event.position } };
    case "busy":
      return { ...turn, progress: { kind: "busy" } };
    case "step":
      return { ...turn, progress: { kind: event.kind } };
    case "query": {
      const query: ChatQueryEvidence = {
        kind: "query",
        sql: event.sql,
        columns: event.columns,
        rows: event.rows,
        rowCount: event.rowCount,
        truncated: event.truncated,
        ...(event.error === undefined ? {} : { error: event.error }),
      };
      return { ...turn, evidence: [...turn.evidence, query] };
    }
    case "totals":
      return { ...turn, evidence: [...turn.evidence, { kind: "totals", rows: event.rows }] };
    case "proposal": {
      // Its query is in the evidence already; the card leads to the proposal.
      const proposal: ChatProposalSummary = {
        id: event.id,
        categoryPath: event.categoryPath,
        label: event.label,
        itemCount: event.itemCount,
        approvedCount: event.approvedCount,
        skippedSplit: event.skippedSplit,
        skippedUnchanged: event.skippedUnchanged,
      };
      return { ...turn, proposals: [...turn.proposals, proposal] };
    }
    case "text":
      return { ...turn, answer: turn.answer + event.delta };
    case "done":
      return {
        ...turn,
        status: "done",
        amountMismatches: answerAmountMismatches(turn.answer, turn.evidence, turn.knownAmounts),
      };
    case "error":
      return endTurn(turn, event.code);
  }
}

/** The turn ended by `problem`; a turn already finished stays as it is. */
export function endTurn(turn: ChatTurn, problem: ChatTurnProblem): ChatTurn {
  return turn.status === "pending" ? { ...turn, status: "failed", problem } : turn;
}

/** A turn whose stream ended without `done` or an error: the answer is incomplete. */
export function finishTurn(turn: ChatTurn): ChatTurn {
  return endTurn(turn, "failed");
}

/**
 * The earlier questions and answers sent along with the next question: the
 * turns that ended with a whole answer, the newest last, at most
 * `CHAT_MAX_HISTORY_MESSAGES` messages, each cut to the longest allowed.
 */
export function chatHistory(turns: readonly ChatTurn[]): ChatHistoryMessage[] {
  return historyTurns(turns).flatMap((turn): ChatHistoryMessage[] => [
    { role: "user", text: historyText(turn.question) },
    { role: "assistant", text: historyText(turn.answer.trim()) },
  ]);
}

/** The turns `chatHistory` sends: those with a whole answer, the newest last. */
function historyTurns(turns: readonly ChatTurn[]): ChatTurn[] {
  const answered = turns.filter((turn) => turn.status === "done" && turn.answer.trim() !== "");
  // Pairs are dropped whole, so the history still starts with a question.
  const keep = Math.floor(CHAT_MAX_HISTORY_MESSAGES / 2);
  return answered.slice(Math.max(0, answered.length - keep));
}

/** A question or answer as the history sends it. */
function historyText(text: string): string {
  return text.slice(0, CHAT_HISTORY_MESSAGE_MAX_LENGTH);
}

/** The body of a request for `question` after the turns of the conversation. */
export function chatRequest(turns: readonly ChatTurn[], question: string): ChatRequest {
  return { question, history: chatHistory(turns) };
}
