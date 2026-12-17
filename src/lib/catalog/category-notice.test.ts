// The address of the category tree with what the run of the suggestions after
// a change of the tree did and how many transactions went to the local model,
// and its reading back: every count goes there and back, and a malformed
// address shows no notice or a count of 0.

import { describe, expect, it } from "vitest";

import { categoriesHref, readCategoriesNotice } from "@/lib/catalog/category-notice";

/** The search parameters of an address, as the page gets them. */
function paramsOf(href: string): Record<string, string> {
  return Object.fromEntries(new URL(href, "http://localhost").searchParams);
}

describe("categoriesHref and readCategoriesNotice", () => {
  it("carry the counts of a run and that it failed there and back", () => {
    const counted = {
      status: "counted",
      created: 2,
      replaced: 1,
      conflicts: 3,
      withdrawn: 4,
      modelQueued: 3,
    } as const;
    expect(categoriesHref(counted)).toBe(
      "/categories?suggestions=2&replaced=1&conflicts=3&withdrawn=4&model=3",
    );
    expect(readCategoriesNotice(paramsOf(categoriesHref(counted)))).toEqual(counted);
    const nothingSent = { ...counted, modelQueued: 0 };
    expect(readCategoriesNotice(paramsOf(categoriesHref(nothingSent)))).toEqual(nothingSent);
    expect(categoriesHref({ status: "failed" })).toBe("/categories?suggestions=failed");
    expect(readCategoriesNotice({ suggestions: "failed" })).toEqual({ status: "failed" });
    expect(categoriesHref()).toBe("/categories");
  });

  it.each([
    ["no parameter", {}],
    ["a word", { suggestions: "abc" }],
    ["a sign", { suggestions: "-1" }],
    ["eight digits", { suggestions: "12345678" }],
    ["a fraction", { suggestions: "1.5" }],
    ["a repeated key", { suggestions: ["1", "2"] }],
    ["an empty value", { suggestions: "" }],
  ])("shows no notice for %s", (_name, params) => {
    expect(readCategoriesNotice(params)).toBeNull();
  });

  it("reads a missing or malformed other count as 0", () => {
    expect(
      readCategoriesNotice({
        suggestions: "3",
        replaced: "x",
        conflicts: ["1", "2"],
        withdrawn: "-2",
        model: "12345678",
      }),
    ).toEqual({
      status: "counted",
      created: 3,
      replaced: 0,
      conflicts: 0,
      withdrawn: 0,
      modelQueued: 0,
    });
    expect(readCategoriesNotice({ suggestions: "0" })).toEqual({
      status: "counted",
      created: 0,
      replaced: 0,
      conflicts: 0,
      withdrawn: 0,
      modelQueued: 0,
    });
  });

  it.each([
    ["a word", "x"],
    ["a sign", "-1"],
    ["eight digits", "12345678"],
    ["a fraction", "1.5"],
    ["a repeated key", ["1", "2"]],
    ["an empty value", ""],
  ])("reads %s as the number sent to the model as 0", (_name, model) => {
    expect(readCategoriesNotice({ suggestions: "1", model })).toMatchObject({ modelQueued: 0 });
  });
});
