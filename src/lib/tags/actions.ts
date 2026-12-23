"use server";

// The tags as Server Actions. For the editor of the tags of a transaction
// (`src/components/tags/transaction-tag-editor.tsx`): putting on a tag, one
// that is there or a new one made by its name, and taking one off, over
// `transaction-tag-write.ts`; each gives the tags of the transaction after the
// write and none navigates. For the page of a tag
// (`src/components/tags/tag-forms.tsx`): renaming, recolouring and deleting
// it, over `tag-write.ts`; each goes back to the list of tags with a toast
// that says what was done (`setRedirectNotice`), and a refusal stays on the
// page. For the confirmation page of many chosen transactions
// (`src/components/tags/bulk-tags-form.tsx`): putting tags on all of them or
// taking them off, which goes back to the list with its filters in the same
// way. Each takes the session first, then the form parsed, the database, the
// write and a Polish message. A write that changed something refreshes every
// page, since the tags show on the list and in the history.
//
// The ID of the transaction or of the tag is bound by the form; like every
// other argument it comes from the browser and is parsed here. Nothing from
// the form is logged. A write that fails (the database down, a query error) is
// answered like a refused one; nothing is written, because the write runs in
// one database transaction.

import "server-only";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { TagIdSchema, TransactionIdSchema } from "@/lib/ids";
import { setRedirectNotice } from "@/lib/redirect-notice-server";
import { BULK_TAG_CHANGES } from "@/lib/tags/bulk-tags";
import { TAG_COLORS } from "@/lib/tags/colors";
import { getTag } from "@/lib/tags/queries";
import {
  type BulkTagsActionState,
  bulkTagsErrorState,
  type TagFormActionState,
  tagFormErrorState,
  type TransactionTagsActionState,
  transactionTagsErrorState,
  transactionTagsSavedState,
} from "@/lib/tags/tag-action-state";
import { tagNameKey } from "@/lib/tags/tag-name";
import { deleteTag, recolorTag, renameTag } from "@/lib/tags/tag-write";
import {
  addTransactionTag,
  changeTagsOfTransactions,
  removeTransactionTag,
} from "@/lib/tags/transaction-tag-write";
import { parseTransactionFilters, transactionsHref } from "@/lib/transactions/filters";
import { parseMoveSelection, searchParamValues } from "@/lib/transactions/move-selection";
import { tryWrite } from "@/lib/write-attempt";

// A missing field, a file in place of the text, or a malformed ID is null, and
// the action answers with its message.
const TagFormSchema = z.object({
  tagId: TagIdSchema.nullable().catch(null),
  name: z.string().nullable().catch(null),
});

function readTagForm(formData: FormData): z.infer<typeof TagFormSchema> {
  return TagFormSchema.parse({ tagId: formData.get("tagId"), name: formData.get("name") });
}

const TAGS_WRITE_FAILED = "Changing the tags of a transaction failed:";

/** The tags show on several pages, so all of them are refreshed. */
function refreshPages(): void {
  revalidatePath("/", "layout");
}

/**
 * Puts a tag on the transaction. Fields: `tagId` for a tag that is there, or
 * `name` for the tag of that name, made when no tag has it.
 */
export async function addTransactionTagAction(
  transactionId: string,
  _prev: TransactionTagsActionState,
  formData: FormData,
): Promise<TransactionTagsActionState> {
  await verifySession();

  const { tagId, name } = readTagForm(formData);
  const id = TransactionIdSchema.safeParse(transactionId);
  if (!id.success) {
    return transactionTagsErrorState("transaction-not-found");
  }
  const tag = tagId !== null ? { id: tagId } : name !== null ? { name } : null;
  if (tag === null) {
    return transactionTagsErrorState("tag-missing");
  }
  const db = getDb();
  if (!db.ok) {
    return transactionTagsErrorState("database-not-configured");
  }
  const result = await tryWrite(
    () => addTransactionTag(db.db, { transactionId: id.data, tag }),
    TAGS_WRITE_FAILED,
  );
  if (result === null) {
    return transactionTagsErrorState("write-failed");
  }
  if (!result.ok) {
    return transactionTagsErrorState(result.reason);
  }
  if (result.changed) {
    refreshPages();
  }
  // The name as the tag has it: a typed one may differ in case or diacritics.
  const added = result.tags.find((each) =>
    "id" in tag ? each.id === tag.id : tagNameKey(each.name) === tagNameKey(tag.name),
  );
  return transactionTagsSavedState("add", {
    name: added?.name ?? name ?? "",
    changed: result.changed,
    tags: result.tags,
  });
}

