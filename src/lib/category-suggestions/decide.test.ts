import { describe, expect, it } from "vitest";

import type { Candidate, RejectedSuggestion } from "@/lib/category-suggestions/cascade";
import {
  type CurrentSuggestion,
  decideSuggestion,
  type SuggestionDecision,
} from "@/lib/category-suggestions/decide";
import type { SuggestionSource } from "@/lib/category-suggestions/sources";
import { CategoryIdSchema, ClassificationRuleIdSchema } from "@/lib/ids";
import type { Target } from "@/lib/rules/target";

const ruleId = (n: number) =>
  ClassificationRuleIdSchema.parse(`019a1b2c-3d4e-7f00-8a00-0000000001${String(n).padStart(2, "0")}`);
const CATEGORY_A = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c1");
const CATEGORY_B = CategoryIdSchema.parse("019a1b2c-3d4e-7f00-8a00-0000000000c2");

const TARGET_A: Target = { categoryId: CATEGORY_A, label: "Etykieta A", reportingClass: "standard" };
const TARGET_B: Target = { categoryId: CATEGORY_B, label: null, reportingClass: "standard" };

/** Every source but the model, which a run of the rules and the history does not evaluate. */
const EVALUATED: SuggestionSource[] = [
  "counterparty_rule",
  "description_rule",
  "exact_history",
  "similar_history",
];

const SOURCES: SuggestionSource[] = [...EVALUATED, "model"];

function rulesOf(source: SuggestionSource) {
  return source === "counterparty_rule" || source === "description_rule" ? [ruleId(1)] : [];
}

function pending(source: SuggestionSource, fresh = true): CurrentSuggestion {
  return { source, status: "pending", target: TARGET_A, ruleIds: rulesOf(source), fresh };
}

function target(
  source: SuggestionSource,
  to: Target = TARGET_A,
): Extract<Candidate, { kind: "target" }> {
  return {
    kind: "target",
    source,
    ruleIds: rulesOf(source),
    target: to,
    confidenceBps: null,
    reason: null,
  };
}

const CONFLICT: Candidate = {
  kind: "conflict",
  source: "description_rule",
  ruleIds: [ruleId(1), ruleId(2)],
};

const NONE: Candidate = { kind: "none" };
const KEEP: SuggestionDecision = { action: "keep" };
const REFRESH: SuggestionDecision = { action: "refresh" };
const CREATE: SuggestionDecision = { action: "create" };
const WITHDRAW: SuggestionDecision = { action: "withdraw" };
const SUPERSEDE: SuggestionDecision = { action: "replace", oldStatus: "superseded" };
const WITHDRAW_AND_CREATE: SuggestionDecision = { action: "replace", oldStatus: "withdrawn" };

function decide(
  current: CurrentSuggestion | null,
  candidate: Candidate,
  rejected: RejectedSuggestion[] = [],
  evaluated: SuggestionSource[] = EVALUATED,
): SuggestionDecision {
  return decideSuggestion(current, candidate, rejected, evaluated);
}

describe("decideSuggestion without a current suggestion", () => {
  it.each(SOURCES)("creates a target from %s", (source) => {
    expect(decide(null, target(source))).toEqual(CREATE);
  });

  it("creates a conflict and does nothing without a candidate", () => {
    expect(decide(null, CONFLICT)).toEqual(CREATE);
    expect(decide(null, NONE)).toEqual({ action: "none" });
  });

  it("does not create a candidate the user rejected, also with its label in another case", () => {
    const rejected = [
      { source: "description_rule" as const, target: { ...TARGET_A, label: "etykieta a" }, ruleIds: [ruleId(1)] },
    ];
    expect(decide(null, target("description_rule"), rejected)).toEqual({ action: "none" });
    // Another set of rules is another suggestion.
    expect(
      decide(null, { ...target("description_rule"), ruleIds: [ruleId(1), ruleId(2)] }, rejected),
    ).toEqual(CREATE);
  });
});

