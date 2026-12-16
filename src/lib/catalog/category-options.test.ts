import { describe, expect, it } from "vitest";

import {
  categoryApprovalOptions,
  categoryFilterOptions,
  categoryMergeTargetOptions,
  categoryMoveParentOptions,
  foldForSearch,
  matchesSearch,
} from "@/lib/catalog/category-options";
import type { RootCategoryNode } from "@/lib/catalog/queries";
import { type CategoryId, CategoryIdSchema } from "@/lib/ids";

const categoryId = (n: number) =>
  CategoryIdSchema.parse(`01900000-0000-7000-8000-0000000002${String(n).padStart(2, "0")}`);

// Made-up tree in the order `listCategoryTree` gives: roots by position, each
// with its subcategories by position.
const tree: RootCategoryNode[] = [
  {
    id: categoryId(1),
    name: "Kategoria B",
    kind: "expense",
    type: "standard",
    children: [
      { id: categoryId(2), name: "Podkategoria 2", kind: "expense", type: "standard" },
      { id: categoryId(3), name: "Podkategoria 1", kind: "expense", type: "standard" },
    ],
  },
  { id: categoryId(4), name: "Kategoria A", kind: "expense", type: "labeled", children: [] },
  {
    id: categoryId(5),
    name: "Kategoria C",
    kind: "income",
    type: "standard",
    children: [{ id: categoryId(6), name: "Podkategoria 3", kind: "income", type: "standard" }],
  },
];

describe("categoryFilterOptions", () => {
  it("lists each root and then its subcategories, in the order of the tree", () => {
    expect(categoryFilterOptions(tree)).toEqual([
      { id: categoryId(1), label: "Kategoria B" },
      { id: categoryId(2), label: "Kategoria B / Podkategoria 2" },
      { id: categoryId(3), label: "Kategoria B / Podkategoria 1" },
      { id: categoryId(4), label: "Kategoria A" },
      { id: categoryId(5), label: "Kategoria C" },
      { id: categoryId(6), label: "Kategoria C / Podkategoria 3" },
    ]);
  });

  it("offers a root without subcategories as one option", () => {
    expect(categoryFilterOptions([tree[1]])).toEqual([{ id: categoryId(4), label: "Kategoria A" }]);
  });

  it("gives no options for an empty tree", () => {
    expect(categoryFilterOptions([])).toEqual([]);
  });
});

describe("categoryApprovalOptions", () => {
  it("lists the selectable categories with their type and kind, in the order of the tree", () => {
    expect(categoryApprovalOptions(tree)).toEqual([
      {
        id: categoryId(2),
        label: "Kategoria B / Podkategoria 2",
        type: "standard",
        kind: "expense",
      },
      {
        id: categoryId(3),
        label: "Kategoria B / Podkategoria 1",
        type: "standard",
        kind: "expense",
      },
      { id: categoryId(4), label: "Kategoria A", type: "labeled", kind: "expense" },
      {
        id: categoryId(6),
        label: "Kategoria C / Podkategoria 3",
        type: "standard",
        kind: "income",
      },
    ]);
  });

  it("gives a subcategory its own kind, not the kind of its root", () => {
    const root: RootCategoryNode = {
      id: categoryId(8),
      name: "Kategoria E",
      kind: "expense",
      type: "standard",
      children: [{ id: categoryId(9), name: "Podkategoria 4", kind: "transfer", type: "standard" }],
    };
    expect(categoryApprovalOptions([root])).toEqual([
      { id: categoryId(9), label: "Kategoria E / Podkategoria 4", type: "standard", kind: "transfer" },
    ]);
  });

  it("offers a root without subcategories, labeled or not, and leaves out a root with them", () => {
    const standardRoot: RootCategoryNode = {
      id: categoryId(7),
      name: "Kategoria D",
      kind: "expense",
      type: "standard",
      children: [],
    };
    expect(categoryApprovalOptions([standardRoot, tree[1]])).toEqual([
      { id: categoryId(7), label: "Kategoria D", type: "standard", kind: "expense" },
      { id: categoryId(4), label: "Kategoria A", type: "labeled", kind: "expense" },
    ]);
    expect(categoryApprovalOptions([tree[0]]).map((option) => option.id)).not.toContain(
      categoryId(1),
    );
  });

  it("gives a labeled category the labels it uses, and no other category any", () => {
    const labels = new Map([
      [categoryId(4), ["Etykieta 1", "Etykieta 2"]],
      // A category that is not labeled gets none, whatever the map says.
      [categoryId(6), ["Etykieta 3"]],
    ]);
    const options = categoryApprovalOptions(tree, labels);
    expect(options.find((option) => option.id === categoryId(4))).toEqual({
      id: categoryId(4),
      label: "Kategoria A",
      type: "labeled",
      kind: "expense",
      labels: ["Etykieta 1", "Etykieta 2"],
    });
    expect(options.filter((option) => option.labels !== undefined)).toHaveLength(1);
    expect(categoryApprovalOptions(tree, new Map())[2]).not.toHaveProperty("labels");
  });

  it("gives no options for an empty tree", () => {
    expect(categoryApprovalOptions([])).toEqual([]);
  });
});

