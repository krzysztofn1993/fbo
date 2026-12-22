"use server";

// The tags as Server Actions. For the editor of the tags of a transaction
// (`src/components/tags/transaction-tag-editor.tsx`): putting on a tag, one
// that is there or a new one made by its name, and taking one off, over
// `transaction-tag-write.ts`; each gives the tags of the transaction after the
// write and none navigates. For the page of a tag
// (`src/components/tags/tag-forms.tsx`): renaming, recolouring and deleting
// it, over `tag-write.ts`; each goes back to the list of tags with a toast
// that says what was done (`setRedirectNotice`), and a refusal stays on the
// page. Each takes the session first, then the form parsed, the database, the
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
import { TAG_COLORS } from "@/lib/tags/colors";
import { getTag } from "@/lib/tags/queries";
import {
  type TagFormActionState,
  tagFormErrorState,
  type TransactionTagsActionState,
  transactionTagsErrorState,
  transactionTagsSavedState,
} from "@/lib/tags/tag-action-state";
import { tagNameKey } from "@/lib/tags/tag-name";
import { deleteTag, recolorTag, renameTag } from "@/lib/tags/tag-write";
import { addTransactionTag, removeTransactionTag } from "@/lib/tags/transaction-tag-write";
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

// A missing field or a file in place of the text is an empty name, which the
// write refuses with its message; a colour that is none of the palette and a
// malformed number are null.
const RenameFormSchema = z.object({ name: z.string().catch("") });
const RecolorFormSchema = z.object({ color: z.enum(TAG_COLORS).nullable().catch(null) });
const DeleteFormSchema = z.object({
  /** The number of transactions the question showed. */
  expectedCount: z
    .string()
    .regex(/^\d{1,9}$/)
    .transform(Number)
    .nullable()
    .catch(null),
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
