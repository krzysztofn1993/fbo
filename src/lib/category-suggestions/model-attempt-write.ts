// The answer of the model about one transaction, written by the model pass of
// the bank scheduler (`model-pass.ts`, which itself writes nothing): the row
// of `model_suggestion_attempts` with the key of the categories it was offered,
// so the transaction is not asked again while that answer holds (until the
// categories the model would be offered change, when the new answer replaces
// the row; a suggestion still shown, or one the user rejected, keeps it from
// being asked anyway), and the suggestion
// of the model when it gave one, through the one
// write of a candidate of every run (`writeSuggestionCandidate`: the same
// locks, transaction → category → suggestion, and the same decision, with
// the model as the only source evaluated, so it never replaces a suggestion
// of the rules or the history). A suggestion is no decision about data, so
// nothing is appended to the history.
//
// A transaction that changed since the model was asked (parts, another
// version, an answer that holds recorded by another run, a category that no
// longer takes the suggestion) gets neither row: it is left for the next pass, which asks
// again on what it is now. One that got a suggestion of the rules or the
// history meanwhile keeps it, and the answer is still recorded.
//
// Takes the database handle as a parameter and is loaded by plain `node`
// (the scheduler) and the database tests, so it imports only packages and
// relative `.ts` paths.

import { and, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  categorySuggestions,
  modelSuggestionAttempts,
  modelSuggestionOutcome,
  transactions,
} from "../db/schema.ts";
import type { TransactionId } from "../ids.ts";
import { type SuggestionWriteOutcome, writeSuggestionCandidate } from "./apply-write.ts";
import { type Candidate, NO_CANDIDATE } from "./cascade.ts";
import type { SuggestionSource } from "./sources.ts";

export type ModelSuggestionOutcome = (typeof modelSuggestionOutcome.enumValues)[number];

/** The one source the model pass evaluates. */
const MODEL_SOURCES: readonly SuggestionSource[] = ["model"];

export type ModelAnswer = {
  transactionId: TransactionId;
  /** The version of the transaction the model was asked about. */
  version: string;
  outcome: ModelSuggestionOutcome;
  /** The candidate of the model for `suggested`; none otherwise. */
  candidate: Candidate;
  /** The key of the categories the model was offered (`offeredCategoriesKey`). */
  offeredCategoriesKey: string;
};

/**
 * Records the answer of the model about a transaction and writes its
 * suggestion, in one database transaction. Gives what the write of the
 * suggestion did (`created` for a new suggestion, `unchanged` for an answer
 * without one), or `skippedChanged` when the transaction changed since and
 * nothing was written.
 */
export async function recordModelSuggestion(
  db: NodePgDatabase,
  answer: ModelAnswer,
): Promise<SuggestionWriteOutcome> {
  return db.transaction(async (tx): Promise<SuggestionWriteOutcome> => {
    // The lock of the transaction first, as in every write of suggestions;
    // `writeSuggestionCandidate` takes it again in this transaction.
    const [locked] = await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.id, answer.transactionId))
      .for("no key update");
    if (locked === undefined) {
      return "skippedChanged";
    }
    // An answer that holds was recorded since (one about the same
    // categories), or the user rejected a suggestion of the model meanwhile.
    // An answer about other categories is replaced.
    const [asked] = await tx
      .select({ offeredCategoriesKey: modelSuggestionAttempts.offeredCategoriesKey })
      .from(modelSuggestionAttempts)
      .where(eq(modelSuggestionAttempts.transactionId, answer.transactionId));
    if (asked !== undefined && asked.offeredCategoriesKey === answer.offeredCategoriesKey) {
      return "skippedChanged";
    }
    const [rejected] = await tx
      .select({ id: categorySuggestions.id })
      .from(categorySuggestions)
      .where(
        and(
          eq(categorySuggestions.transactionId, answer.transactionId),
          eq(categorySuggestions.source, "model"),
          eq(categorySuggestions.status, "rejected"),
        ),
      )
      .limit(1);
    if (rejected !== undefined) {
      return "skippedChanged";
    }
    const written = await writeSuggestionCandidate(tx, {
      transactionId: answer.transactionId,
      version: answer.version,
      candidate: answer.outcome === "suggested" ? answer.candidate : NO_CANDIDATE,
      evaluatedSources: MODEL_SOURCES,
    });
    if (written === "skippedChanged") {
      return written;
    }
    const row = {
      outcome: answer.outcome,
      offeredCategoriesKey: answer.offeredCategoriesKey,
    };
    await tx
      .insert(modelSuggestionAttempts)
      .values({ transactionId: answer.transactionId, ...row })
      .onConflictDoUpdate({
        target: modelSuggestionAttempts.transactionId,
        set: { ...row, attemptedAt: sql`now()` },
      });
    return written;
  });
}
