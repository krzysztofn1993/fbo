"use server";

// The category tree as Server Actions, for the forms of the categories pages:
// adding a root or a subcategory, editing one, moving one up or down among
// its siblings, moving one to another place, merging one into another,
// deleting one nothing points at, and renaming a label of a labeled category.
// Each takes the session first, then the database, the form parsed, the write
// of `category-write.ts`, `category-merge-write.ts` or `label-write.ts` and a
// Polish message. A write that changed something refreshes every page, since
// a category shows in the month overview, the transactions and the history.
//
// A write that may let a category take parts it could not take before (a
// category added, edited, moved to another place, merged or deleted) runs the
// suggestions of every transaction after it (`suggestForTransactions`, which
// never changes the outcome of the write), then, unless that run failed, sends
// the newest transactions that wait for the local model to it, asked after the
// response (`startModelSuggestions`), and the tree says what the run did and
// how many went to the model (`categoriesHref`), with a short toast that the
// suggestions were updated, or that their run failed (`setRedirectNotice`). A
// change of the order among siblings does not.
//
// The IDs (and the key of a renamed label) are bound by the form
// (`action.bind(null, id)`); like every other argument they come from the
// browser and are parsed here. Nothing from the form is logged.
//
// A write that fails (the database down, a query error) is answered like a
// refused one, with a message next to the form, which keeps what was typed;
// nothing is written, because the write runs in one database transaction.

import "server-only";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import {
  type CategoryActionState,
  type CategoryPlaceActionState,
  type CategoryTypedValues,
  categoryErrorState,
  categoryMergeErrorState,
  categoryMoveErrorState,
  type MoveCategoryActionState,
  moveErrorState,
  type RenameLabelActionState,
  renameLabelErrorState,
} from "@/lib/catalog/category-action-state";
import { mergeCategories } from "@/lib/catalog/category-merge-write";
import { categoriesHref } from "@/lib/catalog/category-notice";
import {
  type CategoryKind,
  createCategory,
  deleteCategory,
  moveCategory,
  moveCategoryDown,
  moveCategoryUp,
  updateCategory,
} from "@/lib/catalog/category-write";
import { renameLabel } from "@/lib/catalog/label-write";
import { capitalizeLabel } from "@/lib/catalog/labels";
import { startModelSuggestions } from "@/lib/category-suggestions/model-after";
import { MODEL_NOW_LIMIT } from "@/lib/category-suggestions/model-now";
import { suggestForTransactions, suggestionsFailed } from "@/lib/category-suggestions/new-transactions";
import { type AppDb, getDb } from "@/lib/db/client";
import { categoryKind } from "@/lib/db/schema";
import { CategoryIdSchema } from "@/lib/ids";
import { setRedirectNotice } from "@/lib/redirect-notice-server";
import { tryWrite } from "@/lib/write-attempt";

// A missing field or a file in place of the text is an empty one, which the
// checks below or the write refuse with their message. A checkbox sends its
// value only when ticked.
const CategoryFormSchema = z.object({
  name: z.string().catch(""),
  kind: z.string().catch(""),
  labeled: z.literal("on").nullable().catch(null),
});

const CategoryKindSchema = z.enum(categoryKind.enumValues);

type ParsedForm =
  | { ok: true; name: string; kind: CategoryKind; labeled: boolean; typed: CategoryTypedValues }
  | { ok: false; state: CategoryActionState };

/** The fields of the form, or the error state for a kind that is not on the list. */
function readForm(formData: FormData): ParsedForm {
  const form = CategoryFormSchema.parse({
    name: formData.get("name"),
    kind: formData.get("kind"),
    labeled: formData.get("labeled"),
  });
  const typed = { name: form.name, labeled: form.labeled !== null };
  const kind = CategoryKindSchema.safeParse(form.kind);
  if (!kind.success) {
    return { ok: false, state: categoryErrorState("kind-invalid", typed) };
  }
  return { ok: true, name: form.name, kind: kind.data, labeled: typed.labeled, typed };
}

const CATEGORY_WRITE_FAILED = "Writing a category failed:";

/** A category shows on several pages, so all of them are refreshed. */
function refreshPages(): void {
  revalidatePath("/", "layout");
}

/**
 * Runs the suggestions of every transaction after a change of the tree, then
 * sends the newest transactions that wait for the local model to it (at most
 * `MODEL_NOW_LIMIT` in flight), leaves the toast of the run for the tree, and
 * gives the address of the tree that says what the run did and how many went
 * to the model.
 */
