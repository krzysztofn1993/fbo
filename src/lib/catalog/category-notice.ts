// What the category tree says after a change of the categories (one added,
// edited, moved to another place, merged or deleted): what the run of the
// suggestions after the change did and how many transactions went to the local
// model right after, carried in the address of the tree by the
// Server Actions of the categories (`categoriesHref`) and read back by its page
// (`readCategoriesNotice`). Shared by the actions, the page and the view, so it
// lives here and not among the components.

import { z } from "zod";

/**
 * What the run of the suggestions after a change of the tree did, as the tree
 * shows it: the new, changed, conflicting and withdrawn suggestions and the
 * transactions sent to the local model right after, or that the run failed.
 */
export type CategorySuggestionsNotice =
  | {
      status: "counted";
      created: number;
      replaced: number;
      conflicts: number;
      withdrawn: number;
      modelQueued: number;
    }
  | { status: "failed" };

/** The counts of a run as they go into the address, in this order. */
const COUNT_PARAMS = {
  created: "suggestions",
  replaced: "replaced",
  conflicts: "conflicts",
  withdrawn: "withdrawn",
  modelQueued: "model",
} as const;

/**
 * The address of the tree, with what the run of the suggestions after a change
 * of the tree did (`?suggestions=N&replaced=R&conflicts=M&withdrawn=W&model=Q`,
 * or `?suggestions=failed`).
 */
export function categoriesHref(notice?: CategorySuggestionsNotice): string {
  if (notice === undefined) {
    return "/categories";
  }
  if (notice.status === "failed") {
    return `/categories?${new URLSearchParams({ suggestions: "failed" })}`;
  }
  const query = Object.fromEntries(
    Object.entries(COUNT_PARAMS).map(([field, param]) => [
      param,
      String(notice[field as keyof typeof COUNT_PARAMS]),
    ]),
  );
  return `/categories?${new URLSearchParams(query)}`;
}

// Each parameter is one value of at most seven digits; a repeated key (an
// array), a sign or anything else is no count.
const CountParamSchema = z
  .string()
  .regex(/^\d{1,7}$/)
  .transform(Number)
  .optional()
  .catch(undefined);

/** The search parameters of a page, as Next.js gives them. */
export type CategoriesSearchParams = Record<string, string | string[] | undefined>;

/**
 * What the run of the suggestions after a change of the tree did, read from
 * the address `categoriesHref` built; null when the address carries no
 * result (no `suggestions`, or one that is neither a count nor `failed`). A
 * missing or malformed other count is 0.
 */
export function readCategoriesNotice(params: CategoriesSearchParams): CategorySuggestionsNotice | null {
  if (params.suggestions === "failed") {
    return { status: "failed" };
  }
  const created = CountParamSchema.parse(params.suggestions);
  if (created === undefined) {
    return null;
  }
  const count = (param: string) => CountParamSchema.parse(params[param]) ?? 0;
  return {
    status: "counted",
    created,
    replaced: count(COUNT_PARAMS.replaced),
    conflicts: count(COUNT_PARAMS.conflicts),
    withdrawn: count(COUNT_PARAMS.withdrawn),
    modelQueued: count(COUNT_PARAMS.modelQueued),
  };
}
