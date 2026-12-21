import { describe, expect, it } from "vitest";

import { proposalTexts } from "@/i18n/pl";
import {
  APPLY_PROPOSAL_PROBLEMS,
  initialProposalActionState,
  PROPOSAL_ALREADY_DECIDED_MESSAGE,
  PROPOSAL_APPROVED_NOT_CONFIRMED_MESSAGE,
  PROPOSAL_CATEGORY_UNAVAILABLE_MESSAGE,
  PROPOSAL_CHANGED_MESSAGE,
  PROPOSAL_NOT_FOUND_MESSAGE,
  PROPOSAL_NOT_STALE_DELETE_MESSAGE,
  PROPOSAL_NOT_STALE_REFRESH_MESSAGE,
  PROPOSAL_NOTHING_TO_REFRESH_MESSAGE,
  PROPOSAL_STALE_MESSAGE,
  type ProposalAction,
  type ProposalActionProblem,
  proposalErrorState,
  proposalSavedState,
} from "@/lib/chat/proposal-action-state";
import {
  DATABASE_NOT_CONFIGURED_MESSAGE,
  WRITE_FAILED_MESSAGE,
} from "@/lib/transactions/approval-action-state";

const ACTIONS: ProposalAction[] = ["apply", "reject", "refresh", "delete"];

describe("proposalErrorState", () => {
  it("gives each refusal its own message, the same for every action", () => {
    const messages: [ProposalActionProblem, string][] = [
      ["not-found", PROPOSAL_NOT_FOUND_MESSAGE],
      ["already-decided", PROPOSAL_ALREADY_DECIDED_MESSAGE],
      ["approved-not-confirmed", PROPOSAL_APPROVED_NOT_CONFIRMED_MESSAGE],
      ["changed", PROPOSAL_CHANGED_MESSAGE],
      ["category-unavailable", PROPOSAL_CATEGORY_UNAVAILABLE_MESSAGE],
      ["stale", PROPOSAL_STALE_MESSAGE],
      ["nothing-to-refresh", PROPOSAL_NOTHING_TO_REFRESH_MESSAGE],
      ["database-not-configured", DATABASE_NOT_CONFIGURED_MESSAGE],
      ["write-failed", WRITE_FAILED_MESSAGE],
    ];
    for (const action of ACTIONS) {
      for (const [problem, message] of messages) {
        expect(proposalErrorState(action, problem)).toEqual({ status: "error", message });
      }
    }
  });

  it("says a current proposal needs no refresh, and is rejected rather than deleted", () => {
    expect(proposalErrorState("refresh", "not-stale")).toEqual({
      status: "error",
      message: PROPOSAL_NOT_STALE_REFRESH_MESSAGE,
    });
    expect(proposalErrorState("delete", "not-stale")).toEqual({
      status: "error",
      message: PROPOSAL_NOT_STALE_DELETE_MESSAGE,
    });
  });

  it("names every refusal of an apply with a distinct message", () => {
    const messages = APPLY_PROPOSAL_PROBLEMS.map((problem) => {
      const state = proposalErrorState("apply", problem);
      expect(state.status).toBe("error");
      return state.status === "error" ? state.message : "";
    });
    expect(APPLY_PROPOSAL_PROBLEMS).toHaveLength(8);
    expect(new Set(messages).size).toBe(messages.length);
    expect(messages.every((message) => message.trim() !== "")).toBe(true);
  });

  it("starts idle", () => {
    expect(initialProposalActionState).toEqual({ status: "idle" });
  });
});

describe("proposalSavedState", () => {
  it("says that an apply or a reject went through, each in its own words", () => {
    expect(proposalSavedState("apply")).toEqual({
      status: "saved",
      message: proposalTexts.appliedAnswer,
    });
    expect(proposalSavedState("reject")).toEqual({
      status: "saved",
      message: proposalTexts.rejectedAnswer,
    });
    expect(proposalTexts.appliedAnswer).not.toBe(proposalTexts.rejectedAnswer);
  });
});
