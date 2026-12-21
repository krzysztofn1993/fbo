import { describe, expect, it } from "vitest";

import { answerToastOptions } from "@/lib/answer-toast";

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
