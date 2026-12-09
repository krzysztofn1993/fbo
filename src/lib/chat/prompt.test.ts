import { describe, expect, it } from "vitest";

import { buildSystemPrompt } from "@/lib/chat/prompt";

describe("buildSystemPrompt", () => {
  const prompt = buildSystemPrompt("chat.persons: Made-up description.", "2026-03-31", [
    "EUR",
    "JPY",
    "PLN",
  ]);

  it("holds the fixed rules", () => {
    expect(prompt).toContain("Today is 2026-03-31 in Poland.");
    expect(prompt).toContain("Always answer in Polish");
    expect(prompt).toContain("never add amounts of different currencies together");
    expect(prompt).toContain("say plainly that you do not know balances");
    expect(prompt).toContain("label_key");
    expect(prompt).toContain("Refunds count as income");
    expect(prompt).toContain("month_status");
  });

  it("gives the decimal places of every currency", () => {
    expect(prompt).toContain("- EUR: 2 decimal places, so amount_minor 100 is 1 EUR.");
    expect(prompt).toContain("- JPY: 0 decimal places, so amount_minor 1 is 1 JPY.");
    expect(prompt).toContain("- PLN: 2 decimal places, so amount_minor 100 is 1 PLN.");
  });

  it("has example questions with SQL, one of them per person, and the views last", () => {
    const examples = prompt.match(/^Question: .+$/gm) ?? [];
    expect(examples.length).toBeGreaterThanOrEqual(4);
    expect(examples.length).toBeLessThanOrEqual(5);
    expect(prompt).toContain("JOIN persons pe ON pe.id = p.effective_person_id");
    expect(prompt.endsWith("# The views\nchat.persons: Made-up description.")).toBe(true);
  });

  it("says when there are no accounts", () => {
    expect(buildSystemPrompt("", "2026-03-31", [])).toContain("There are no accounts yet");
  });
});
