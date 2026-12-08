import { describe, expect, it } from "vitest";

import {
  AuthorizationErrorSchema,
  authorizationErrorMessages,
  BANK_DENIED_MESSAGE,
  connectErrorState,
  type MappingActionProblem,
  mappingErrorState,
  mappingSavedState,
  START_DATE_REQUIRED_MESSAGE,
} from "@/lib/banking/action-state";
import { BankConnectionAccountIdSchema } from "@/lib/ids";

const ACCOUNT = BankConnectionAccountIdSchema.parse("01900000-0000-7000-8000-0000000000c1");

describe("the return from a bank", () => {
  it("reads a known error of the address and drops any other", () => {
    expect(AuthorizationErrorSchema.parse("bank-denied")).toBe("bank-denied");
    expect(AuthorizationErrorSchema.parse("state-expired")).toBe("state-expired");
    expect(AuthorizationErrorSchema.parse("<script>")).toBeNull();
    expect(AuthorizationErrorSchema.parse(["bank-denied", "state-used"])).toBeNull();
    expect(AuthorizationErrorSchema.parse(undefined)).toBeNull();
  });

  it("says that the bank did not confirm", () => {
    expect(authorizationErrorMessages["bank-denied"]).toBe(BANK_DENIED_MESSAGE);
    expect(BANK_DENIED_MESSAGE).toBe("Bank nie potwierdził połączenia.");
  });
});

describe("connectErrorState", () => {
  it("gives each problem a message", () => {
    expect(connectErrorState("bank-already-connected")).toEqual({
      status: "error",
      message: "Ten bank jest już połączony.",
    });
  });
});

describe("mappingErrorState", () => {
  const problems: MappingActionProblem[] = [
    "currency-mismatch",
    "account-already-mapped",
    "business-account",
    "already-fetched-elsewhere",
    "start-date-required",
    "account-not-found",
    "fetch-from-invalid",
    "database-not-configured",
    "write-failed",
  ];

  it("gives every problem its own message", () => {
    const messages = problems.map((problem) => {
      const state = mappingErrorState(problem);
      return state.status === "error" ? state.message : "";
    });
    expect(new Set(messages).size).toBe(problems.length);
  });

  it("points at the field of the account of the bank, with what was sent", () => {
    const values = { [ACCOUNT]: { choice: "unassigned", fetchFrom: "" } };
    expect(mappingErrorState("start-date-required", ACCOUNT, values)).toEqual({
      status: "error",
      message: START_DATE_REQUIRED_MESSAGE,
      connectionAccountId: ACCOUNT,
      field: "fetchFrom",
      values,
    });
    expect(mappingErrorState("currency-mismatch", ACCOUNT)).toMatchObject({ field: "choice" });
    // Without an account of the bank, no field.
    expect(mappingErrorState("currency-mismatch")).not.toHaveProperty("field");
    expect(mappingErrorState("account-not-found", ACCOUNT)).not.toHaveProperty("field");
  });

  it("tells a save that changed something from one that did not", () => {
    expect(mappingSavedState(true)).toEqual({ status: "saved", message: "Zapisano przypisanie kont." });
    expect(mappingSavedState(false)).toEqual({ status: "saved", message: "Nic się nie zmieniło." });
  });
});