/** Takes a tag off the transaction; the tag itself stays. Field: `tagId`. */
export async function removeTransactionTagAction(
  transactionId: string,
  _prev: TransactionTagsActionState,
  formData: FormData,
): Promise<TransactionTagsActionState> {
  await verifySession();

  const { tagId } = readTagForm(formData);
  const id = TransactionIdSchema.safeParse(transactionId);
  if (!id.success) {
    return transactionTagsErrorState("transaction-not-found");
  }
  if (tagId === null) {
    return transactionTagsErrorState("tag-missing");
  }
  const db = getDb();
  if (!db.ok) {
    return transactionTagsErrorState("database-not-configured");
  }
  const attempt = await tryWrite(
    async () => ({
      // Its name for the toast; the tags after the write no longer have it.
      tag: await getTag(db.db, tagId),
      result: await removeTransactionTag(db.db, { transactionId: id.data, tagId }),
    }),
    TAGS_WRITE_FAILED,
  );
  if (attempt === null) {
    return transactionTagsErrorState("write-failed");
  }
  const { tag, result } = attempt;
  if (!result.ok) {
    return transactionTagsErrorState(result.reason);
  }
  if (result.changed) {
    refreshPages();
  }
  return transactionTagsSavedState("remove", {
    name: tag?.name ?? "",
    changed: result.changed,
    tags: result.tags,
  });
}

/** A number of transactions a page showed; null for a missing or malformed one. */
const ExpectedCountSchema = z
  .string()
  .regex(/^\d{1,9}$/)
  .transform(Number)
  .nullable()
  .catch(null);

// A missing field or a file in place of the text is an empty name, which the
// write refuses with its message; a colour that is none of the palette and a
// malformed number are null.
const RenameFormSchema = z.object({ name: z.string().catch("") });
const RecolorFormSchema = z.object({ color: z.enum(TAG_COLORS).nullable().catch(null) });
const DeleteFormSchema = z.object({
  /** The number of transactions the question showed. */
  expectedCount: ExpectedCountSchema,
});

const TAG_WRITE_FAILED = "Writing a tag failed:";

/**
 * Renames the tag `tagId` and goes back to the list of tags. Field: `name`.
 * The same name writes nothing and goes back too.
 */
export async function renameTagAction(
  tagId: string,
  _prev: TagFormActionState,
  formData: FormData,
): Promise<TagFormActionState> {
  await verifySession();

  const { name } = RenameFormSchema.parse({ name: formData.get("name") });
  const id = TagIdSchema.safeParse(tagId);
  if (!id.success) {
    return tagFormErrorState("not-found", { name });
  }
  const db = getDb();
  if (!db.ok) {
    return tagFormErrorState("database-not-configured", { name });
  }
  const result = await tryWrite(() => renameTag(db.db, { id: id.data, name }), TAG_WRITE_FAILED);
  if (result === null) {
    return tagFormErrorState("write-failed", { name });
  }
  if (!result.ok) {
    return tagFormErrorState(result.reason, { name });
  }
  if (result.changed) {
    refreshPages();
  }
  await setRedirectNotice(
    result.changed ? { kind: "tag-saved", name: result.tag.name } : { kind: "unchanged" },
  );
  redirect("/tags");
}

/**
 * Gives the tag `tagId` another colour and goes back to the list of tags.
 * Field: `color`. The colour it has writes nothing and goes back too. A colour
 * another tag took since the page was shown is refused, and the page is
 * refreshed to show whose it is.
 */
export async function recolorTagAction(
  tagId: string,
  _prev: TagFormActionState,
  formData: FormData,
): Promise<TagFormActionState> {
  await verifySession();

  const { color } = RecolorFormSchema.parse({ color: formData.get("color") });
  const id = TagIdSchema.safeParse(tagId);
  if (!id.success) {
    return tagFormErrorState("not-found");
  }
  if (color === null) {
    return tagFormErrorState("color-missing");
  }
  const db = getDb();
  if (!db.ok) {
    return tagFormErrorState("database-not-configured", { color });
  }
  const result = await tryWrite(() => recolorTag(db.db, { id: id.data, color }), TAG_WRITE_FAILED);
  if (result === null) {
    return tagFormErrorState("write-failed", { color });
  }
  if (!result.ok) {
    if (result.reason === "color-taken") {
      refreshPages();
    }
    return tagFormErrorState(result.reason, { color });
  }
  if (result.changed) {
    refreshPages();
  }
  await setRedirectNotice(
    result.changed ? { kind: "tag-saved", name: result.tag.name } : { kind: "unchanged" },
  );
  redirect("/tags");
}

