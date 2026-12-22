import { describe, expect, it } from "vitest";

import { answerToastOptions, messageAnswer } from "@/lib/answer-toast";

describe("answerToastOptions", () => {
  it("closes a success by itself after 5 s, without a close button", () => {
    expect(answerToastOptions("success")).toEqual({ duration: 5000, closeButton: false });
  });

  it("keeps a warning until its close button is pressed", () => {
    expect(answerToastOptions("warning")).toEqual({ duration: Infinity, closeButton: true });
  });

  it("keeps a refusal until its close button is pressed", () => {
    expect(answerToastOptions("error")).toEqual({ duration: Infinity, closeButton: true });
  });
});

describe("messageAnswer", () => {
  it("shows nothing before the first answer", () => {
    expect(messageAnswer({ status: "idle" })).toBeNull();
  });

  it("shows a save that went through as a success with its message", () => {
    expect(messageAnswer({ status: "saved", message: "Zapisano." })).toEqual({
      tone: "success",
      message: "Zapisano.",
    });
  });

  it("shows a refusal as an error with its message, also one tied to a field", () => {
    const refused = { status: "error" as const, message: "Podaj etykietę.", field: "label" };
    expect(messageAnswer(refused)).toEqual({ tone: "error", message: "Podaj etykietę." });
  });
});
