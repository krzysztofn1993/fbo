// The state the tag actions of `actions.ts` give the editor of the tags of a
// transaction, and the Polish message of each outcome. Apart from the actions
// because a "use server" file may export async functions only, while the
// editor needs the initial state too; and so the messages can be tested
// without a request.
//
// Loaded by the unit tests and by the browser, so it imports relative `.ts`
// paths and the Polish texts of `src/i18n/pl.ts`, and from the write module
// only types.

import { tagTexts } from "@/i18n/pl";

import {
  DATABASE_NOT_CONFIGURED_MESSAGE,
  NOT_FOUND_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "../transactions/approval-action-state.ts";
import type { TagSummary } from "./queries.ts";
import { TAG_NAME_MAX_LENGTH } from "./tag-name.ts";
import type { AddTransactionTagResult, RemoveTransactionTagResult } from "./transaction-tag-write.ts";

export type TransactionTagsActionState =
  | { status: "idle" }
  | {
      status: "saved";
      message: string;
      /** The tags of the transaction after the write, in Polish order. */
      tags: TagSummary[];
    }
  | {
      status: "error";
      message: string;
      /** Set when what was chosen or typed was refused, for `aria-invalid` and its description. */
      field?: "tag";
    };

export const initialTransactionTagsActionState: TransactionTagsActionState = { status: "idle" };

/**
 * Why an action did not write: a refusal of the write, neither a tag nor a
 * name in the form, no database configured, or the write failing.
 */
export type TransactionTagsActionProblem =
  | Extract<AddTransactionTagResult, { ok: false }>["reason"]
  | Extract<RemoveTransactionTagResult, { ok: false }>["reason"]
  | "tag-missing"
  | "database-not-configured"
  | "write-failed";

function describeProblem(problem: TransactionTagsActionProblem): {
  message: string;
  field?: "tag";
} {
  switch (problem) {
    case "tag-missing":
      return { message: tagTexts.missing, field: "tag" };
    case "name-required":
      return { message: tagTexts.nameRequired, field: "tag" };
    case "name-too-long":
      return { message: tagTexts.nameTooLong(TAG_NAME_MAX_LENGTH), field: "tag" };
    case "tag-not-found":
      return { message: tagTexts.notFound };
    case "transaction-not-found":
      return { message: NOT_FOUND_MESSAGE };
    case "database-not-configured":
      return { message: DATABASE_NOT_CONFIGURED_MESSAGE };
    case "write-failed":
      return { message: WRITE_FAILED_MESSAGE };
  }
}

/** The error state for this problem. */
export function transactionTagsErrorState(
  problem: TransactionTagsActionProblem,
): TransactionTagsActionState {
  return { status: "error", ...describeProblem(problem) };
}

/**
 * The state after the tag named `name` was added or removed, or after the
 * transaction had it (or lacked it) already, which is not an error.
 */
export function transactionTagsSavedState(
  change: "add" | "remove",
  { name, changed, tags }: { name: string; changed: boolean; tags: TagSummary[] },
): TransactionTagsActionState {
  const message =
    change === "add"
      ? changed
        ? tagTexts.added(name)
        : tagTexts.addUnchanged(name)
      : changed
        ? tagTexts.removed(name)
        : tagTexts.removeUnchanged(name);
  return { status: "saved", message, tags };
}