async function treeAfterSuggestions(db: AppDb): Promise<string> {
  const run = await suggestForTransactions(db, "all", "category_change");
  if (suggestionsFailed(run)) {
    await setRedirectNotice({ kind: "category-suggestions-failed" });
    return categoriesHref({ status: "failed" });
  }
  const model = await startModelSuggestions(db, "all", MODEL_NOW_LIMIT);
  await setRedirectNotice({ kind: "category-suggestions-updated" });
  return categoriesHref({
    status: "counted",
    created: run.created,
    replaced: run.replaced,
    conflicts: run.conflicts,
    withdrawn: run.withdrawn + run.overridden,
    modelQueued: model.queued,
  });
}

/**
 * Adds a category and goes to the tree. Bound: `parentId`, the root a
 * subcategory goes under, or null for a new root. Fields: `name` and `kind`.
 * A new category takes no labels: they are turned on on its edit page.
 */
export async function createCategoryAction(
  parentId: string | null,
  _prev: CategoryActionState,
  formData: FormData,
): Promise<CategoryActionState> {
  await verifySession();

  const form = readForm(formData);
  if (!form.ok) {
    return form.state;
  }
  const parent = CategoryIdSchema.nullable().safeParse(parentId);
  if (!parent.success) {
    return categoryErrorState("parent-not-found", form.typed);
  }
  const db = getDb();
  if (!db.ok) {
    return categoryErrorState("database-not-configured", form.typed);
  }
  const result = await tryWrite(
    () =>
      createCategory(db.db, {
        parentId: parent.data,
        name: form.name,
        kind: form.kind,
        labeled: false,
      }),
    CATEGORY_WRITE_FAILED,
  );
  if (result === null) {
    return categoryErrorState("write-failed", form.typed);
  }
  if (!result.ok) {
    return categoryErrorState(
      result.reason === "parent-has-plan-items" ? result : result.reason,
      form.typed,
    );
  }
  const href = await treeAfterSuggestions(db.db);
  refreshPages();
  redirect(href);
}

/**
 * Edits the category `categoryId` and goes back to the tree. Fields: `name`,
 * `kind`, and `labeled` ("on" when its labels are on). The very same fields
 * write nothing and go back too.
 */
export async function updateCategoryAction(
  categoryId: string,
  _prev: CategoryActionState,
  formData: FormData,
): Promise<CategoryActionState> {
  await verifySession();

  const form = readForm(formData);
  if (!form.ok) {
    return form.state;
  }
  const id = CategoryIdSchema.safeParse(categoryId);
  if (!id.success) {
    return categoryErrorState("not-found", form.typed);
  }
  const db = getDb();
  if (!db.ok) {
    return categoryErrorState("database-not-configured", form.typed);
  }
  const result = await tryWrite(
    () =>
      updateCategory(db.db, {
        id: id.data,
        name: form.name,
        kind: form.kind,
        labeled: form.labeled,
      }),
    CATEGORY_WRITE_FAILED,
  );
  if (result === null) {
    return categoryErrorState("write-failed", form.typed);
  }
  if (!result.ok) {
    if (result.reason === "stale") {
      // The page counts again, so the texts of the effects show the new numbers.
      refreshPages();
    }
    if (result.reason === "kind-mixes-splits" || result.reason === "labels-in-use") {
      return categoryErrorState(result, form.typed);
    }
    return categoryErrorState(result.reason, form.typed);
  }
  if (!result.changed) {
    await setRedirectNotice({ kind: "unchanged" });
    redirect("/categories");
  }
  const href = await treeAfterSuggestions(db.db);
  refreshPages();
  redirect(href);
}

/**
 * Deletes the category `categoryId`, when it is not built in, has no
 * subcategories and nothing points at it, and goes back to the tree. The form
 * has no fields, so the state and the form data are not read.
 */
