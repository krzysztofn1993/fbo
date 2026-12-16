// The target a page showed with a suggestion, read from the form of its
// approval: the list sends it, so a suggestion changed since the list was read
// is refused (`target-changed` of `approveCategorySuggestion`); the details
// card sends none and checks nothing. Apart from the "use server" file, which
// may export async functions only, so its rules can be tested without a
// request.
//
// Loaded by the unit tests, so it imports only relative `.ts` paths.

import { z } from "zod";

import { reportingClass as reportingClassEnum } from "../db/schema.ts";
import { CategoryIdSchema } from "../ids.ts";
import type { Target } from "../rules/target.ts";

// A page that sends a target sends all three fields, so any of them missing
// or malformed is a target that no longer holds.
const ExpectedTargetSchema = z.object({
  expectedCategoryId: CategoryIdSchema,
  /** Empty for a suggestion without a label. */
  expectedLabel: z.string().transform((label) => (label.trim() === "" ? null : label)),
  expectedReportingClass: z.enum(reportingClassEnum.enumValues),
});

/**
 * The expected target of the form: `undefined` without any of its fields (the
 * details card, which checks no target), the target when all three parse, and
 * null when they are sent but do not make a target.
 */
export function readExpectedTarget(formData: FormData): Target | null | undefined {
  const fields = {
    expectedCategoryId: formData.get("expectedCategoryId"),
    expectedLabel: formData.get("expectedLabel"),
    expectedReportingClass: formData.get("expectedReportingClass"),
  };
  if (Object.values(fields).every((value) => value === null)) {
    return undefined;
  }
  const parsed = ExpectedTargetSchema.safeParse(fields);
  if (!parsed.success) {
    return null;
  }
  return {
    categoryId: parsed.data.expectedCategoryId,
    label: parsed.data.expectedLabel,
    reportingClass: parsed.data.expectedReportingClass,
  };
}
