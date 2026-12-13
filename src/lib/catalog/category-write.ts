// Writes the category tree: adds a root or a subcategory, edits one (name,
// kind, labels), moves one up or down among its siblings, moves one to another
// place in the tree and deletes one nothing points at. Each write runs in one
// database transaction and appends its entries to the history of decisions in
// it (`category_created`, `category_updated`, `category_labels_enabled`,
// `category_labels_disabled`, `category_reordered`, `category_moved`,
// `category_deleted`, each about the category), so a change without its
// entry, or an entry without its change, cannot be committed. A merge of two
// categories has its own module (`category-merge-write.ts`). A refused write
// returns its reason as a value and writes nothing, and so does an edit that
// changes no field.
//
// The rules of the tree: two levels, a subcategory only under a root that is
// neither labeled (a labeled category takes labels instead of subcategories)
// nor holds parts (its parts could no longer be chosen; they are moved or the
// category merged first) nor items of the plan (items of budgets, terms of
// fixed items, `countPlanItems`, for the same reason), labels only on a root
// without subcategories, names unique among the siblings regardless of case
// (`checkCategoryName` for the rest). The built-in category keeps what the app
// recognises it by: its kind and its labels stay, and it is not deleted; its
// name may change. Turning the labels of a category on gives every part
// without a label the label `UNLABELED_PART_LABEL`; turning them off is
// allowed while no part has any other label (any case), and takes that label
// away again; either way the version of every transaction whose parts changed
// moves on. The columns of other areas that follow the labels
// (`LABEL_REFERENCES` with `toggle`: items of budgets, terms of fixed items)
// follow the same rule in the same write, and a refusal counts their rows
// beside the parts; a frozen copy of a label (the match of an occurrence of a
// fixed item) is left as it is. A new kind is refused while an approved
// transaction would then have a split that mixes kinds (`splitsMixingKinds`),
// which the rule of a split never lets through; items of the plan do not stop
// it: one in a category that is no longer planned shows in the group "Do
// poprawy" of its budget.
//
// Positions of siblings are contiguous from 0: a new category, and a category
// moved under another root or to the level of the roots, goes at the end, and
// a change of the order, a move away or a delete renumbers the siblings
// (`renumberSiblings`) through temporary positions, since the unique
// `(parent_id, position)` is not deferred. The rows of the siblings, with the
// root they are under when the write checks it, are locked first, in one
// statement by ascending ID, so two writes to one group of siblings wait for
// each other and always lock in the same order; the siblings are read again
// after the lock (`lockSiblings`), since a lock that waited does not see a
// sibling the other write added. A move to another place checks the rules of the tree with
// `categoryMoveProblem` (`category-move-queries.ts`), the same check the move
// page previews.
//
// Locks follow the order of every write that touches transactions and a
// catalog record: an edit that turns labels on or off locks the transactions
// with parts in the category first (`FOR UPDATE`, by ascending ID), then the
// category (`FOR UPDATE`), and refuses with `stale` when a transaction outside
// the locked set got a part in the category in between. Every other write
// locks catalog rows only and never waits for a transaction. A write of parts
// locks the category it checks too (`FOR KEY SHARE`, `lockPartCategories` in
// `src/lib/transactions/part-category.ts`), which conflicts with `FOR UPDATE`:
// a part checked before an edit of the category commits waits for it and is
// checked again, and an edit waits for a part write and then counts its part.
// So no part goes into a root that gets its first subcategory, a labeled
// category without a label, or a category whose kind would mix the kinds of an
// approved split.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import {
  and,
  asc,
  count,
  eq,
  getTableName,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { countPlanItems, hasPlanItems, type PlanItemCounts } from "../budget/catalog-queries.ts";
import { type categoryKind, categories, transactionParts, transactions } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import { uuidIn } from "../db/uuid-any.ts";
import type { NewHistoryEntry } from "../history/entries.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { CategoryId, TransactionId } from "../ids.ts";
import { NEXT_VERSION } from "../transactions/transaction-version-write.ts";
import { countCategoryRules } from "../rules/queries.ts";
import { type CategoryNameProblem, checkCategoryName } from "./category-fields.ts";
import { labelKeySql } from "./label-sql.ts";
import { labelKey, UNLABELED_PART_LABEL } from "./labels.ts";
import { type CategoryMoveRefusal, categoryMoveProblem } from "./category-move-queries.ts";
import { contiguousPositions, type MoveDirection, moveInOrder, withoutItem } from "./positions.ts";
import { countReferences, labelToggleRows, splitsMixingKinds } from "./queries.ts";
import { CATEGORY_REFERENCES, LABEL_REFERENCES } from "./references.ts";

