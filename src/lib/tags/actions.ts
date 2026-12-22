"use server";

// The tags of a transaction as Server Actions, for the editor of its tags
// (`src/components/tags/transaction-tag-editor.tsx`): putting on a tag, one
// that is there or a new one made by its name, and taking one off. Each takes
// the session first, then the form parsed, the database, the write of
// `transaction-tag-write.ts` and a Polish message, and gives the tags of the
// transaction after the write. None navigates; a write that changed something
// refreshes every page, since the tags show on the list and in the history.
//
// The ID of the transaction is bound by the editor; like every other argument
// it comes from the browser and is parsed here. Nothing from the form is
// logged. A write that fails (the database down, a query error) is answered
// like a refused one; nothing is written, because the write runs in one
// database transaction.

import "server-only";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { TagIdSchema, TransactionIdSchema } from "@/lib/ids";
import { getTag } from "@/lib/tags/queries";
import {
  type TransactionTagsActionState,
  transactionTagsErrorState,
  transactionTagsSavedState,
} from "@/lib/tags/tag-action-state";
import { tagNameKey } from "@/lib/tags/tag-name";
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
