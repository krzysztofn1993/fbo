// The registry of the questions the app asks the model right after a write:
// a mark skips a transaction pending already, a failure lasts 10 minutes from
// the clock given (gone once its time is up, also from the listing of the
// pending ones), a failed transaction can be marked pending again, and a
// settled one is forgotten.

import { beforeEach, describe, expect, it } from "vitest";

import {
  failModelSuggestions,
  MODEL_FAILURE_NOTE_MS,
  markModelPending,
  modelSuggestionState,
  pendingModelSuggestions,
  settleModelSuggestion,
} from "@/lib/category-suggestions/model-in-flight";
import type { TransactionId } from "@/lib/ids";

const A = "01900000-0000-7000-8000-00000000000a" as TransactionId;
const B = "01900000-0000-7000-8000-00000000000b" as TransactionId;
const C = "01900000-0000-7000-8000-00000000000c" as TransactionId;

const NOW = 1_800_000_000_000;

beforeEach(() => {
  // The registry lives on globalThis for the whole process: each test starts empty.
  (globalThis as { __fboModelSuggestionsInFlight?: Map<unknown, unknown> }).__fboModelSuggestionsInFlight?.clear();
});

describe("the registry of questions to the model", () => {
  it("marks transactions pending and skips those pending already", () => {
    expect(markModelPending([A, B], NOW)).toEqual([A, B]);
    expect(markModelPending([B, C], NOW)).toEqual([C]);
    expect(pendingModelSuggestions(NOW).sort()).toEqual([A, B, C]);
    expect(modelSuggestionState(A, NOW)).toBe("pending");
    expect(modelSuggestionState(C, NOW + 10 * MODEL_FAILURE_NOTE_MS)).toBe("pending");
  });

  it("forgets a settled transaction", () => {
    markModelPending([A, B], NOW);
    settleModelSuggestion(A);
    expect(modelSuggestionState(A, NOW)).toBe("none");
    expect(pendingModelSuggestions(NOW)).toEqual([B]);
    settleModelSuggestion(C);
    expect(modelSuggestionState(C, NOW)).toBe("none");
  });

  it("keeps a failure for 10 minutes from the clock given", () => {
    expect(MODEL_FAILURE_NOTE_MS).toBe(600_000);
    markModelPending([A, B], NOW);
    failModelSuggestions([A], NOW);
    expect(modelSuggestionState(A, NOW)).toBe("failed");
    expect(modelSuggestionState(A, NOW + MODEL_FAILURE_NOTE_MS - 1)).toBe("failed");
    expect(pendingModelSuggestions(NOW)).toEqual([B]);
    expect(modelSuggestionState(A, NOW + MODEL_FAILURE_NOTE_MS)).toBe("none");
    // Gone for good, whatever clock asks next.
    expect(modelSuggestionState(A, NOW)).toBe("none");
  });

  it("forgets the failures whose time is up while listing the pending transactions", () => {
    markModelPending([A], NOW);
    failModelSuggestions([B], NOW);
    failModelSuggestions([C], NOW + 1000);
    const holder = globalThis as { __fboModelSuggestionsInFlight?: Map<unknown, unknown> };
    expect(pendingModelSuggestions(NOW + MODEL_FAILURE_NOTE_MS)).toEqual([A]);
    // B's note is gone without anyone asking about it; C's still holds.
    expect([...(holder.__fboModelSuggestionsInFlight?.keys() ?? [])].sort()).toEqual([A, C]);
    expect(modelSuggestionState(C, NOW + MODEL_FAILURE_NOTE_MS)).toBe("failed");
  });

  it("marks a failed transaction pending again", () => {
    failModelSuggestions([A], NOW);
    expect(markModelPending([A], NOW + 1000)).toEqual([A]);
    expect(modelSuggestionState(A, NOW + 1000)).toBe("pending");
    expect(pendingModelSuggestions(NOW)).toEqual([A]);
    // Pending has no time limit: the failure's end changes nothing.
    expect(modelSuggestionState(A, NOW + 2 * MODEL_FAILURE_NOTE_MS)).toBe("pending");
  });
});
