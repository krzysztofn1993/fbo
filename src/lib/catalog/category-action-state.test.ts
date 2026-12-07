import { describe, expect, it } from "vitest";

import {
  CATEGORY_IN_USE_MESSAGE,
  CATEGORY_MERGE_COUNT_CHANGED_MESSAGE,
  CATEGORY_MOVE_NAME_TAKEN_MESSAGE,
  CATEGORY_MOVE_PARENT_HAS_PARTS_MESSAGE,
  type CategoryMergeActionProblem,
  type CategoryMoveActionProblem,
  categoryMergeErrorState,
  categoryMoveErrorState,
  CATEGORY_LABELS_IN_USE_MESSAGE,
  CATEGORY_NAME_TAKEN_MESSAGE,
  CATEGORY_PARENT_HAS_PARTS_MESSAGE,
  type CategoryActionProblem,
  categoryErrorState,
  LABEL_STALE_MESSAGE,
  moveErrorState,
  renameLabelErrorState,
} from "@/lib/catalog/category-action-state";
import { CATEGORY_NAME_MAX_LENGTH } from "@/lib/catalog/category-fields";

describe("categoryErrorState", () => {
  it("points at the field each refusal is about and sends the typed fields back", () => {
    const typed = { name: "kategoria A", labeled: true };
    const fields: [CategoryActionProblem, string][] = [
      ["name-required", "name"],
      ["name-too-long", "name"],
      ["name-taken", "name"],
      ["kind-invalid", "kind"],
      ["labeled-needs-root", "labeled"],
      ["labeled-has-children", "labeled"],
      ["labels-in-use", "labeled"],
    ];
    for (const [problem, field] of fields) {
      expect(categoryErrorState(problem, typed), problem).toMatchObject({
        status: "error",
        field,
        values: typed,
      });
    }
    expect(categoryErrorState("name-taken")).toEqual({
      status: "error",
      message: CATEGORY_NAME_TAKEN_MESSAGE,
      field: "name",
    });
    expect(categoryErrorState("labels-in-use")).toMatchObject({
      message: CATEGORY_LABELS_IN_USE_MESSAGE,
    });
  });

  it("names no field for a refusal about the category as a whole", () => {
    const problems: CategoryActionProblem[] = [
      "not-found",
      "parent-not-found",
      "parent-not-root",
      "parent-labeled",
      "parent-has-parts",
      "builtin-locked",
      "stale",
      "builtin",
      "has-children",
      "in-use",
      "database-not-configured",
      "write-failed",
    ];
    for (const problem of problems) {
      const state = categoryErrorState(problem);
      expect(state, problem).toMatchObject({ status: "error", message: expect.any(String) });
      expect(state, problem).not.toHaveProperty("field");
    }
    expect(categoryErrorState("parent-has-parts")).toEqual({
      status: "error",
      message: CATEGORY_PARENT_HAS_PARTS_MESSAGE,
    });
    expect(categoryErrorState("in-use")).toEqual({
      status: "error",
      message: CATEGORY_IN_USE_MESSAGE,
    });
  });

  it("cuts a long name sent back one character past the limit", () => {
    const state = categoryErrorState("name-too-long", {
      name: "x".repeat(5000),
      labeled: false,
    });
    expect(state.status === "error" ? state.values?.name.length : null).toBe(
      CATEGORY_NAME_MAX_LENGTH + 1,
    );
  });
});

describe("moveErrorState and renameLabelErrorState", () => {
  it("give a message for every outcome", () => {
    for (const problem of [
      "not-found",
      "direction-invalid",
      "database-not-configured",
      "write-failed",
    ] as const) {
      expect(moveErrorState(problem), problem).toEqual({
        status: "error",
        message: expect.any(String),
      });
    }
    expect(renameLabelErrorState("stale")).toEqual({
      status: "error",
      message: LABEL_STALE_MESSAGE,
    });
    expect(renameLabelErrorState("label-too-long")).toEqual({
      status: "error",
      message: "Etykieta może mieć najwyżej 200 znaków.",
    });
  });
});

describe("categoryMoveErrorState and categoryMergeErrorState", () => {
  it("give a message of its own for every refusal of a move", () => {
    const problems: CategoryMoveActionProblem[] = [
      "not-found",
      "parent-not-found",
      "builtin",
      "same-parent",
      "has-children",
      "labeled-needs-root",
      "parent-not-root",
      "parent-labeled",
      "parent-has-parts",
      "name-taken",
      "place-missing",
      "database-not-configured",
      "write-failed",
    ];
    const messages = problems.map((problem) => {
      const state = categoryMoveErrorState(problem);
      expect(state.status, problem).toBe("error");
      return state.status === "error" ? state.message : "";
    });
    expect(new Set(messages).size).toBe(problems.length);
    expect(categoryMoveErrorState("name-taken")).toEqual({
      status: "error",
      message: CATEGORY_MOVE_NAME_TAKEN_MESSAGE,
    });
    expect(categoryMoveErrorState("parent-has-parts")).toEqual({
      status: "error",
      message: CATEGORY_MOVE_PARENT_HAS_PARTS_MESSAGE,
    });
  });

  it("give a message of its own for every refusal of a merge", () => {
    const problems: CategoryMergeActionProblem[] = [
      "same-category",
      "not-found",
      "builtin-source",
      "has-children",
      "labeled-into-standard",
      "kind-mixes-splits",
      "count-changed",
      "target-missing",
      "database-not-configured",
      "write-failed",
    ];
    const messages = problems.map((problem) => {
      const state = categoryMergeErrorState(problem);
      expect(state.status, problem).toBe("error");
      return state.status === "error" ? state.message : "";
    });
    expect(new Set(messages).size).toBe(problems.length);
    expect(categoryMergeErrorState("count-changed")).toEqual({
      status: "error",
      message: CATEGORY_MERGE_COUNT_CHANGED_MESSAGE,
    });
  });
});

describe("kind-mixes-splits", () => {
  it("names the number of transactions whose split a new kind would mix", () => {
    expect(categoryErrorState("kind-mixes-splits", undefined, 1)).toEqual({
      status: "error",
      field: "kind",
      message:
        "Rodzaju nie można zmienić: podział 1 zatwierdzonej transakcji mieszałby wtedy przychody z wydatkami albo z przelewami. Najpierw popraw jej podział.",
    });
    expect(categoryErrorState("kind-mixes-splits", undefined, 3)).toMatchObject({
      message:
        "Rodzaju nie można zmienić: podział 3 zatwierdzonych transakcji mieszałby wtedy przychody z wydatkami albo z przelewami. Najpierw popraw ich podział.",
    });
    expect(categoryMergeErrorState("kind-mixes-splits", 2)).toEqual({
      status: "error",
      message:
        "Tych kategorii nie można scalić: części przyjęłyby rodzaj kategorii docelowej, a podział 2 zatwierdzonych transakcji mieszałby wtedy przychody z wydatkami albo z przelewami. Najpierw popraw ich podział.",
    });
  });
});