/**
 * Deletes the tag `tagId`, takes it off all its transactions and goes back to
 * the list of tags. Field: `expectedCount`, the number of transactions the
 * question showed. Another number is refused, and the page is refreshed to show
 * the new one.
 */
export async function deleteTagAction(
  tagId: string,
  _prev: TagFormActionState,
  formData: FormData,
): Promise<TagFormActionState> {
  await verifySession();

  const { expectedCount } = DeleteFormSchema.parse({ expectedCount: formData.get("expectedCount") });
  const id = TagIdSchema.safeParse(tagId);
  if (!id.success) {
    return tagFormErrorState("not-found");
  }
  if (expectedCount === null) {
    return tagFormErrorState("count-changed");
  }
  const db = getDb();
  if (!db.ok) {
    return tagFormErrorState("database-not-configured");
  }
  const result = await tryWrite(
    () => deleteTag(db.db, { id: id.data, expectedCount }),
    TAG_WRITE_FAILED,
  );
  if (result === null) {
    return tagFormErrorState("write-failed");
  }
  if (!result.ok) {
    if (result.reason === "count-changed") {
      // The page counts again, so the question shows the new number.
      refreshPages();
    }
    return tagFormErrorState(result.reason);
  }
  refreshPages();
  await setRedirectNotice({
    kind: "tag-deleted",
    name: result.removedName,
    count: result.transactions,
  });
  redirect("/tags");
}

const BulkTagsFormSchema = z.object({
  /** The query string of the confirmation page: the filters of its list and the selection. */
  query: z.string().catch(""),
  /** The number of transactions the page showed. */
  expectedCount: ExpectedCountSchema,
  change: z.enum(BULK_TAG_CHANGES).nullable().catch(null),
  /** Null when one of them is no ID, so no tag there is. */
  tagIds: z.array(TagIdSchema).nullable().catch(null),
  /** A file in place of a name is an empty one, which the write refuses. */
  newNames: z.array(z.string().catch("")),
});

/**
 * Puts the chosen tags on every transaction of the confirmation page, or takes
 * them off, and goes back to the list with its filters. Fields: `query`,
 * `expectedCount`, `change` (`add` or `remove`), and for each tag `tagId`, or
 * `newTag` with the name of one to make. When the transactions are no longer as
 * many, or a tag is gone, nothing is written and the page is refreshed.
 */
export async function changeTransactionTagsAction(
  _prev: BulkTagsActionState,
  formData: FormData,
): Promise<BulkTagsActionState> {
  await verifySession();

  const form = BulkTagsFormSchema.parse({
    query: formData.get("query"),
    expectedCount: formData.get("expectedCount"),
    change: formData.get("change"),
    tagIds: formData.getAll("tagId"),
    newNames: formData.getAll("newTag"),
  });
  const { change, tagIds, newNames, expectedCount } = form;
  const params = searchParamValues(new URLSearchParams(form.query));
  const selection = parseMoveSelection(params);
  if (selection === null) {
    return bulkTagsErrorState("nothing-selected");
  }
  if (change === null) {
    return bulkTagsErrorState("change-missing");
  }
  if (tagIds === null) {
    return bulkTagsErrorState("tag-not-found");
  }
  if (expectedCount === null) {
    return bulkTagsErrorState("count-changed");
  }
  const db = getDb();
  if (!db.ok) {
    return bulkTagsErrorState("database-not-configured");
  }
  const result = await tryWrite(
    () =>
      changeTagsOfTransactions(db.db, { selection, change, tagIds, newNames, expectedCount }),
    "Changing the tags of many transactions failed:",
  );
  if (result === null) {
    return bulkTagsErrorState("write-failed");
  }
  if (!result.ok) {
    if (result.reason === "count-changed" || result.reason === "tag-not-found") {
      // The page counts again and offers the tags there are now.
      refreshPages();
    }
    return bulkTagsErrorState(result.reason);
  }
  if (result.changed > 0) {
    refreshPages();
  }
  await setRedirectNotice({
    kind: "transactions-tagged",
    change,
    changed: result.changed,
    unchanged: result.unchanged,
  });
  redirect(transactionsHref(parseTransactionFilters(params)));
}
