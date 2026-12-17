import { describe, expect, it } from "vitest";

import {
  MODEL_POLL_MAX_FAILURES,
  MODEL_POLL_MAX_MS,
  nextModelPollStep,
  readModelPollResponse,
} from "@/lib/category-suggestions/model-poll";

describe("nextModelPollStep", () => {
  it("waits while the transaction is pending, and forgets earlier failures", () => {
    expect(nextModelPollStep({ kind: "state", state: "pending" }, 2, 10_000)).toEqual({
      kind: "wait",
      failures: 0,
    });
  });

  it("shows the note on a failure and refreshes once the mark is gone", () => {
    expect(nextModelPollStep({ kind: "state", state: "failed" }, 0, 2_000)).toEqual({
      kind: "failed",
    });
    expect(nextModelPollStep({ kind: "state", state: "none" }, 0, 2_000)).toEqual({
      kind: "refresh",
    });
  });

  it("stops at once on an answer that is not the JSON of the endpoint", () => {
    expect(nextModelPollStep({ kind: "not-json" }, 0, 2_000)).toEqual({ kind: "stop" });
  });

  it("stops after the third failed poll in a row", () => {
    expect(MODEL_POLL_MAX_FAILURES).toBe(3);
    expect(nextModelPollStep({ kind: "error" }, 0, 2_000)).toEqual({ kind: "wait", failures: 1 });
    expect(nextModelPollStep({ kind: "error" }, 1, 4_000)).toEqual({ kind: "wait", failures: 2 });
    expect(nextModelPollStep({ kind: "error" }, 2, 6_000)).toEqual({ kind: "stop" });
  });

  it("stops after 12 minutes of asking", () => {
    expect(MODEL_POLL_MAX_MS).toBe(12 * 60 * 1000);
    expect(nextModelPollStep({ kind: "state", state: "pending" }, 0, MODEL_POLL_MAX_MS - 1)).toEqual({
      kind: "wait",
      failures: 0,
    });
    expect(nextModelPollStep({ kind: "state", state: "pending" }, 0, MODEL_POLL_MAX_MS)).toEqual({
      kind: "stop",
    });
    expect(nextModelPollStep({ kind: "error" }, 0, MODEL_POLL_MAX_MS)).toEqual({ kind: "stop" });
  });
});

describe("readModelPollResponse", () => {
  it("reads the state of the endpoint", async () => {
    await expect(readModelPollResponse(Response.json({ state: "pending" }))).resolves.toEqual({
      kind: "state",
      state: "pending",
    });
  });

  it("takes a page of HTML or another body for no answer of the endpoint", async () => {
    const html = new Response("<!DOCTYPE html>", { headers: { "Content-Type": "text/html" } });
    await expect(readModelPollResponse(html)).resolves.toEqual({ kind: "not-json" });
    await expect(readModelPollResponse(Response.json({ state: "busy" }))).resolves.toEqual({
      kind: "not-json",
    });
    const broken = new Response("{", { headers: { "Content-Type": "application/json" } });
    await expect(readModelPollResponse(broken)).resolves.toEqual({ kind: "not-json" });
  });

  it("counts an HTTP error as a failed poll", async () => {
    await expect(readModelPollResponse(new Response(null, { status: 500 }))).resolves.toEqual({
      kind: "error",
    });
  });
});
