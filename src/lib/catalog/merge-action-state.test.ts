import { describe, expect, it } from "vitest";

import {
  MERGE_BANK_ENTRY_CONFLICT_MESSAGE,
  MERGE_BANK_MAPPED_BOTH_MESSAGE,
  MERGE_COUNT_CHANGED_MESSAGE,
  MERGE_CURRENCY_MESSAGE,
  MERGE_NOT_FOUND_MESSAGE,
  MERGE_SAME_ACCOUNT_MESSAGE,
  MERGE_TARGET_MISSING_MESSAGE,
  type MergeActionProblem,
  mergeErrorState,
} from "@/lib/catalog/merge-action-state";
import {
  DATABASE_NOT_CONFIGURED_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "@/lib/catalog/person-action-state";

describe("mergeErrorState", () => {
  it("gives every problem its Polish message", () => {
    const expected: Record<MergeActionProblem, string> = {
      "same-account": MERGE_SAME_ACCOUNT_MESSAGE,
      "currency-mismatch": MERGE_CURRENCY_MESSAGE,
      "not-found": MERGE_NOT_FOUND_MESSAGE,
      "count-changed": MERGE_COUNT_CHANGED_MESSAGE,
      "bank-mapped-both": MERGE_BANK_MAPPED_BOTH_MESSAGE,
      "bank-entry-conflict": MERGE_BANK_ENTRY_CONFLICT_MESSAGE,
      "target-missing": MERGE_TARGET_MISSING_MESSAGE,
      "database-not-configured": DATABASE_NOT_CONFIGURED_MESSAGE,
      "write-failed": WRITE_FAILED_MESSAGE,
    };
    for (const [problem, message] of Object.entries(expected)) {
      expect(mergeErrorState(problem as MergeActionProblem), problem).toEqual({
        status: "error",
        message,
      });
    }
  });
});
