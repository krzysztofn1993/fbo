import { describe, expect, it } from "vitest";

import { contiguousPositions, moveInOrder, withoutItem } from "@/lib/catalog/positions";

describe("moveInOrder", () => {
  const order = ["a", "b", "c"];

  it("swaps an item with the one above it or below it", () => {
    expect(moveInOrder(order, "b", "up")).toEqual({ order: ["b", "a", "c"], from: 1, to: 0 });
    expect(moveInOrder(order, "b", "down")).toEqual({ order: ["a", "c", "b"], from: 1, to: 2 });
    expect(moveInOrder(order, "c", "up")).toEqual({ order: ["a", "c", "b"], from: 2, to: 1 });
  });

  it("gives null for the first item up, the last down and an item not in the list", () => {
    expect(moveInOrder(order, "a", "up")).toBeNull();
    expect(moveInOrder(order, "c", "down")).toBeNull();
    expect(moveInOrder(order, "d", "up")).toBeNull();
    expect(moveInOrder(["a"], "a", "down")).toBeNull();
  });

  it("leaves the list given as it is", () => {
    moveInOrder(order, "b", "up");
    expect(order).toEqual(["a", "b", "c"]);
  });
});

describe("withoutItem and contiguousPositions", () => {
  it("close the gap an item leaves, from 0", () => {
    const rest = withoutItem(["a", "b", "c"], "b");
    expect(rest).toEqual(["a", "c"]);
    expect(contiguousPositions(rest)).toEqual([
      { id: "a", position: 0 },
      { id: "c", position: 1 },
    ]);
    expect(contiguousPositions([])).toEqual([]);
  });
});
