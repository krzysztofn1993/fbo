import { describe, expect, it } from "vitest";

import {
  DATABASE_NOT_CONFIGURED_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "@/lib/transactions/approval-action-state";
import {
  MOVE_COUNT_CHANGED_MESSAGE,
  MOVE_CURRENCY_MESSAGE,
  MOVE_NOTHING_SELECTED_MESSAGE,
  moveErrorState,
} from "@/lib/transactions/move-action-state";
import { ACCOUNT_FROM_LIST_MESSAGE } from "@/lib/transactions/settings-action-state";

describe("moveErrorState", () => {
  it("marks the account field for a problem of the account", () => {
    for (const problem of ["account-missing", "account-not-found"] as const) {
      expect(moveErrorState(problem)).toEqual({
        status: "error",
        message: ACCOUNT_FROM_LIST_MESSAGE,
        field: "targetAccountId",
      });
    }
    expect(moveErrorState("currency-mismatch")).toEqual({
      status: "error",
      message: MOVE_CURRENCY_MESSAGE,
      field: "targetAccountId",
    });
  });

  it("names no field for a problem of the whole selection", () => {
    expect(moveErrorState("count-changed")).toEqual({
      status: "error",
      message: MOVE_COUNT_CHANGED_MESSAGE,
    });
    expect(moveErrorState("nothing-selected")).toEqual({
      status: "error",
      message: MOVE_NOTHING_SELECTED_MESSAGE,
    });
    expect(moveErrorState("database-not-configured")).toEqual({
      status: "error",
      message: DATABASE_NOT_CONFIGURED_MESSAGE,
    });
    expect(moveErrorState("write-failed")).toEqual({
      status: "error",
      message: WRITE_FAILED_MESSAGE,
    });
  });
});
