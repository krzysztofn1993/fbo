import { describe, expect, it } from "vitest";

import { CATEGORY_NAME_MAX_LENGTH, checkCategoryName } from "@/lib/catalog/category-fields";

describe("checkCategoryName", () => {
  it("trims a name and keeps its case", () => {
    expect(checkCategoryName("  kategoria A \t")).toEqual({ ok: true, name: "kategoria A" });
  });

  it("refuses an empty name and one longer than the limit, after trimming", () => {
    expect(checkCategoryName(" \n ")).toEqual({ ok: false, reason: "name-required" });
    expect(checkCategoryName(`${"x".repeat(CATEGORY_NAME_MAX_LENGTH)}  `)).toMatchObject({
      ok: true,
    });
    expect(checkCategoryName("x".repeat(CATEGORY_NAME_MAX_LENGTH + 1))).toEqual({
      ok: false,
      reason: "name-too-long",
    });
  });
});
