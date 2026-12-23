import { describe, expect, it } from "vitest";

import { reportingClassNames, reportingViewNames } from "@/i18n/pl";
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

  it("explains proposals, the class of every row and an example query that computes it", () => {
    expect(prompt).toContain("# Proposals");
    expect(prompt).toContain("approve or reject the whole proposal on the Proposals page");
    expect(prompt).toContain("Give every row a class");
    expect(prompt).toContain("an approved part keeps");
    expect(prompt).toContain("Leave out approved transactions");
    expect(prompt).toContain("never invent an ID");
    expect(prompt).toContain("small, uniform groups");
    expect(prompt).toMatch(/^Example request: .+$/m);
    expect(prompt).toContain("SELECT 1 FROM business_tax_labels b");
    expect(prompt).toContain("ELSE coalesce(p.reporting_class, 'standard')");
  });

  it("counts a tag from approved transactions, each once, and those not approved with every answer", () => {
    expect(prompt).toContain("# Tags");
    expect(prompt).toContain("so only approved transactions count, as in the reports");
    expect(prompt).toContain(
      "With every answer about a tag, whether or not the question names a period, say how many transactions of that tag are not approved yet",
    );
    expect(prompt).toContain("Count them from transactions joined with transaction_tags");
    expect(prompt).toContain("For several tags together never add up the amounts of single tags");
    expect(prompt).toContain(
      "WHERE transaction_id IN (SELECT transaction_id FROM transaction_tags WHERE tag_name IN (...))",
    );
    // The example shows both queries: the expense and the number not approved.
    expect(prompt).toMatch(/^Example question: .+$/m);
    expect(prompt).toContain("JOIN transaction_parts p ON p.transaction_id = tt.transaction_id");
    expect(prompt).toContain("FILTER (WHERE t.classification_state <> 'approved')");
  });

  it("lists the currencies and tells the model to copy amounts, never compute them", () => {
    expect(prompt).toMatch(/^- EUR$/m);
    expect(prompt).toMatch(/^- JPY$/m);
    expect(prompt).toMatch(/^- PLN$/m);
    expect(prompt).not.toContain("decimal places");
    expect(prompt).not.toContain("Divide by");
    expect(prompt).toContain("must also select currency");
    expect(prompt).toContain("for example 1 234,56 zł");
    expect(prompt).toContain("digit for digit");
    expect(prompt).toContain("Never convert, round, add up or otherwise compute an amount");
    expect(prompt).toContain("rangeTotals of month_totals");
  });

  it("names the unit of each currency in tool results and forbids zł for another currency", () => {
    expect(prompt).toContain("expense_minor becomes expense");
    expect(prompt).toContain("zł is the Polish złoty (PLN)");
    expect(prompt).toContain("€ is the euro (EUR)");
    expect(prompt).toContain("written with its code after the number, for example 10,00 USD");
    expect(prompt).toContain("42,00 € stays 42,00 €");
    expect(prompt).toContain("Never write zł for an amount of another currency");
  });

  it("forbids predictions, other scripts and English identifiers in the answer", () => {
    expect(prompt).toContain("Never predict or guess anything about the future");
    expect(prompt).toContain("Write only Polish with Latin letters");
    expect(prompt).toContain("Never write English identifiers of the data in the answer");
  });

  it("gives the Polish name of every report view and reporting class", () => {
    for (const name of [
      ...Object.values(reportingViewNames),
      ...Object.values(reportingClassNames),
    ]) {
      expect(prompt).toContain(name);
    }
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
