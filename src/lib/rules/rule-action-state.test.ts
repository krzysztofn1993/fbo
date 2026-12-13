import { describe, expect, it } from "vitest";

import { CategoryIdSchema, TransactionIdSchema } from "@/lib/ids";
import {
  deleteRuleErrorState,
  EMPTY_RULE_FORM_VALUES,
  ruleErrorState,
  ruleFormValuesFrom,
} from "@/lib/rules/rule-action-state";

describe("ruleErrorState", () => {
  it("puts each refusal at its field, a syntax error apart from an unsafe pattern", () => {
    const invalid = ruleErrorState(["invalid"]);
    const unsafe = ruleErrorState(["unsafe"]);
    expect(invalid).toMatchObject({ status: "error", message: "Popraw zaznaczone pola." });
    expect(invalid.status === "error" && invalid.fields.text).toMatch(/składnię/);
    expect(unsafe.status === "error" && unsafe.fields.text).toMatch(/bardzo długo/);
  });

  it("names every refused field once, the first message of a field winning", () => {
    expect(
      ruleErrorState(["empty", "unsafe", "category-required", "priority-out-of-range"]),
    ).toEqual({
      status: "error",
      message: "Popraw zaznaczone pola.",
      fields: {
        text: "Wpisz tekst.",
        categoryId: "Wybierz kategorię.",
        priority: "Wpisz liczbę całkowitą od 0 do 10 000.",
      },
    });
    expect(ruleErrorState(["label-required"])).toMatchObject({
      fields: { label: "Ta kategoria wymaga etykiety." },
    });
  });

  it("gives a problem of the whole form as its message, with the values sent", () => {
    const values = { ...EMPTY_RULE_FORM_VALUES, text: "sklep" };
    expect(ruleErrorState(["write-failed"], values)).toEqual({
      status: "error",
      message: "Nie udało się zapisać. Spróbuj ponownie.",
      fields: {},
      values,
    });
  });
});

describe("deleteRuleErrorState", () => {
  it("says a rule that is not there is gone", () => {
    expect(deleteRuleErrorState("not-found")).toEqual({
      status: "error",
      message: "Nie ma takiej reguły. Odśwież stronę.",
    });
  });
});

describe("ruleFormValuesFrom", () => {
  const transactionId = TransactionIdSchema.parse("01900000-0000-7000-8000-0000000000e1");
  const categoryId = CategoryIdSchema.parse("01900000-0000-7000-8000-0000000000c1");

  it("fills „opis jest równy” with the target and direction of the transaction, any account", () => {
    expect(
      ruleFormValuesFrom({
        transactionId,
        text: "Sklep (test). 1",
        counterpartyName: null,
        target: { categoryId, label: "Etykieta 1", reportingClass: "business_expense" },
        direction: "expense",
        preview: null,
      }),
    ).toEqual({
      mode: "equals",
      text: "Sklep (test). 1",
      categoryId,
      label: "Etykieta 1",
      reportingClass: "business_expense",
      priority: "100",
      direction: "expense",
      accountId: "",
    });
  });

  it("leaves the label empty without one and the direction open for a zero amount", () => {
    expect(
      ruleFormValuesFrom({
        transactionId,
        text: "Sklep 1",
        counterpartyName: null,
        target: { categoryId, label: null, reportingClass: "standard" },
        direction: null,
        preview: null,
      }),
    ).toMatchObject({ label: "", direction: "any" });
  });

  it("fills „kontrahent jest równy” the name of the other party when the transaction has one", () => {
    expect(
      ruleFormValuesFrom({
        transactionId,
        text: "Płatność kartą 1",
        counterpartyName: "SKLEP 1",
        target: { categoryId, label: null, reportingClass: "standard" },
        direction: "expense",
        preview: null,
      }),
    ).toMatchObject({ mode: "counterparty", text: "SKLEP 1", categoryId, direction: "expense" });
  });
});
