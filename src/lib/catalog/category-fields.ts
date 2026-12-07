// The rule of the name of a category typed in a form, shared by the write and
// the form: trimmed, not empty and at most `CATEGORY_NAME_MAX_LENGTH`
// characters. Checked only for a new or changed name, since the migration
// from the old version limits no length. A name is unique among the siblings
// of the category regardless of case, which the write checks (and the
// database, through the index `categories_parent_id_lower_name_key`).
//
// Loaded by the browser, the unit tests and the write, so it imports nothing.

/** The longest name of a category, as of an account or a person. */
export const CATEGORY_NAME_MAX_LENGTH = 100;

/** Why a name cannot be the name of a category (a taken one is checked by the write). */
export type CategoryNameProblem = "name-required" | "name-too-long";

/** The name trimmed, or why it cannot be a name. */
export function checkCategoryName(
  name: string,
): { ok: true; name: string } | { ok: false; reason: CategoryNameProblem } {
  const trimmed = name.trim();
  if (trimmed === "") {
    return { ok: false, reason: "name-required" };
  }
  if (trimmed.length > CATEGORY_NAME_MAX_LENGTH) {
    return { ok: false, reason: "name-too-long" };
  }
  return { ok: true, name: trimmed };
}
