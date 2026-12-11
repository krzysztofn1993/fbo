// The question to the model and the check of its answer, with a scripted
// client: the request holds only the allowed fields, whatever the transaction
// read holds, with long numbers and IBANs masked and only the categories the
// model may choose; and each kind of answer becomes a suggestion, none, or an
// invalid answer. No real model is called.

import { describe, expect, it } from "vitest";

import {
  askableAmounts,
  askModel,
  buildModelRequest,
  maskForModel,
  type ModelCategoryOption,
  offeredCategoriesKey,
  offeredCategoriesKeys,
  type ModelQuestionTransaction,
  readModelAnswer,
} from "@/lib/category-suggestions/model";
import { CategoryIdSchema } from "@/lib/ids";
import type { ModelClient, ModelTurnEvent, ModelTurnMessage, ModelTurnRequest } from "@/lib/model/client";

const category = (n: number) => CategoryIdSchema.parse(`01900000-0000-7000-8000-0000000e00${String(n).padStart(2, "0")}`);

const CATEGORIES: ModelCategoryOption[] = [
  { id: category(1), path: "Kategoria A", kind: "expense", type: "standard", selectable: true },
  // A root with subcategories cannot be chosen.
  { id: category(2), path: "Kategoria B", kind: "expense", type: "standard", selectable: false },
  { id: category(3), path: "Kategoria B / Podkategoria 1", kind: "expense", type: "standard", selectable: true },
  // The model never makes up a label.
  { id: category(4), path: "Kategoria C", kind: "expense", type: "labeled", selectable: true },
  { id: category(5), path: "Przychód 1", kind: "income", type: "standard", selectable: true },
  { id: category(6), path: "Przelew 1", kind: "transfer", type: "standard", selectable: true },
];

const TRANSACTION: ModelQuestionTransaction = {
  description: "  Sklep  1   zakupy ",
  counterpartyName: "Sklep 1 sp. z o.o.",
  amountMinor: -4590n,
  currency: "PLN",
};

describe("maskForModel", () => {
  it.each([
    ["Przelew PL61 1090 1014 0000 0712 1981 2874 czynsz", "Przelew *** czynsz"],
    ["PRZELEW PL61 1090 1014 0000 0712 1981 2874 CZYNSZ", "PRZELEW *** CZYNSZ"],
    ["Przelew PL61109010140000071219812874", "Przelew ***"],
    ["Przelew GB29 NWBK 6016 1331 9268 19", "Przelew GB29 NWBK ***"],
    ["Karta 1234 5678 9012 3456 sklep", "Karta *** sklep"],
    ["Zamówienie 12345678", "Zamówienie ***"],
    ["Tel. 600-100-200", "Tel. ***"],
    ["Sklep 1234567 zakupy", "Sklep 1234567 zakupy"],
    ["Bilet 2 osoby", "Bilet 2 osoby"],
  ])("masks %s", (text, masked) => {
    expect(maskForModel(text)).toBe(masked);
  });

  it("gives null for no text or a blank one", () => {
    expect(maskForModel(null)).toBeNull();
    expect(maskForModel("  ")).toBeNull();
  });
});

describe("askableAmounts", () => {
  it("says for which amounts buildModelRequest offers any category", () => {
    const amounts = { income: 5000n, expense: -5000n, zero: 0n } as const;
    for (const categories of [
      CATEGORIES,
      CATEGORIES.filter((option) => option.kind !== "income"),
      CATEGORIES.filter((option) => option.kind !== "income" && option.kind !== "transfer"),
      CATEGORIES.filter((option) => option.type === "labeled"),
      [],
    ]) {
      const askable = askableAmounts(categories);
      for (const [key, amountMinor] of Object.entries(amounts)) {
        expect(askable[key as keyof typeof amounts]).toBe(
          buildModelRequest({ ...TRANSACTION, amountMinor }, categories) !== null,
        );
      }
    }
    expect(askableAmounts(CATEGORIES.filter((option) => option.kind === "expense"))).toEqual({
      income: false,
      expense: true,
      zero: true,
    });
  });
});