export async function deleteCategoryAction(categoryId: string): Promise<CategoryActionState> {
  await verifySession();

  const id = CategoryIdSchema.safeParse(categoryId);
  if (!id.success) {
    return categoryErrorState("not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return categoryErrorState("database-not-configured");
  }
  const result = await tryWrite(
    () => deleteCategory(db.db, { id: id.data }),
    CATEGORY_WRITE_FAILED,
  );
  if (result === null) {
    return categoryErrorState("write-failed");
  }
  if (!result.ok) {
    return categoryErrorState(result.reason === "has-rules" ? result : result.reason);
  }
  const href = await treeAfterSuggestions(db.db);
  refreshPages();
  redirect(href);
}

const DirectionSchema = z.enum(["up", "down"]).nullable().catch(null);

/**
 * Moves the category `categoryId` one place up or down among its siblings and
 * stays on the tree, which shows the new order. Field: `direction`, the value
 * of the button pressed ("up" or "down"). A category already first or last
 * stays where it is.
 */
export async function moveCategoryAction(
  categoryId: string,
  _prev: MoveCategoryActionState,
  formData: FormData,
): Promise<MoveCategoryActionState> {
  await verifySession();

  const direction = DirectionSchema.parse(formData.get("direction"));
  if (direction === null) {
    return moveErrorState("direction-invalid");
  }
  const id = CategoryIdSchema.safeParse(categoryId);
  if (!id.success) {
    return moveErrorState("not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return moveErrorState("database-not-configured");
  }
  const move = direction === "up" ? moveCategoryUp : moveCategoryDown;
  const result = await tryWrite(() => move(db.db, { id: id.data }), CATEGORY_WRITE_FAILED);
  if (result === null) {
    return moveErrorState("write-failed");
  }
  if (!result.ok) {
    // Deleted meanwhile: the tree shows it gone.
    refreshPages();
    return moveErrorState(result.reason);
  }
  if (result.changed) {
    refreshPages();
  }
  return { status: "moved", direction, at: Date.now() };
}

/**
 * The place a category moves to as the form sends it: the ID of a root, or ""
 * for the level of the roots; null for anything else.
 */
const PlaceSchema = z
  .union([z.literal(""), CategoryIdSchema])
  .nullable()
  .catch(null);

/**
 * Moves the category `categoryId` to the place the form names and goes back to
 * the tree. Field: `parentId`, the root it goes under, or "" for the level of
 * the roots.
 */
export async function moveCategoryToParentAction(
  categoryId: string,
  _prev: CategoryPlaceActionState,
  formData: FormData,
): Promise<CategoryPlaceActionState> {
  await verifySession();

  const place = PlaceSchema.parse(formData.get("parentId"));
  if (place === null) {
    return categoryMoveErrorState("place-missing");
  }
  const id = CategoryIdSchema.safeParse(categoryId);
  if (!id.success) {
    return categoryMoveErrorState("not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return categoryMoveErrorState("database-not-configured");
  }
  const result = await tryWrite(
    () =>
      moveCategory(db.db, {
        id: id.data,
        newParentId: place === "" ? null : place,
      }),
    CATEGORY_WRITE_FAILED,
  );
  if (result === null) {
    return categoryMoveErrorState("write-failed");
  }
  if (!result.ok) {
    // The page checks again, so the preview shows what holds now.
    refreshPages();
    return categoryMoveErrorState(result);
  }
  const href = await treeAfterSuggestions(db.db);
  refreshPages();
  redirect(href);
}

/** A number of the preview as the form sends it; null for anything else. */
const CountSchema = z
  .string()
  .regex(/^\d{1,9}$/)
  .transform(Number)
  .nullable()
  .catch(null);

const RenameLabelFormSchema = z.object({
  to: z.string().catch(""),
  expectedParts: CountSchema,
  expectedJoinedParts: CountSchema,
  expectedPlanRows: CountSchema,
  expectedJoinedPlanRows: CountSchema,
});

/** The key of a label as the address carries it: any text, which the write looks up. */
const LabelKeySchema = z.string().max(1000);

/**
 * Renames the label `fromKey` of the category `categoryId` and goes back to the
 * list of its labels. Fields: `to`, the new name, and the numbers of parts and
 * of rows of the plan the preview showed (`expectedParts`,
 * `expectedJoinedParts`, `expectedPlanRows`, `expectedJoinedPlanRows`); the
 * write refuses when they no longer hold.
 */
export async function renameLabelAction(
  categoryId: string,
  fromKey: string,
  _prev: RenameLabelActionState,
  formData: FormData,
): Promise<RenameLabelActionState> {
  await verifySession();

  const form = RenameLabelFormSchema.parse({
    to: formData.get("to"),
    expectedParts: formData.get("expectedParts"),
    expectedJoinedParts: formData.get("expectedJoinedParts"),
    expectedPlanRows: formData.get("expectedPlanRows"),
    expectedJoinedPlanRows: formData.get("expectedJoinedPlanRows"),
  });
  const id = CategoryIdSchema.safeParse(categoryId);
  if (!id.success) {
    return renameLabelErrorState("not-found");
  }
  const key = LabelKeySchema.safeParse(fromKey);
  if (!key.success) {
    return renameLabelErrorState("label-not-found");
  }
  const { expectedParts, expectedJoinedParts, expectedPlanRows, expectedJoinedPlanRows } = form;
  if (
    expectedParts === null ||
    expectedJoinedParts === null ||
    expectedPlanRows === null ||
    expectedJoinedPlanRows === null
  ) {
    return renameLabelErrorState("stale");
  }
  const db = getDb();
  if (!db.ok) {
    return renameLabelErrorState("database-not-configured");
  }
  const result = await tryWrite(
    () =>
      renameLabel(db.db, {
        categoryId: id.data,
        fromKey: key.data,
        to: form.to,
        expectedParts,
        expectedJoinedParts,
        expectedPlanRows,
        expectedJoinedPlanRows,
      }),
    "Renaming a label failed:",
  );
  if (result === null) {
    return renameLabelErrorState("write-failed");
  }
  if (!result.ok) {
    if (result.reason === "stale") {
      refreshPages();
    }
    return renameLabelErrorState(result.reason);
  }
  refreshPages();
  await setRedirectNotice({ kind: "label-renamed", label: capitalizeLabel(form.to.trim()) });
  redirect(categoryLabelsHref(id.data));
}

/** The page of the labels of a category. */
function categoryLabelsHref(id: string): string {
  return `/categories/${id}/labels`;
}

// A missing field, a file in place of a text field, or a malformed value is
// null, and the action answers with its message.
const MergeFormSchema = z.object({
  targetId: CategoryIdSchema.nullable().catch(null),
  sourceKind: CategoryKindSchema.nullable().catch(null),
  targetKind: CategoryKindSchema.nullable().catch(null),
  parts: CountSchema,
  approvedTransactions: CountSchema,
  labelsAssigned: CountSchema,
  labelsUnified: CountSchema,
  legacyResults: CountSchema,
  budgetItems: CountSchema,
  budgetItemsJoined: CountSchema,
  fixedPlanTerms: CountSchema,
  fixedPlanMatches: CountSchema,
  classificationRules: CountSchema,
});

/**
 * Merges the category `categoryId` into the category the form names and goes
 * to the tree, where it is gone. Fields: `targetId` and the numbers of the
 * preview the page showed (`parts`, `approvedTransactions`, `labelsAssigned`,
 * `labelsUnified`, `legacyResults`, `budgetItems`, `budgetItemsJoined`, `fixedPlanTerms`, `fixedPlanMatches`, `classificationRules`) with
 * the kinds it showed (`sourceKind`, `targetKind`); the write refuses when
 * they no longer hold.
 */
export async function mergeCategoriesAction(
  categoryId: string,
  _prev: CategoryPlaceActionState,
  formData: FormData,
): Promise<CategoryPlaceActionState> {
  await verifySession();

  const form = MergeFormSchema.parse({
    targetId: formData.get("targetId"),
    sourceKind: formData.get("sourceKind"),
    targetKind: formData.get("targetKind"),
    parts: formData.get("parts"),
    approvedTransactions: formData.get("approvedTransactions"),
    labelsAssigned: formData.get("labelsAssigned"),
    labelsUnified: formData.get("labelsUnified"),
    legacyResults: formData.get("legacyResults"),
    budgetItems: formData.get("budgetItems"),
    budgetItemsJoined: formData.get("budgetItemsJoined"),
    fixedPlanTerms: formData.get("fixedPlanTerms"),
    fixedPlanMatches: formData.get("fixedPlanMatches"),
    classificationRules: formData.get("classificationRules"),
  });
  const sourceId = CategoryIdSchema.safeParse(categoryId);
  if (!sourceId.success) {
    return categoryMergeErrorState("not-found");
  }
  const {
    targetId,
    sourceKind,
    targetKind,
    parts,
    approvedTransactions,
    labelsAssigned,
    labelsUnified,
    legacyResults,
    budgetItems,
    budgetItemsJoined,
    fixedPlanTerms,
    fixedPlanMatches,
    classificationRules,
  } = form;
  if (targetId === null) {
    return categoryMergeErrorState("target-missing");
  }
  if (
    parts === null ||
    approvedTransactions === null ||
    labelsAssigned === null ||
    labelsUnified === null ||
    legacyResults === null ||
    budgetItems === null ||
    budgetItemsJoined === null ||
    fixedPlanTerms === null ||
    fixedPlanMatches === null ||
    classificationRules === null ||
    sourceKind === null ||
    targetKind === null
  ) {
    return categoryMergeErrorState("count-changed");
  }
  const db = getDb();
  if (!db.ok) {
    return categoryMergeErrorState("database-not-configured");
  }
  const expected = {
    parts,
    approvedTransactions,
    labelsAssigned,
    labelsUnified,
    legacyResults,
    budgetItems,
    budgetItemsJoined,
    fixedPlanTerms,
    fixedPlanMatches,
    classificationRules,
    sourceKind,
    targetKind,
  };
  const result = await tryWrite(
    () => mergeCategories(db.db, { sourceId: sourceId.data, targetId, expected }),
    "Merging categories failed:",
  );
  if (result === null) {
    return categoryMergeErrorState("write-failed");
  }
  if (!result.ok) {
    if (result.reason === "count-changed") {
      // The page counts again, so the preview shows the new numbers.
      refreshPages();
    }
    if (result.reason === "kind-mixes-splits") {
      return categoryMergeErrorState(result.reason, result.transactions);
    }
    return categoryMergeErrorState(result.reason);
  }
  const href = await treeAfterSuggestions(db.db);
  refreshPages();
  redirect(href);
}
