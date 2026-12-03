// Reads the form of the split editor for the split action of `actions.ts`:
// the version and the parts from the indexed fields `parts.<i>.categoryId`,
// `parts.<i>.amount`, `parts.<i>.label` (only for a labeled category) and
// `parts.<i>.reportingClass`. Apart from the action so it is tested without a
// request.
//
// Loaded by the unit tests, so it imports only packages and relative `.ts`
// paths, and from the write module only a type.

import { z } from "zod";

import { reportingClass as reportingClassEnum } from "../db/schema.ts";
import { CategoryIdSchema } from "../ids.ts";
import type { SplitPartInput } from "./classification-write.ts";

/** A field of a part: the index as the editor writes it, from 0 without leading zeros. */
const PART_FIELD = /^parts\.(0|[1-9]\d*)\.(categoryId|amount|label|reportingClass)$/;

const VersionSchema = z.string().regex(/^\d+$/).nullable().catch(null);

// A missing or malformed category is no category, and a missing amount an
// empty one, which the rule of a split answers at the field; a class outside
// the enum is a form the editor could not have sent, never turned into
// `standard`.
const PartSchema = z.object({
  categoryId: CategoryIdSchema.nullable().catch(null),
  amount: z.string().catch(""),
  label: z.string().nullable().catch(null),
  reportingClass: z.enum(reportingClassEnum.enumValues),
});

export type SplitForm = {
  /** The version the editor was shown with: digits only, else null. */
  version: string | null;
  /**
   * The parts in the order of their indices; null when the form could not
   * have come from the editor: no parts, indices other than 0…n−1, a field
   * given twice or as a file, an unknown field of a part, or a class outside
   * the enum.
   */
  parts: SplitPartInput[] | null;
};

export function readSplitForm(formData: FormData): SplitForm {
  const version = VersionSchema.parse(formData.get("version"));
  return { version, parts: readParts(formData) };
}

function readParts(formData: FormData): SplitPartInput[] | null {
  const fields = new Map<string, Record<string, string>>();
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("parts.")) {
      continue;
    }
    const match = PART_FIELD.exec(key);
    if (match === null || typeof value !== "string") {
      return null;
    }
    const [, index, field] = match;
    const part = fields.get(index) ?? {};
    if (field in part) {
      return null;
    }
    part[field] = value;
    fields.set(index, part);
  }

  // The indices have no leading zeros, so n distinct ones are 0…n−1 exactly
  // when each of these is among them.
  const parts: SplitPartInput[] = [];
  for (let index = 0; index < fields.size; index += 1) {
    const raw = fields.get(String(index));
    if (raw === undefined) {
      return null;
    }
    const parsed = PartSchema.safeParse({
      categoryId: raw.categoryId ?? null,
      amount: raw.amount,
      label: raw.label ?? null,
      reportingClass: raw.reportingClass,
    });
    if (!parsed.success) {
      return null;
    }
    parts.push(parsed.data);
  }
  return parts.length === 0 ? null : parts;
}
