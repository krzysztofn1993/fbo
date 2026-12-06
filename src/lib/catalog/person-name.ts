// The rule of the name of a person, shared by the write and the form: trimmed,
// not empty, at most `PERSON_NAME_MAX_LENGTH` characters. Checked only for a
// new or changed name, since the migration from the old version limits no
// length.
//
// Loaded by the browser, the unit tests and the write, so it imports nothing.

/** The longest name of a person. */
export const PERSON_NAME_MAX_LENGTH = 100;

/** Why a name cannot be the name of a person. */
export type PersonNameProblem = "name-required" | "name-too-long" | "name-taken";

/** The name trimmed, or why it cannot be a name (a taken name is checked by the write). */
export function checkPersonName(
  name: string,
): { ok: true; name: string } | { ok: false; reason: "name-required" | "name-too-long" } {
  const trimmed = name.trim();
  if (trimmed === "") {
    return { ok: false, reason: "name-required" };
  }
  if (trimmed.length > PERSON_NAME_MAX_LENGTH) {
    return { ok: false, reason: "name-too-long" };
  }
  return { ok: true, name: trimmed };
}
