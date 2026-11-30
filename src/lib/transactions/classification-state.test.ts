import { describe, expect, it } from "vitest";

import {
  CLASSIFICATION_STATES,
  classificationState,
} from "@/lib/transactions/classification-state";
import { CLASSIFICATION_STATE_CASES } from "@/lib/transactions/classification-state-cases";

describe("classificationState", () => {
  it("lists the three states in order", () => {
    expect(CLASSIFICATION_STATES).toEqual(["unclassified", "needs_review", "approved"]);
  });

  it.each(CLASSIFICATION_STATE_CASES)("$name", ({ amountMinor, parts, expected }) => {
    expect(classificationState(amountMinor, parts)).toBe(expected);
  });
});