describe("offeredCategoriesKey", () => {
  const key = (categories: readonly ModelCategoryOption[], direction: "income" | "expense" | null) =>
    offeredCategoriesKey(categories, direction);

  it("is a SHA-256 in hexadecimal, the same for the same list in any order", () => {
    expect(key(CATEGORIES, "expense")).toMatch(/^[0-9a-f]{64}$/);
    expect(key([...CATEGORIES].reverse(), "expense")).toBe(key(CATEGORIES, "expense"));
    // The one buildModelRequest keeps with the question.
    expect(buildModelRequest(TRANSACTION, CATEGORIES)?.offeredKey).toBe(key(CATEGORIES, "expense"));
  });

  it("changes with the categories offered for the direction, and only with them", () => {
    const expense = key(CATEGORIES, "expense");
    const added: ModelCategoryOption = {
      id: category(7),
      path: "Usługi",
      kind: "expense",
      type: "standard",
      selectable: true,
    };
    // A category added, renamed, made selectable, without labels, or of another kind.
    expect(key([...CATEGORIES, added], "expense")).not.toBe(expense);
    expect(
      key(CATEGORIES.map((c) => (c.id === category(1) ? { ...c, path: "Kategoria A2" } : c)), "expense"),
    ).not.toBe(expense);
    expect(
      key(CATEGORIES.map((c) => (c.id === category(2) ? { ...c, selectable: true } : c)), "expense"),
    ).not.toBe(expense);
    expect(
      key(CATEGORIES.map((c) => (c.id === category(4) ? { ...c, type: "standard" } : c)), "expense"),
    ).not.toBe(expense);
    expect(
      key(CATEGORIES.map((c) => (c.id === category(5) ? { ...c, kind: "expense" } : c)), "expense"),
    ).not.toBe(expense);
    // A labeled category or one of income does not change what an expense is offered.
    expect(
      key([...CATEGORIES, { ...added, type: "labeled" }, { ...added, id: category(8), kind: "income" }], "expense"),
    ).toBe(expense);
  });

  it("gives one key per kind of amount", () => {
    expect(offeredCategoriesKeys(CATEGORIES)).toEqual({
      income: key(CATEGORIES, "income"),
      expense: key(CATEGORIES, "expense"),
      zero: key(CATEGORIES, null),
    });
  });
});

describe("buildModelRequest", () => {
  it("sends only the allowed fields, whatever else the transaction read holds", () => {
    // A row with more than the model may see, as a careless read would give it.
    const row = {
      ...TRANSACTION,
      id: "01900000-0000-7000-8000-0000000e1001",
      accountId: "01900000-0000-7000-8000-0000000e2001",
      accountNumber: "PL61109010140000071219812874",
      comment: "notatka prywatna",
      bankTransactionId: "bank-tx-1",
      raw: { iban: "PL61109010140000071219812874" },
    };
    const built = buildModelRequest(row, CATEGORIES);
    expect(built).not.toBeNull();
    const request = built?.request;
    expect(Object.keys(request ?? {}).sort()).toEqual(
      ["categories", "counterparty", "currency", "description", "direction"].sort(),
    );
    expect(request).toEqual({
      description: "Sklep 1 zakupy",
      counterparty: "Sklep 1 sp. z o.o.",
      direction: "expense",
      currency: "PLN",
      categories: [
        { key: "k1", name: "Kategoria A" },
        { key: "k2", name: "Kategoria B / Podkategoria 1" },
        { key: "k3", name: "Przelew 1" },
      ],
    });
    const sent = JSON.stringify(request);
    for (const secret of ["notatka", "bank-tx-1", "0000000e1001", "0000000e2001", "1090", "-4590", "0000000e00"]) {
      expect(sent).not.toContain(secret);
    }
  });

  it("offers income categories to income and keeps the IDs of the keys here", () => {
    const built = buildModelRequest({ ...TRANSACTION, amountMinor: 10000n }, CATEGORIES);
    expect(built?.request.direction).toBe("income");
    expect(built?.request.categories).toEqual([
      { key: "k1", name: "Przychód 1" },
      { key: "k2", name: "Przelew 1" },
    ]);
    expect(built?.categoryIds.get("k1")).toBe(category(5));
  });

  it("asks nothing when no category fits", () => {
    expect(buildModelRequest({ ...TRANSACTION, amountMinor: 10000n }, CATEGORIES.slice(0, 4))).toBeNull();
  });
});