describe("categoryMoveParentOptions", () => {
  const none = { withParts: new Set<CategoryId>(), withPlanItems: new Set<CategoryId>() };
  // The tree with a fourth root after the others, standard and empty.
  const roots: RootCategoryNode[] = [
    ...tree,
    { id: categoryId(7), name: "Kategoria D", kind: "expense", type: "standard", children: [] },
  ];

  it("leaves out the category itself and the root it is under now", () => {
    const options = categoryMoveParentOptions(
      roots,
      { id: categoryId(2), parentId: categoryId(1) },
      none,
    );
    expect(options.map((option) => option.id)).not.toContain(categoryId(1));
    expect(
      categoryMoveParentOptions(roots, { id: categoryId(7), parentId: null }, none).map(
        (option) => option.id,
      ),
    ).not.toContain(categoryId(7));
  });

  it("lists every other root in the order of the tree, an available one with no reason", () => {
    expect(
      categoryMoveParentOptions(roots, { id: categoryId(2), parentId: categoryId(1) }, none),
    ).toEqual([
      { id: categoryId(4), label: "Kategoria A", blockedBy: ["labeled"] },
      { id: categoryId(5), label: "Kategoria C", blockedBy: [] },
      { id: categoryId(7), label: "Kategoria D", blockedBy: [] },
    ]);
    expect(
      categoryMoveParentOptions(roots, { id: categoryId(7), parentId: null }, none),
    ).toEqual([
      { id: categoryId(1), label: "Kategoria B", blockedBy: [] },
      { id: categoryId(4), label: "Kategoria A", blockedBy: ["labeled"] },
      { id: categoryId(5), label: "Kategoria C", blockedBy: [] },
    ]);
  });

  it("gives each reason alone", () => {
    const options = categoryMoveParentOptions(
      roots,
      { id: categoryId(2), parentId: categoryId(1) },
      { withParts: new Set([categoryId(5)]), withPlanItems: new Set([categoryId(7)]) },
    );
    expect(options).toEqual([
      { id: categoryId(4), label: "Kategoria A", blockedBy: ["labeled"] },
      { id: categoryId(5), label: "Kategoria C", blockedBy: ["has-parts"] },
      { id: categoryId(7), label: "Kategoria D", blockedBy: ["has-plan-items"] },
    ]);
  });

  it("gives every reason of a root in the order labeled, parts, plan items", () => {
    const options = categoryMoveParentOptions(
      roots,
      { id: categoryId(7), parentId: null },
      {
        withParts: new Set([categoryId(4)]),
        withPlanItems: new Set([categoryId(4), categoryId(5)]),
      },
    );
    expect(options).toEqual([
      { id: categoryId(1), label: "Kategoria B", blockedBy: [] },
      {
        id: categoryId(4),
        label: "Kategoria A",
        blockedBy: ["labeled", "has-parts", "has-plan-items"],
      },
      { id: categoryId(5), label: "Kategoria C", blockedBy: ["has-plan-items"] },
    ]);
  });
});

describe("categoryMergeTargetOptions", () => {
  it("offers the categories a part can be in, but the source", () => {
    expect(categoryMergeTargetOptions(tree, { id: categoryId(2), type: "standard" })).toEqual([
      { id: categoryId(3), label: "Kategoria B / Podkategoria 1" },
      { id: categoryId(4), label: "Kategoria A" },
      { id: categoryId(6), label: "Kategoria C / Podkategoria 3" },
    ]);
  });

  it("offers a labeled source only labeled categories", () => {
    const labeled: RootCategoryNode[] = [
      ...tree,
      {
        id: categoryId(7),
        name: "Kategoria D",
        kind: "expense",
        type: "labeled",
        children: [],
      },
    ];
    expect(
      categoryMergeTargetOptions(labeled, {
        id: categoryId(4),
        type: "labeled",
      }),
    ).toEqual([{ id: categoryId(7), label: "Kategoria D" }]);
    expect(categoryMergeTargetOptions(tree, { id: categoryId(4), type: "labeled" })).toEqual([]);
  });
});

describe("foldForSearch", () => {
  it("drops case and Polish diacritics, including ł", () => {
    expect(foldForSearch("Żółć")).toBe("zolc");
    expect(foldForSearch("ŁÓDŹ")).toBe("lodz");
    expect(foldForSearch("ąęśńć")).toBe("aesnc");
  });
});

describe("matchesSearch", () => {
  it("matches without diacritics on either side", () => {
    expect(matchesSearch("Żółć", "zolc")).toBe(true);
    expect(matchesSearch("łódź", "ŁÓD")).toBe(true);
    expect(matchesSearch("Zolc", "żółć")).toBe(true);
  });

  it("matches a fragment anywhere, also inside a word", () => {
    expect(matchesSearch("Kategoria B / Podkategoria 1", "kategoria 1")).toBe(true);
    expect(matchesSearch("Kategoria B / Podkategoria 1", "B / Pod")).toBe(true);
    expect(matchesSearch("Kategoria A", "kategoria 1")).toBe(false);
  });

  it("does not match letters out of order, as a fuzzy match would", () => {
    expect(matchesSearch("Kategoria B / Podkategoria 1", "kb1")).toBe(false);
  });

  it("matches everything with an empty or blank query", () => {
    expect(matchesSearch("Kategoria A", "")).toBe(true);
    expect(matchesSearch("Kategoria A", "   ")).toBe(true);
  });
});