export type CategoryKind = (typeof categoryKind.enumValues)[number];

/** The fields of a new category as a form gives them; the name as typed. */
export type NewCategoryInput = {
  /** The root the category goes under; null for a new root. */
  parentId: CategoryId | null;
  name: string;
  kind: CategoryKind;
  /** Whether it takes labels; only a root can. */
  labeled: boolean;
};

/** Why a category cannot be added. */
export type CreateCategoryProblem =
  | CategoryNameProblem
  | "name-taken"
  | "parent-not-found"
  | "parent-not-root"
  | "parent-labeled"
  | "parent-has-parts"
  | "parent-has-plan-items"
  | "labeled-needs-root";

/**
 * A root refused because it holds items of the plan, with how many, so the
 * message can say so.
 */
export type ParentHasPlanItems = { reason: "parent-has-plan-items" } & PlanItemCounts;

export type CreateCategoryResult =
  | { ok: true; id: CategoryId }
  | { ok: false; reason: Exclude<CreateCategoryProblem, "parent-has-plan-items"> }
  | ({ ok: false } & ParentHasPlanItems);

/** The fields of a category as the edit form gives them; the name as typed. */
export type UpdateCategoryInput = {
  id: CategoryId;
  name: string;
  kind: CategoryKind;
  labeled: boolean;
};

/** Why an edit of a category is refused. */
export type UpdateCategoryProblem =
  | CategoryNameProblem
  | "name-taken"
  | "not-found"
  | "builtin-locked"
  | "labeled-needs-root"
  | "labeled-has-children"
  | "labels-in-use"
  | "kind-mixes-splits"
  | "stale";

/** The rows of a column of labels of another area, in a refusal or an entry. */
export type LabelReferenceRows = { table: string; rows: number };

/**
 * Labels turned off while rows have labels other than `UNLABELED_PART_LABEL`:
 * how many parts, and for each column of another area with any, how many rows.
 */
export type LabelsInUse = {
  reason: "labels-in-use";
  parts: number;
  references: LabelReferenceRows[];
};

/**
 * `changed: false` for an edit that changes no field: nothing written, no
 * entry. A new kind that would mix the kinds of approved splits is refused
 * with the number of those transactions, and labels that are still in use
 * with the rows that use them.
 */
export type UpdateCategoryResult =
  | { ok: true; changed: boolean }
  | { ok: false; reason: Exclude<UpdateCategoryProblem, "kind-mixes-splits" | "labels-in-use"> }
  | { ok: false; reason: "kind-mixes-splits"; transactions: number }
  | ({ ok: false } & LabelsInUse);

/** `changed: false` for a category already first (up) or last (down): nothing written. */
export type MoveCategoryResult = { ok: true; changed: boolean } | { ok: false; reason: "not-found" };

/** A category to move: under the root `newParentId`, or to the level of the roots (null). */
export type CategoryMoveInput = { id: CategoryId; newParentId: CategoryId | null };

export type CategoryMoveResult = { ok: true } | ({ ok: false } & CategoryMoveRefusal);

/**
 * Why a category is not deleted. `has-rules`: rules not deleted suggest it,
 * counted in `rules` of the result.
 */
export type DeleteCategoryProblem = "not-found" | "builtin" | "has-children" | "has-rules" | "in-use";

export type DeleteCategoryResult =
  | { ok: true }
  | { ok: false; reason: "has-rules"; rules: number }
  | { ok: false; reason: Exclude<DeleteCategoryProblem, "has-rules"> };

/** The siblings of a category: the children of `parentId`, or the roots for null. */
function siblingsOf(parentId: CategoryId | null): SQL {
  return parentId === null ? isNull(categories.parentId) : eq(categories.parentId, parentId);
}