/** A client that answers each turn with the given message and remembers the requests. */
class FakeClient implements ModelClient {
  readonly requests: ModelTurnRequest[] = [];
  constructor(private readonly message: ModelTurnMessage) {}

  async *streamTurn(request: ModelTurnRequest): AsyncGenerator<ModelTurnEvent> {
    this.requests.push(request);
    yield { type: "message", ...this.message };
  }
}

function toolCall(input: unknown): ModelTurnMessage {
  return {
    content: [{ type: "tool_use", id: "call-1", name: "suggest_category", input }],
    stopReason: "tool_use",
  };
}

describe("askModel", () => {
  it("sends the request as the only message and the one tool, and reads a suggestion", async () => {
    const built = buildModelRequest(TRANSACTION, CATEGORIES);
    if (built === null) {
      throw new Error("expected a request");
    }
    const client = new FakeClient(
      toolCall({ category: "k2", confidenceBps: 8200, reason: "  Zakupy w sklepie  " }),
    );
    const answer = await askModel(client, built);

    expect(client.requests).toHaveLength(1);
    const [sent] = client.requests;
    expect(sent.messages).toEqual([{ role: "user", content: JSON.stringify(built.request) }]);
    expect(JSON.parse(sent.messages[0].content as string)).toEqual(built.request);
    expect(sent.tools.map((tool) => tool.name)).toEqual(["suggest_category"]);
    expect(sent.toolChoice).toBe("auto");
    expect(answer).toEqual({
      outcome: "suggested",
      candidate: {
        kind: "target",
        source: "model",
        ruleIds: [],
        target: { categoryId: category(3), label: null, reportingClass: "standard" },
        confidenceBps: 8200,
        reason: "Zakupy w sklepie",
      },
    });
  });
});

describe("readModelAnswer", () => {
  const keys = new Map([["k1", category(1)]]);

  it.each([
    ["no tool call", { content: [{ type: "text", text: "Nie wiem." }], stopReason: "end_turn" }, "no_suggestion"],
    ["no category", toolCall({ category: null, confidenceBps: 9000, reason: "Brak" }), "no_suggestion"],
    ["a confidence below 70 %", toolCall({ category: "k1", confidenceBps: 6999, reason: "Może" }), "no_suggestion"],
    ["a key that was not offered", toolCall({ category: "k9", confidenceBps: 9000, reason: "Tak" }), "invalid_answer"],
    ["a category ID in place of a key", toolCall({ category: category(1), confidenceBps: 9000, reason: "Tak" }), "invalid_answer"],
    ["a confidence that is no whole number", toolCall({ category: "k1", confidenceBps: 0.9, reason: "Tak" }), "invalid_answer"],
    ["a confidence out of range", toolCall({ category: "k1", confidenceBps: 12000, reason: "Tak" }), "invalid_answer"],
    ["a reason too long", toolCall({ category: "k1", confidenceBps: 9000, reason: "x".repeat(201) }), "invalid_answer"],
    ["no reason", toolCall({ category: "k1", confidenceBps: 9000 }), "invalid_answer"],
  ] as const)("gives %s no candidate", (_name, message, outcome) => {
    expect(readModelAnswer(message as ModelTurnMessage, keys)).toEqual({
      outcome,
      candidate: { kind: "none" },
    });
  });

  it("takes a confidence of exactly 70 % and keeps a blank reason as none", () => {
    expect(readModelAnswer(toolCall({ category: "k1", confidenceBps: 7000, reason: " " }), keys)).toMatchObject({
      outcome: "suggested",
      candidate: { confidenceBps: 7000, reason: null },
    });
  });
});