// Each current suggestion (pending from every source, a conflict) against no
// candidate, a weaker one, the same one, another one of its own source, a
// stronger one and a conflict of the rules of the description.
describe.each([
  {
    current: pending("counterparty_rule"),
    none: WITHDRAW,
    weaker: WITHDRAW_AND_CREATE,
    stronger: null,
    conflict: WITHDRAW_AND_CREATE,
  },
  {
    current: pending("description_rule"),
    none: WITHDRAW,
    weaker: WITHDRAW_AND_CREATE,
    stronger: SUPERSEDE,
    conflict: SUPERSEDE,
  },
  {
    current: pending("exact_history"),
    none: WITHDRAW,
    weaker: WITHDRAW_AND_CREATE,
    stronger: SUPERSEDE,
    conflict: SUPERSEDE,
  },
  {
    current: pending("similar_history"),
    none: WITHDRAW,
    weaker: WITHDRAW_AND_CREATE,
    stronger: SUPERSEDE,
    conflict: SUPERSEDE,
  },
  {
    // Not evaluated by the run: only a stronger candidate replaces it.
    current: pending("model"),
    none: KEEP,
    weaker: null,
    stronger: SUPERSEDE,
    conflict: SUPERSEDE,
  },
])("decideSuggestion with a pending suggestion from $current.source", (row) => {
  const { source } = row.current;
  const rank = SOURCES.indexOf(source);

  it("keeps the same suggestion, and refreshes it at another version", () => {
    expect(decide(row.current, target(source))).toEqual(KEEP);
    expect(decide({ ...row.current, fresh: false }, target(source))).toEqual(REFRESH);
  });

  it("keeps the same suggestion with its label in another case", () => {
    expect(decide(row.current, target(source, { ...TARGET_A, label: " etykieta a " }))).toEqual(
      KEEP,
    );
  });

  it("supersedes it with another target of its own source", () => {
    expect(decide(row.current, target(source, TARGET_B))).toEqual(SUPERSEDE);
  });

  it("handles no candidate", () => {
    expect(decide(row.current, NONE)).toEqual(row.none);
  });

  it.runIf(row.current.source === "model")("refreshes a stale one it cannot judge", () => {
    expect(decide({ ...row.current, fresh: false }, NONE)).toEqual(REFRESH);
  });

  it.runIf(row.weaker !== null)("handles a weaker candidate", () => {
    expect(decide(row.current, target(SOURCES[rank + 1], TARGET_B))).toEqual(row.weaker);
  });

  it.runIf(row.stronger !== null)("handles a stronger candidate", () => {
    expect(decide(row.current, target(SOURCES[rank - 1], TARGET_B))).toEqual(row.stronger);
    // The same target from a stronger source is another suggestion too.
    expect(decide(row.current, target(SOURCES[rank - 1]))).toEqual(row.stronger);
  });

  it("handles a conflict of the rules of the description", () => {
    expect(decide(row.current, CONFLICT)).toEqual(row.conflict);
  });
});

describe("decideSuggestion with a conflict", () => {
  const conflict: CurrentSuggestion = {
    source: "description_rule",
    status: "conflict",
    target: null,
    ruleIds: [ruleId(2), ruleId(1)],
    fresh: true,
  };

  it("keeps the same conflict, and refreshes it at another version", () => {
    expect(decide(conflict, CONFLICT)).toEqual(KEEP);
    expect(decide({ ...conflict, fresh: false }, CONFLICT)).toEqual(REFRESH);
  });

  it("supersedes it with a conflict of other rules or a target of its layer", () => {
    expect(decide(conflict, { ...CONFLICT, ruleIds: [ruleId(1), ruleId(3)] })).toEqual(SUPERSEDE);
    expect(decide(conflict, target("description_rule"))).toEqual(SUPERSEDE);
    expect(decide(conflict, target("counterparty_rule"))).toEqual(SUPERSEDE);
  });

  it("withdraws it when the rules no longer conflict", () => {
    expect(decide(conflict, NONE)).toEqual(WITHDRAW);
    expect(decide(conflict, target("exact_history"))).toEqual(WITHDRAW_AND_CREATE);
  });
});

describe("decideSuggestion with rejected suggestions", () => {
  const rejected = [{ source: "description_rule" as const, target: TARGET_B, ruleIds: [ruleId(1)] }];

  it("treats a rejected candidate as none", () => {
    expect(decide(pending("description_rule"), target("description_rule", TARGET_B), rejected)).toEqual(
      WITHDRAW,
    );
    expect(decide(pending("model"), target("description_rule", TARGET_B), rejected)).toEqual(KEEP);
  });
});

describe("decideSuggestion and the sources of the run", () => {
  it("keeps a suggestion of a source the run did not evaluate", () => {
    expect(decide(pending("exact_history"), NONE, [], ["description_rule"])).toEqual(KEEP);
    expect(
      decide({ ...pending("exact_history"), fresh: false }, NONE, [], ["description_rule"]),
    ).toEqual(REFRESH);
    expect(decide(pending("description_rule"), NONE, [], ["description_rule"])).toEqual(WITHDRAW);
  });
});