/**
 * Locks the siblings under `parentId` (the roots for null), together with the
 * categories `also` (such as the root they are under), in one statement by
 * ascending ID, and gives the siblings in the order of their positions, read
 * again after the lock: a lock that waited for another write sees only the
 * rows that were there when it started, not a sibling that write added.
 */
async function lockSiblings(
  tx: DbTransaction,
  parentId: CategoryId | null,
  also: readonly CategoryId[] = [],
): Promise<{ id: CategoryId; position: number }[]> {
  await tx
    .select({ id: categories.id })
    .from(categories)
    .where(
      also.length === 0
        ? siblingsOf(parentId)
        : or(siblingsOf(parentId), inArray(categories.id, [...also])),
    )
    .orderBy(asc(categories.id))
    .for("update");
  return tx
    .select({ id: categories.id, position: categories.position })
    .from(categories)
    .where(siblingsOf(parentId))
    .orderBy(asc(categories.position));
}

/**
 * Whether a sibling under `parentId` other than `exceptId` has the name
 * `name`, regardless of case, as the unique index compares names (`lower`).
 */
async function nameTaken(
  tx: DbTransaction,
  parentId: CategoryId | null,
  name: string,
  exceptId?: CategoryId,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        siblingsOf(parentId),
        sql`lower(${categories.name}) = lower(${name})`,
        exceptId === undefined ? undefined : ne(categories.id, exceptId),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** How many rows of `table` have `where`. */
async function countWhere(
  tx: DbTransaction,
  table: typeof categories | typeof transactionParts,
  where: SQL | undefined,
): Promise<number> {
  const [row] = await tx.select({ rows: count() }).from(table).where(where);
  return row?.rows ?? 0;
}

/**
 * Gives the siblings in `order` the positions 0, 1, 2… in that order. The
 * list is the whole group of siblings: every row of the group moves first
 * above the highest position it uses, then to its index, two statements in
 * the open transaction, since `(parent_id, position)` is unique and not
 * deferred. The caller has locked the rows.
 */
export async function renumberSiblings(
  tx: DbTransaction,
  order: readonly CategoryId[],
): Promise<void> {
  if (order.length === 0) {
    return;
  }
  const ids = [...order];
  await tx
    .update(categories)
    .set({
      position: sql`${categories.position} + (select max(inner_categories.position) + 1
        from ${categories} as inner_categories
        where ${inArray(sql`inner_categories.id`, ids)})`,
    })
    .where(inArray(categories.id, ids));
  const positions = sql.join(
    contiguousPositions(ids).map(
      ({ id, position }) => sql`when ${id}::uuid then ${position}::integer`,
    ),
    sql` `,
  );
  await tx
    .update(categories)
    .set({ position: sql`case ${categories.id} ${positions} end` })
    .where(inArray(categories.id, ids));
}

/** Adds a category with the fields of `input` at the end of its siblings and gives its ID. */
export async function createCategory(
  db: NodePgDatabase,
  input: NewCategoryInput,
): Promise<CreateCategoryResult> {
  const name = checkCategoryName(input.name);
  if (!name.ok) {
    return name;
  }
  if (input.labeled && input.parentId !== null) {
    return { ok: false, reason: "labeled-needs-root" };
  }
  const { parentId } = input;
  return db.transaction(async (tx): Promise<CreateCategoryResult> => {
    // The root a subcategory goes under is locked with its children: a part
    // write locks it too (`FOR KEY SHARE`), and so does a write of an item of
    // the plan, so a part or an item checked against it before this write
    // commits waits and is refused then, and one already in it is counted
    // below.
    const siblings = await lockSiblings(tx, parentId, parentId === null ? [] : [parentId]);
    if (parentId !== null) {
      const [parent] = await tx
        .select({ parentId: categories.parentId, type: categories.type })
        .from(categories)
        .where(eq(categories.id, parentId));
      if (parent === undefined) {
        return { ok: false, reason: "parent-not-found" };
      }
      if (parent.parentId !== null) {
        return { ok: false, reason: "parent-not-root" };
      }
      if (parent.type === "labeled") {
        return { ok: false, reason: "parent-labeled" };
      }
      if ((await countWhere(tx, transactionParts, eq(transactionParts.categoryId, parentId))) > 0) {
        return { ok: false, reason: "parent-has-parts" };
      }
      const planItems = await countPlanItems(tx, parentId);
      if (hasPlanItems(planItems)) {
        return { ok: false, reason: "parent-has-plan-items", ...planItems };
      }
    }
    if (await nameTaken(tx, parentId, name.name)) {
      return { ok: false, reason: "name-taken" };
    }

    const type = input.labeled ? "labeled" : "standard";
    const position = siblings.length === 0 ? 0 : siblings[siblings.length - 1].position + 1;
    const [row] = await tx
      .insert(categories)
      .values({ parentId, name: name.name, kind: input.kind, type, position })
      .returning({ id: categories.id });
    await appendHistoryEntry(tx, {
      kind: "category_created",
      source: "manual",
      transactionId: null,
      details: { categoryId: row.id, parentId, kind: input.kind, type },
    });
    return { ok: true, id: row.id };
  });
}

/**
 * Locks the transactions with a part in the category `id`, by ascending ID,
 * and gives their IDs.
 */
async function lockCategoryTransactions(
  tx: DbTransaction,
  id: CategoryId,
): Promise<Set<TransactionId>> {
  const rows = await tx
    .select({ id: transactions.id })
    .from(transactions)
    .where(
      inArray(
        transactions.id,
        tx
          .select({ id: transactionParts.transactionId })
          .from(transactionParts)
          .where(eq(transactionParts.categoryId, id)),
      ),
    )
    .orderBy(asc(transactions.id))
    .for("update");
  return new Set(rows.map((row) => row.id));
}

/** The fields of a category an edit reads under its lock. */
async function readCategory(tx: DbTransaction, id: CategoryId, lock: boolean) {
  const query = tx
    .select({
      parentId: categories.parentId,
      name: categories.name,
      kind: categories.kind,
      type: categories.type,
      builtinRole: categories.builtinRole,
    })
    .from(categories)
    .where(eq(categories.id, id));
  const [row] = lock ? await query.for("update") : await query;
  return row;
}

/**
 * Gives the category `id` the fields of `input`. Only the fields that differ
 * are written and recorded; the very same fields write nothing and give
 * `changed: false`. A change of the name is a change, also of its case only.
 */
export async function updateCategory(
  db: NodePgDatabase,
  input: UpdateCategoryInput,
): Promise<UpdateCategoryResult> {
  return db.transaction(async (tx): Promise<UpdateCategoryResult> => {
    const before = await readCategory(tx, input.id, false);
    if (before === undefined) {
      return { ok: false, reason: "not-found" };
    }
    // A change of the labels writes parts, so their transactions are locked
    // before the category.
    const labelsChange = (before.type === "labeled") !== input.labeled;
    const locked = labelsChange
      ? await lockCategoryTransactions(tx, input.id)
      : new Set<TransactionId>();
    const category = await readCategory(tx, input.id, true);
    if (category === undefined) {
      return { ok: false, reason: "not-found" };
    }
    // Its labels turned on or off by another write between the two reads.
    if ((category.type === "labeled") !== input.labeled && !labelsChange) {
      return { ok: false, reason: "stale" };
    }
    if ((category.type === "labeled") === input.labeled && labelsChange) {
      return { ok: false, reason: "stale" };
    }

    // The name is checked only when it changes: the migration from the old
    // version limits no length.
    let name = category.name;
    if (input.name.trim() !== category.name) {
      const checked = checkCategoryName(input.name);
      if (!checked.ok) {
        return checked;
      }
      if (await nameTaken(tx, category.parentId, checked.name, input.id)) {
        return { ok: false, reason: "name-taken" };
      }
      name = checked.name;
    }
    const kindChanged = input.kind !== category.kind;
    if (category.builtinRole !== null && (kindChanged || labelsChange)) {
      return { ok: false, reason: "builtin-locked" };
    }
    // Counted under the lock of the category, which keeps parts out of it
    // until the commit (a part write locks it too).
    if (kindChanged) {
      const mixed = await splitsMixingKinds(tx, input.id, input.kind);
      if (mixed > 0) {
        return { ok: false, reason: "kind-mixes-splits", transactions: mixed };
      }
    }

    const inCategory = eq(transactionParts.categoryId, input.id);
    if (labelsChange && input.labeled) {
      if (category.parentId !== null) {
        return { ok: false, reason: "labeled-needs-root" };
      }
      if ((await countWhere(tx, categories, eq(categories.parentId, input.id))) > 0) {
        return { ok: false, reason: "labeled-has-children" };
      }
    }
    if (labelsChange && !input.labeled) {
      const otherLabels = await countWhere(
        tx,
        transactionParts,
        and(
          inCategory,
          isNotNull(transactionParts.label),
          ne(labelKeySql(transactionParts.label), labelKey(UNLABELED_PART_LABEL)),
        ),
      );
      // The rows of other areas that follow the labels, counted under the
      // lock of the category, which keeps their writes out until the commit
      // (they lock it `FOR KEY SHARE`).
      const otherPlanLabels = (await labelToggleRows(tx, input.id)).flatMap((rows) =>
        rows.otherLabel > 0 ? [{ table: rows.table, rows: rows.otherLabel }] : [],
      );
      if (otherLabels > 0 || otherPlanLabels.length > 0) {
        return {
          ok: false,
          reason: "labels-in-use",
          parts: otherLabels,
          references: otherPlanLabels,
        };
      }
    }
    if (labelsChange) {
      // A part another write put in the category before its lock, on a
      // transaction this write has not locked.
      const holders = await tx
        .selectDistinct({ id: transactionParts.transactionId })
        .from(transactionParts)
        .where(inCategory);
      if (holders.some((row) => !locked.has(row.id))) {
        return { ok: false, reason: "stale" };
      }
    }

    const nameChanged = name !== category.name;
    if (!nameChanged && !kindChanged && !labelsChange) {
      return { ok: true, changed: false };
    }
    const type = input.labeled ? "labeled" : "standard";
    await tx
      .update(categories)
      .set({ name, kind: input.kind, type, updatedAt: sql`now()` })
      .where(eq(categories.id, input.id));

    const entries: NewHistoryEntry[] = [];
    if (nameChanged || kindChanged) {
      entries.push({
        kind: "category_updated",
        source: "manual",
        transactionId: null,
        details: {
          categoryId: input.id,
          nameChanged,
          before: kindChanged ? { kind: category.kind } : {},
          after: kindChanged ? { kind: input.kind } : {},
        },
      });
    }
    if (labelsChange) {
      const changed = await tx
        .update(transactionParts)
        .set(
          input.labeled
            ? { label: UNLABELED_PART_LABEL, updatedAt: sql`now()` }
            : { label: null, updatedAt: sql`now()` },
        )
        .where(
          and(
            inCategory,
            input.labeled ? isNull(transactionParts.label) : isNotNull(transactionParts.label),
          ),
        )
        .returning({ transactionId: transactionParts.transactionId });
      const touched = [...new Set(changed.map((row) => row.transactionId))];
      if (touched.length > 0) {
        await tx
          .update(transactions)
          .set({ updatedAt: NEXT_VERSION })
          .where(uuidIn(transactions.id, touched));
      }
      const references = await toggleLabelReferences(tx, input.id, input.labeled);
      entries.push({
        kind: input.labeled ? "category_labels_enabled" : "category_labels_disabled",
        source: "manual",
        transactionId: null,
        details: {
          categoryId: input.id,
          parts: changed.length,
          // Only when a row of another area changed; an entry without them is
          // also how entries from before the plan read.
          ...(references.some((reference) => reference.updated > 0) ? { references } : {}),
        },
      });
    }
    for (const entry of entries) {
      await appendHistoryEntry(tx, entry);
    }
    return { ok: true, changed: true };
  });
}

/**
 * Turns the labels of the rows of the category `categoryId` on or off in the
 * columns of `LABEL_REFERENCES` that follow them (`toggle`), inside the open
 * transaction of the edit, and gives how many rows of each column changed.
 * The edit has refused before while a row has another label.
 */
async function toggleLabelReferences(
  tx: DbTransaction,
  categoryId: CategoryId,
  labeled: boolean,
): Promise<{ table: string; updated: number }[]> {
  const unlabeledKey = labelKey(UNLABELED_PART_LABEL);
  const changed: { table: string; updated: number }[] = [];
  for (const reference of LABEL_REFERENCES) {
    const { toggle } = reference;
    if (toggle === undefined) {
      continue;
    }
    const table = getTableName(reference.table);
    if (toggle !== true) {
      changed.push({ table, updated: await toggle(tx, { categoryId, labeled }) });
      continue;
    }
    const column = sql.identifier(reference.column.name);
    const result = labeled
      ? await tx.execute(
          sql`UPDATE ${reference.table} SET ${column} = ${UNLABELED_PART_LABEL}
            WHERE ${reference.categoryColumn} = ${categoryId} AND ${reference.column} IS NULL`,
        )
      : await tx.execute(
          sql`UPDATE ${reference.table} SET ${column} = NULL
            WHERE ${reference.categoryColumn} = ${categoryId}
              AND ${labelKeySql(reference.column)} = ${unlabeledKey}`,
        );
    changed.push({ table, updated: result.rowCount ?? 0 });
  }
  return changed;
}

/** Swaps the category `id` with its neighbour in `direction` among its siblings. */
async function swapWithNeighbour(
  db: NodePgDatabase,
  id: CategoryId,
  direction: MoveDirection,
): Promise<MoveCategoryResult> {
  return db.transaction(async (tx): Promise<MoveCategoryResult> => {
    const [category] = await tx
      .select({ parentId: categories.parentId })
      .from(categories)
      .where(eq(categories.id, id));
    if (category === undefined) {
      return { ok: false, reason: "not-found" };
    }
    const siblings = await lockSiblings(tx, category.parentId);
    const current = siblings.find((sibling) => sibling.id === id);
    if (current === undefined) {
      // Deleted, or moved under another root, before the lock.
      return { ok: false, reason: "not-found" };
    }
    const moved = moveInOrder(
      siblings.map((sibling) => sibling.id),
      id,
      direction,
    );
    if (moved === null) {
      return { ok: true, changed: false };
    }
    await renumberSiblings(tx, moved.order);
    await appendHistoryEntry(tx, {
      kind: "category_reordered",
      source: "manual",
      transactionId: null,
      details: { categoryId: id, fromPosition: current.position, toPosition: moved.to },
    });
    return { ok: true, changed: true };
  });
}

/** Moves the category `id` one place up among its siblings: before the one above it. */
export async function moveCategoryUp(
  db: NodePgDatabase,
  input: { id: CategoryId },
): Promise<MoveCategoryResult> {
  return swapWithNeighbour(db, input.id, "up");
}

/** Moves the category `id` one place down among its siblings: after the one below it. */
export async function moveCategoryDown(
  db: NodePgDatabase,
  input: { id: CategoryId },
): Promise<MoveCategoryResult> {
  return swapWithNeighbour(db, input.id, "down");
}

/**
 * Moves the category `id` under the root `newParentId`, or to the level of
 * the roots for null, at the end of its new siblings, when the rules of the
 * tree allow it (`categoryMoveProblem`); its old siblings close the gap. Its
 * kind, labels and parts stay. Locks the category, its old and new siblings
 * and the new root, by ascending ID, before it checks.
 */
export async function moveCategory(
  db: NodePgDatabase,
  input: CategoryMoveInput,
): Promise<CategoryMoveResult> {
  const { id, newParentId } = input;
  return db.transaction(async (tx): Promise<CategoryMoveResult> => {
    const [placed] = await tx
      .select({ parentId: categories.parentId })
      .from(categories)
      .where(eq(categories.id, id));
    if (placed === undefined) {
      return { ok: false, reason: "not-found" };
    }
    // The new root is locked with both groups of siblings: a part write locks
    // it too (`FOR KEY SHARE`), so no part goes into it before the move
    // commits, and a part already in it is counted by the check below.
    const group = or(
      eq(categories.id, id),
      newParentId === null ? undefined : eq(categories.id, newParentId),
      siblingsOf(placed.parentId),
      siblingsOf(newParentId),
    );
    await tx
      .select({ id: categories.id })
      .from(categories)
      .where(group)
      .orderBy(asc(categories.id))
      .for("update");
    // Read again after the lock, which does not see a sibling another write
    // added while this one waited.
    const locked = await tx
      .select({
        id: categories.id,
        parentId: categories.parentId,
        position: categories.position,
      })
      .from(categories)
      .where(group);
    const oldSiblings = locked
      .filter((row) => row.parentId === placed.parentId)
      .sort((a, b) => a.position - b.position);
    if (!oldSiblings.some((row) => row.id === id)) {
      // Deleted, or moved elsewhere, before the lock.
      return { ok: false, reason: "not-found" };
    }
    const category = await readCategory(tx, id, false);
    if (category === undefined) {
      return { ok: false, reason: "not-found" };
    }
    const refusal = await categoryMoveProblem(tx, { id, ...category }, newParentId);
    if (refusal !== null) {
      return { ok: false, ...refusal };
    }

    const newSiblings = locked.filter((row) => row.parentId === newParentId);
    const position = newSiblings.reduce((last, row) => Math.max(last, row.position + 1), 0);
    await tx
      .update(categories)
      .set({ parentId: newParentId, position, updatedAt: sql`now()` })
      .where(eq(categories.id, id));
    await renumberSiblings(
      tx,
      withoutItem(
        oldSiblings.map((row) => row.id),
        id,
      ),
    );
    await appendHistoryEntry(tx, {
      kind: "category_moved",
      source: "manual",
      transactionId: null,
      details: {
        categoryId: id,
        fromParentId: placed.parentId,
        toParentId: newParentId,
      },
    });
    return { ok: true };
  });
}

/**
 * Deletes the rows that point at the category `id` through a column of
 * `CATEGORY_REFERENCES` with `inUseWhen` and do not count as use (the
 * finished proposals of the chat), inside the open database transaction of
 * its delete, so the category can go.
 */
async function deleteUnusedReferences(tx: DbTransaction, id: CategoryId): Promise<void> {
  for (const reference of CATEGORY_REFERENCES) {
    if (
      (reference.rule === "repoint" || reference.rule === "repoint-label") &&
      reference.inUseWhen !== undefined
    ) {
      await tx
        .delete(reference.column.table)
        .where(and(eq(reference.column, id), sql`(${reference.inUseWhen}) IS NOT TRUE`));
    }
  }
}

/**
 * Deletes the category `id` when it is not built in, has no subcategories, no
 * rule not deleted suggests it (`has-rules`, with their number) and no other
 * row in use points at it (`CATEGORY_REFERENCES`): no part, no old category it
 * was made from, no classification result of the old version, no pending
 * proposal of the chat. Rows that do not count as use (`inUseWhen`: the
 * finished proposals of the chat, the deleted rules) are deleted with it, and
 * its entry says nothing of them. Its siblings close the gap. Its entry keeps a snapshot of
 * its name.
 */
export async function deleteCategory(
  db: NodePgDatabase,
  input: { id: CategoryId },
): Promise<DeleteCategoryResult> {
  return db.transaction(async (tx): Promise<DeleteCategoryResult> => {
    const [placed] = await tx
      .select({ parentId: categories.parentId })
      .from(categories)
      .where(eq(categories.id, input.id));
    if (placed === undefined) {
      return { ok: false, reason: "not-found" };
    }
    const siblings = await lockSiblings(tx, placed.parentId);
    if (!siblings.some((sibling) => sibling.id === input.id)) {
      return { ok: false, reason: "not-found" };
    }
    const category = await readCategory(tx, input.id, false);
    if (category === undefined) {
      return { ok: false, reason: "not-found" };
    }
    if (category.builtinRole !== null) {
      return { ok: false, reason: "builtin" };
    }
    if ((await countWhere(tx, categories, eq(categories.parentId, input.id))) > 0) {
      return { ok: false, reason: "has-children" };
    }
    // Before the other rows, so the refusal names the rules and leads to them.
    const rules = await countCategoryRules(tx, input.id);
    if (rules > 0) {
      return { ok: false, reason: "has-rules", rules };
    }
    if ((await countReferences(tx, CATEGORY_REFERENCES, input.id)) > 0) {
      return { ok: false, reason: "in-use" };
    }

    await deleteUnusedReferences(tx, input.id);
    await tx.delete(categories).where(eq(categories.id, input.id));
    await renumberSiblings(
      tx,
      withoutItem(
        siblings.map((sibling) => sibling.id),
        input.id,
      ),
    );
    await appendHistoryEntry(tx, {
      kind: "category_deleted",
      source: "manual",
      transactionId: null,
      details: { categoryId: input.id, removedName: category.name },
    });
    return { ok: true };
  });
}
