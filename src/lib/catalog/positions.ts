// The order of the siblings of a category: the children of one root, or the
// roots. Positions are always contiguous from 0, so the order is a list of IDs
// and a category's position is its index in it. A change of the order
// (`moveInOrder`), a delete (`withoutItem`) or, later, a move to another
// parent gives the new list, and the write gives every sibling its index
// (`renumberSiblings` in `category-write.ts`).
//
// Pure, without imports, so the unit tests and the write can load it.

/** Which way a category moves among its siblings. */
export type MoveDirection = "up" | "down";

/**
 * The order with `id` swapped with its neighbour above (`up`) or below
 * (`down`), and the positions it moves from and to; null when it is already
 * first (up) or last (down), or not in the list.
 */
export function moveInOrder<Id>(
  order: readonly Id[],
  id: Id,
  direction: MoveDirection,
): { order: Id[]; from: number; to: number } | null {
  const from = order.indexOf(id);
  if (from === -1) {
    return null;
  }
  const to = direction === "up" ? from - 1 : from + 1;
  if (to < 0 || to >= order.length) {
    return null;
  }
  const moved = [...order];
  moved[from] = order[to];
  moved[to] = id;
  return { order: moved, from, to };
}

/** The order without `id`: the siblings that stay after a delete or a move away. */
export function withoutItem<Id>(order: readonly Id[], id: Id): Id[] {
  return order.filter((item) => item !== id);
}

/**
 * The positions to set, in order: each item with its index. Only the items
 * whose position changes need a write, but a renumbering moves them all
 * through temporary positions first, since `(parent_id, position)` is unique
 * and the constraint is not deferred.
 */
export function contiguousPositions<Id>(order: readonly Id[]): { id: Id; position: number }[] {
  return order.map((id, position) => ({ id, position }));
}
