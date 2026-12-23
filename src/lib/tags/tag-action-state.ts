// The state the tag actions of `actions.ts` give the editor of the tags of a
// transaction, the forms of the page of a tag and the confirmation of a change
// of the tags of many transactions, and the Polish message of each outcome.
// Apart from the actions because a "use server" file may export async
// functions only, while the editor and the forms need the initial state too;
// and so the messages can be tested without a request.
//
// Loaded by the unit tests and by the browser, so it imports relative `.ts`
// paths and the Polish texts of `src/i18n/pl.ts`, and from the write modules
// only types.

import { bulkTagsTexts, tagPageTexts, tagTexts } from "@/i18n/pl";

import {
  DATABASE_NOT_CONFIGURED_MESSAGE,
  NOT_FOUND_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "../transactions/approval-action-state.ts";
import { TAG_CHANGE_LIMIT } from "./bulk-tags.ts";
import type { TagColor } from "./colors.ts";
import type { TagSummary } from "./queries.ts";
import { TAG_NAME_MAX_LENGTH } from "./tag-name.ts";
import type { DeleteTagResult, RecolorTagResult, RenameTagResult } from "./tag-write.ts";
import type {
  AddTransactionTagResult,
  ChangeTagsResult,
  RemoveTransactionTagResult,
} from "./transaction-tag-write.ts";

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

/**
 * The state of a form of the page of a tag. There is no saved one: a save goes
 * back to the list, with a notice.
 */
export type TagFormActionState =
  | { status: "idle" }
  | {
      status: "error";
      message: string;
      /** Set when the name or the colour was refused, for its field. */
      field?: "name" | "color";
      /**
       * What was typed or chosen: React resets the fields of a form after its
       * action, so the form shows it again from here.
       */
      name?: string;
      color?: TagColor;
    };

export const initialTagFormActionState: TagFormActionState = { status: "idle" };

/**
 * Why an action on a tag did not write: a refusal of its write, no colour in
 * the form, no database configured, or the write failing.
 */
export type TagFormActionProblem =
  | Extract<RenameTagResult, { ok: false }>["reason"]
  | Extract<RecolorTagResult, { ok: false }>["reason"]
  | Extract<DeleteTagResult, { ok: false }>["reason"]
  | "color-missing"
  | "database-not-configured"
  | "write-failed";

/**
 * The most a typed name takes in the form and on its way back: any allowed
 * name fits, as a character is at most two units of a string, and one unit
 * more lets a name that is too long get its message.
 */
export const TAG_NAME_INPUT_MAX_LENGTH = 2 * TAG_NAME_MAX_LENGTH + 1;

function describeFormProblem(problem: TagFormActionProblem): {
  message: string;
  field?: "name" | "color";
} {
  switch (problem) {
    case "name-required":
      return { message: tagTexts.nameRequired, field: "name" };
    case "name-too-long":
      return { message: tagTexts.nameTooLong(TAG_NAME_MAX_LENGTH), field: "name" };
    case "name-taken":
      return { message: tagPageTexts.nameTaken, field: "name" };
    case "color-missing":
      return { message: tagPageTexts.colorMissing, field: "color" };
    case "color-taken":
      return { message: tagPageTexts.colorRefused, field: "color" };
    case "count-changed":
      return { message: tagPageTexts.countChanged };
    case "not-found":
      return { message: tagTexts.notFound };
    case "database-not-configured":
      return { message: DATABASE_NOT_CONFIGURED_MESSAGE };
    case "write-failed":
      return { message: WRITE_FAILED_MESSAGE };
  }
}

/**
 * The error state for this problem, with the name typed or the colour chosen
 * in the form. A colour another tag has is not kept: it cannot be chosen any
 * more, so the form goes back to the colour of the tag.
 */
export function tagFormErrorState(
  problem: TagFormActionProblem,
  given: { name?: string; color?: TagColor } = {},
): TagFormActionState {
  return {
    status: "error",
    ...describeFormProblem(problem),
    ...(given.name !== undefined ? { name: given.name.slice(0, TAG_NAME_INPUT_MAX_LENGTH) } : {}),
    ...(given.color !== undefined && problem !== "color-taken" ? { color: given.color } : {}),
  };
}

/**
 * The state of the confirmation of a change of the tags of many transactions.
 * There is no saved one: a change goes back to the list, with a notice.
 */
export type BulkTagsActionState =
  | { status: "idle" }
  | {
      status: "error";
      message: string;
      /** Set when the chosen tags were refused, for their field. */
      field?: "tags";
    };

export const initialBulkTagsActionState: BulkTagsActionState = { status: "idle" };

/**
 * Why the action did not change the tags: a refusal of the write, neither
 * adding nor removing chosen in the form, no database configured, or the write
 * failing.
 */
export type BulkTagsActionProblem =
  | Extract<ChangeTagsResult, { ok: false }>["reason"]
  | "change-missing"
  | "database-not-configured"
  | "write-failed";

function describeBulkProblem(problem: BulkTagsActionProblem): { message: string; field?: "tags" } {
  switch (problem) {
    case "no-tags":
      return { message: bulkTagsTexts.noTags, field: "tags" };
    case "too-many-tags":
      return { message: bulkTagsTexts.tooManyTags(TAG_CHANGE_LIMIT), field: "tags" };
    case "tag-not-found":
      return { message: bulkTagsTexts.tagGone, field: "tags" };
    case "name-required":
      return { message: tagTexts.nameRequired, field: "tags" };
    case "name-too-long":
      return { message: tagTexts.nameTooLong(TAG_NAME_MAX_LENGTH), field: "tags" };
    case "change-missing":
      return { message: bulkTagsTexts.changeMissing };
    case "count-changed":
      return { message: bulkTagsTexts.countChanged };
    case "nothing-selected":
      return { message: bulkTagsTexts.nothingSelected };
    case "database-not-configured":
      return { message: DATABASE_NOT_CONFIGURED_MESSAGE };
    case "write-failed":
      return { message: WRITE_FAILED_MESSAGE };
  }
}

/** The error state for this problem; the form keeps the tags chosen in it. */
export function bulkTagsErrorState(problem: BulkTagsActionProblem): BulkTagsActionState {
  return { status: "error", ...describeBulkProblem(problem) };
}
