import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  normalizeCategoryName,
  parseCategoryLayout,
  readCategoryLayoutFile,
  resolveLayoutPeople,
} from "@/lib/legacy/category-layout";

function problemsOf(value: unknown): string[] {
  const result = parseCategoryLayout(typeof value === "string" ? value : JSON.stringify(value));
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.problems;
}

describe("normalizeCategoryName", () => {
  it("trims, collapses inner whitespace and lowercases with Polish letters", () => {
    expect(normalizeCategoryName("  Łąka \t  ĆMA  ")).toBe("łąka ćma");
    expect(normalizeCategoryName("Kategoria A")).toBe(normalizeCategoryName("kategoria  a"));
  });
});

describe("parseCategoryLayout", () => {
  it("reads roots in order, with children and the labeled type", () => {
    const result = parseCategoryLayout(
      JSON.stringify({
        roots: [
          { name: "Kategoria B", children: ["Podkategoria 2", "Podkategoria 1"] },
          { name: "Kategoria A", type: "labeled" },
          { name: "Kategoria C" },
        ],
      }),
    );

    expect(result).toEqual({
      ok: true,
      layout: {
        roots: [
          { name: "Kategoria B", labeled: false, children: ["Podkategoria 2", "Podkategoria 1"] },
          { name: "Kategoria A", labeled: true, children: [] },
          { name: "Kategoria C", labeled: false, children: [] },
        ],
      },
    });
  });

  it("rejects text that is not JSON", () => {
    expect(problemsOf("{ roots: [")).toEqual(["The category layout file is not valid JSON."]);
  });

  it("rejects a file without a roots array", () => {
    for (const value of [{}, { roots: {} }, [], "null"]) {
      expect(problemsOf(value)[0]).toContain('"roots"');
    }
  });

  it("rejects children on a labeled root", () => {
    const problems = problemsOf({
      roots: [{ name: "Kategoria A", type: "labeled", children: ["Podkategoria 1"] }],
    });
    expect(problems).toEqual(['roots[0] "Kategoria A" is labeled, so it cannot have "children".']);
  });

  it("rejects two roots with the same name after normalization", () => {
    const problems = problemsOf({ roots: [{ name: "Kategoria A" }, { name: " kategoria  A" }] });
    expect(problems).toEqual(['roots[1] " kategoria  A" repeats the name of roots[0].']);
  });

  it("rejects two children of one root with the same name after normalization", () => {
    const problems = problemsOf({
      roots: [{ name: "Kategoria A", children: ["Podkategoria Ł", "podkategoria ł "] }],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("repeats the name of children[0]");
  });

  it("allows the same child name under different roots", () => {
    const result = parseCategoryLayout(
      JSON.stringify({
        roots: [
          { name: "Kategoria A", children: ["Podkategoria 1"] },
          { name: "Kategoria B", children: ["Podkategoria 1"] },
        ],
      }),
    );
    expect(result.ok).toBe(true);
  });

  it("rejects malformed entries, unknown types and unknown fields", () => {
    const problems = problemsOf({
      roots: [
        "Kategoria A",
        { name: "" },
        { name: "Kategoria B", type: "standard" },
        { name: "Kategoria C", childern: [] },
        { name: "Kategoria D", children: "Podkategoria 1" },
        { name: "Kategoria E", children: [1] },
      ],
    });
    expect(problems).toEqual([
      "roots[0] must be an object.",
      "roots[1].name must be a non-empty string.",
      'roots[2] "Kategoria B": "type" must be "labeled" when present.',
      'roots[3] has an unknown field "childern".',
      'roots[4] "Kategoria D": "children" must be an array of names.',
      'roots[5] "Kategoria E": children[0] must be a non-empty string.',
    ]);
  });

  it("keeps the old name of a root that the layout renames", () => {
    const result = parseCategoryLayout(
      JSON.stringify({
        roots: [
          { name: "Wpływy", legacyName: "Income", children: ["Premia"] },
          { name: "Kategoria A" },
        ],
      }),
    );
    expect(result).toEqual({
      ok: true,
      layout: {
        roots: [
          { name: "Wpływy", legacyName: "Income", labeled: false, children: ["Premia"] },
          { name: "Kategoria A", labeled: false, children: [] },
        ],
      },
    });
  });

  it("rejects an empty or non-string legacyName", () => {
    expect(
      problemsOf({
        roots: [
          { name: "Kategoria A", legacyName: " " },
          { name: "Kategoria B", legacyName: 1 },
        ],
      }),
    ).toEqual([
      'roots[0] "Kategoria A": "legacyName" must be a non-empty string when present.',
      'roots[1] "Kategoria B": "legacyName" must be a non-empty string when present.',
    ]);
  });

  it("rejects two roots that resolve to the same old name", () => {
    expect(
      problemsOf({
        roots: [
          { name: "Kategoria A", legacyName: "Old  Name" },
          { name: "Kategoria B", legacyName: "old name" },
        ],
      }),
    ).toEqual(['roots[1] "Kategoria B" matches the same old root category as roots[0].']);
    expect(
      problemsOf({
        roots: [{ name: "Kategoria A" }, { name: "Kategoria B", legacyName: "kategoria a" }],
      }),
    ).toEqual(['roots[1] "Kategoria B" matches the same old root category as roots[0].']);
  });

  it("rejects a rename to a name another root already has", () => {
    expect(
      problemsOf({
        roots: [{ name: "Kategoria A" }, { name: "kategoria  A", legacyName: "Income" }],
      }),
    ).toEqual(['roots[1] "kategoria  A" repeats the name of roots[0].']);
  });

  it("reads account entries when the file has them", () => {
    const result = parseCategoryLayout(
      JSON.stringify({
        roots: [{ name: "Kategoria A" }],
        accounts: [
          { name: "Konto wspólne", legacyNames: ["bank 1", "bank 2"] },
          { name: "Gotówka", legacyNames: ["cash 1"] },
        ],
      }),
    );
    expect(result).toEqual({
      ok: true,
      layout: {
        roots: [{ name: "Kategoria A", labeled: false, children: [] }],
        accounts: [
          { name: "Konto wspólne", legacyNames: ["bank 1", "bank 2"] },
          { name: "Gotówka", legacyNames: ["cash 1"] },
        ],
      },
    });
  });

  it("rejects malformed account entries and unknown top-level fields", () => {
    expect(problemsOf({ roots: [], accounts: {} })).toEqual(['"accounts" must be an array.']);
    expect(problemsOf({ roots: [], acounts: [] })).toEqual([
      'The category layout file has an unknown field "acounts".',
    ]);
    expect(
      problemsOf({
        roots: [],
        accounts: [
          "bank 1",
          { name: "", legacyNames: ["bank 1"] },
          { name: "Konto A", legacyNames: [] },
          { name: "Konto B", legacyName: ["bank 2"] },
          { name: "Konto C", legacyNames: ["bank 3", " "] },
        ],
      }),
    ).toEqual([
      "accounts[0] must be an object.",
      "accounts[1].name must be a non-empty string.",
      'accounts[2] "Konto A": "legacyNames" must be a non-empty array of names.',
      'accounts[3] has an unknown field "legacyName".',
      'accounts[3] "Konto B": "legacyNames" must be a non-empty array of names.',
      'accounts[4] "Konto C": legacyNames[1] must be a non-empty string.',
    ]);
  });

  it("rejects an old account listed twice and new account names that collide", () => {
    expect(
      problemsOf({
        roots: [],
        accounts: [
          { name: "Konto A", legacyNames: ["bank 1", "Bank  1"] },
          { name: "Konto B", legacyNames: ["bank 2"] },
          { name: "Konto C", legacyNames: ["BANK 2"] },
          { name: "konto  a", legacyNames: ["bank 3"] },
        ],
      }),
    ).toEqual([
      'accounts[0] "Konto A" lists the old account "Bank  1" twice.',
      'accounts[2] "Konto C" lists the old account "BANK 2" that accounts[1] lists.',
      'accounts[3] "konto  a" repeats the name of accounts[0].',
    ]);
  });

  it("reports a malformed field together with the rest of the problems of the file", () => {
    // A bad field in one entry hides neither the other checks of that entry
    // nor the problems of later entries, and the problems keep file order.
    expect(
      problemsOf({
        roots: [
          { name: "Kategoria A", legacyName: 1, childern: [] },
          { name: "kategoria a", type: "standard", children: ["Podkategoria 1", 2] },
        ],
        accounts: [{ name: "Konto A", legacyNames: "bank 1", extra: true }],
      }),
    ).toEqual([
      'roots[0] has an unknown field "childern".',
      'roots[0] "Kategoria A": "legacyName" must be a non-empty string when present.',
      'roots[1] "kategoria a": "type" must be "labeled" when present.',
      'roots[1] "kategoria a" repeats the name of roots[0].',
      'roots[1] "kategoria a": children[1] must be a non-empty string.',
      'accounts[0] has an unknown field "extra".',
      'accounts[0] "Konto A": "legacyNames" must be a non-empty array of names.',
    ]);
  });

  it("rejects null in place of an optional field", () => {
    expect(
      problemsOf({ roots: [{ name: "Kategoria A", legacyName: null, type: null, children: null }] }),
    ).toEqual([
      'roots[0] "Kategoria A": "legacyName" must be a non-empty string when present.',
      'roots[0] "Kategoria A": "type" must be "labeled" when present.',
      'roots[0] "Kategoria A": "children" must be an array of names.',
    ]);
    expect(problemsOf({ roots: [], accounts: null })).toEqual(['"accounts" must be an array.']);
  });

  it("allows renaming one root to the old name of another renamed root", () => {
    const result = parseCategoryLayout(
      JSON.stringify({
        roots: [
          { name: "Kategoria B", legacyName: "Kategoria A" },
          { name: "Kategoria C", legacyName: "Kategoria B" },
        ],
      }),
    );
    expect(result.ok).toBe(true);
  });
});

describe("parseCategoryLayout with people", () => {
  it("reads the people and the person of each account entry", () => {
    const result = parseCategoryLayout(
      JSON.stringify({
        roots: [],
        people: ["osoba A", "osoba B", "osoba C"],
        accounts: [
          { name: "bank 1 konto", legacyNames: ["bank 1 konto"], person: "osoba A" },
          { name: "gotówka", legacyNames: ["gotówka"], person: "Wspólne" },
          { name: "bank 2", legacyNames: ["bank 2"] },
        ],
      }),
    );
    expect(result).toEqual({
      ok: true,
      layout: {
        roots: [],
        people: ["osoba A", "osoba B", "osoba C"],
        accounts: [
          { name: "bank 1 konto", legacyNames: ["bank 1 konto"], person: "osoba A" },
          { name: "gotówka", legacyNames: ["gotówka"], person: "Wspólne" },
          { name: "bank 2", legacyNames: ["bank 2"] },
        ],
      },
    });
  });

  it("rejects a person listed twice, regardless of case and spacing", () => {
    expect(problemsOf({ roots: [], people: ["osoba A", "osoba B", " OSOBA  a"] })).toEqual([
      'people[2] " OSOBA  a" repeats the name of people[0].',
    ]);
  });

  it("rejects empty names of people and of the person of an account", () => {
    expect(
      problemsOf({
        roots: [],
        people: ["osoba A", " ", 3],
        accounts: [
          { name: "bank 1", legacyNames: ["bank 1"], person: "" },
          { name: "bank 2", legacyNames: ["bank 2"], person: null },
        ],
      }),
    ).toEqual([
      'accounts[0] "bank 1": "person" must be a non-empty string when present.',
      'accounts[1] "bank 2": "person" must be a non-empty string when present.',
      "people[1] must be a non-empty string.",
      "people[2] must be a non-empty string.",
    ]);
    expect(problemsOf({ roots: [], people: "osoba A" })).toEqual([
      '"people" must be an array of names.',
    ]);
  });
});

describe("parseCategoryLayout with the built-in refunds", () => {
  /** A "builtin" entry with the made-up entries of `docs/migration.md`, and `fields` on top. */
  function builtin(fields: Record<string, unknown> = {}) {
    return {
      builtin: "refunds",
      fromSubcategories: {
        legacyRoot: "Kategoria B",
        entries: [
          "refund 1",
          { legacyName: "refnud 2", label: "refund 2" },
          { legacyName: "tax refund 1", label: "Podatek" },
          { legacyName: "tax refund 2", label: "Podatek" },
        ],
      },
      ...fields,
    };
  }

  it("places the entry among the roots and reads the subcategories it gathers as labels", () => {
    const result = parseCategoryLayout(
      JSON.stringify({
        roots: [
          { name: "Kategoria A" },
          builtin({ name: "Zwroty i rabaty" }),
          { name: "Kategoria B", children: ["Wynagrodzenie"] },
        ],
      }),
    );
    expect(result).toEqual({
      ok: true,
      layout: {
        roots: [
          { name: "Kategoria A", labeled: false, children: [] },
          { name: "Kategoria B", labeled: false, children: ["Wynagrodzenie"] },
        ],
        builtin: {
          role: "refunds",
          name: "Zwroty i rabaty",
          before: 1,
          legacyRoot: "Kategoria B",
          gathered: [
            { legacyName: "refund 1", label: "refund 1" },
            { legacyName: "refnud 2", label: "refund 2" },
            { legacyName: "tax refund 1", label: "Podatek" },
            { legacyName: "tax refund 2", label: "Podatek" },
          ],
        },
      },
    });
  });

  it("keeps the name of the built-in category when the entry gives none", () => {
    const result = parseCategoryLayout(JSON.stringify({ roots: [builtin()] }));
    expect(result.ok && result.layout.builtin).toMatchObject({ role: "refunds", before: 0 });
    expect(result.ok && result.layout.builtin !== undefined && "name" in result.layout.builtin).toBe(
      false,
    );
  });

  it("rejects a second builtin entry", () => {
    expect(problemsOf({ roots: [builtin(), { name: "Kategoria A" }, builtin()] })).toEqual([
      'roots[2] is a second "builtin" entry; roots[0] is the first.',
    ]);
  });

  it("rejects legacyName, type and children on the builtin entry, and unknown fields", () => {
    expect(
      problemsOf({
        roots: [
          builtin({
            legacyName: "Kategoria B",
            type: "labeled",
            children: ["refund 1"],
            label: "Zwroty",
          }),
        ],
      }),
    ).toEqual([
      'roots[0] (built-in "refunds") cannot have "legacyName": the built-in category is no old root category.',
      'roots[0] (built-in "refunds") cannot have "type": the built-in category is no old root category.',
      'roots[0] (built-in "refunds") cannot have "children": the built-in category is no old root category.',
      'roots[0] (built-in "refunds") has an unknown field "label".',
    ]);
  });

  it("rejects an empty list of subcategories and a missing or malformed one", () => {
    expect(
      problemsOf({
        roots: [{ builtin: "refunds", fromSubcategories: { legacyRoot: "Kategoria B", entries: [] } }],
      }),
    ).toEqual([
      'roots[0] (built-in "refunds"): fromSubcategories.entries must be a non-empty array.',
    ]);
    expect(problemsOf({ roots: [{ builtin: "refunds" }] })).toEqual([
      'roots[0] (built-in "refunds"): "fromSubcategories" must be an object.',
    ]);
    expect(
      problemsOf({
        roots: [
          {
            builtin: "refunds",
            fromSubcategories: { legacyRoot: " ", entries: ["refund 1"], root: "Kategoria B" },
          },
        ],
      }),
    ).toEqual([
      'roots[0] (built-in "refunds"): fromSubcategories has an unknown field "root".',
      'roots[0] (built-in "refunds"): fromSubcategories.legacyRoot must be a non-empty string.',
    ]);
  });

  it("rejects the same old subcategory twice, regardless of case and spacing", () => {
    const problems = problemsOf({
      roots: [
        builtin({
          fromSubcategories: {
            legacyRoot: "Kategoria B",
            entries: ["refund 1", { legacyName: " REFUND  1", label: "refund 2" }],
          },
        }),
      ],
    });
    expect(problems).toEqual([
      'roots[0] (built-in "refunds"): fromSubcategories.entries[1] " REFUND  1" repeats the old ' +
        "subcategory of entries[0].",
    ]);
  });

  it("rejects two labels with the same key in different spellings", () => {
    const problems = problemsOf({
      roots: [
        builtin({
          fromSubcategories: {
            legacyRoot: "Kategoria B",
            entries: [
              { legacyName: "tax refund 1", label: "Podatek" },
              { legacyName: "tax refund 2", label: "podatek" },
              { legacyName: "refund 1", label: " Podatek " },
            ],
          },
        }),
      ],
    });
    expect(problems).toEqual([
      'roots[0] (built-in "refunds"): fromSubcategories.entries[1] spells the label "podatek", ' +
        'but entries[0] spells it "Podatek"; give one label one spelling.',
    ]);
  });

  it("rejects another builtin role, malformed entries, a long label and a name of another root", () => {
    expect(problemsOf({ roots: [builtin({ builtin: "savings" })] })).toEqual([
      'roots[0]: "builtin" must be "refunds".',
    ]);
    expect(
      problemsOf({
        roots: [
          { name: "Kategoria A" },
          builtin({
            name: "kategoria  a",
            fromSubcategories: {
              legacyRoot: "Kategoria B",
              entries: [
                "",
                7,
                { legacyName: "refund 1" },
                { legacyName: "refund 2", label: "refund 2", note: "x" },
                { legacyName: "refund 3", label: "x".repeat(201) },
              ],
            },
          }),
        ],
      }),
    ).toEqual([
      'roots[1] (built-in "refunds"): fromSubcategories.entries[0] must be a non-empty string or an object.',
      'roots[1] (built-in "refunds"): fromSubcategories.entries[1] must be a non-empty string or an object.',
      'roots[1] (built-in "refunds"): fromSubcategories.entries[2].label must be a non-empty string.',
      'roots[1] (built-in "refunds"): fromSubcategories.entries[3] has an unknown field "note".',
      'roots[1] (built-in "refunds"): fromSubcategories.entries[4] gives a label longer than 200 characters.',
      'roots[1] "kategoria  a" repeats the name of roots[0].',
    ]);
  });
});

describe("parseCategoryLayout with planned refunds of the budgets", () => {
  const roots = [{ name: "Kategoria A", children: ["Podkategoria 1"] }];

  it("reads the old subcategories and gives each label a capital first letter", () => {
    const result = parseCategoryLayout(
      JSON.stringify({
        roots,
        budget: {
          plannedRefunds: [
            { legacyRoot: "Kategoria A", legacyName: "Podkategoria 1", label: "  subskrypcja 1 " },
            { legacyRoot: "Kategoria A", legacyName: "Podkategoria 2", label: "Subskrypcja 2" },
          ],
        },
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.layout.budget).toEqual({
        plannedRefunds: [
          { legacyRoot: "Kategoria A", legacyName: "Podkategoria 1", label: "Subskrypcja 1" },
          { legacyRoot: "Kategoria A", legacyName: "Podkategoria 2", label: "Subskrypcja 2" },
        ],
      });
    }
  });

  it("leaves the budget out when the file has none", () => {
    const result = parseCategoryLayout(JSON.stringify({ roots }));
    expect(result.ok && result.layout.budget).toBe(undefined);
  });

  it("rejects an empty label and missing names", () => {
    expect(
      problemsOf({
        roots,
        budget: {
          plannedRefunds: [
            { legacyRoot: "Kategoria A", legacyName: "Podkategoria 1", label: "   " },
            { legacyRoot: "", label: "Subskrypcja 1" },
          ],
        },
      }),
    ).toEqual([
      "budget.plannedRefunds[0].label must be a non-empty string.",
      "budget.plannedRefunds[1].legacyRoot must be a non-empty string.",
      "budget.plannedRefunds[1].legacyName must be a non-empty string.",
    ]);
  });

  it("rejects the same old subcategory twice, regardless of case and spacing", () => {
    expect(
      problemsOf({
        roots,
        budget: {
          plannedRefunds: [
            { legacyRoot: "Kategoria A", legacyName: "Podkategoria 1", label: "Subskrypcja 1" },
            { legacyRoot: " kategoria  a", legacyName: "PODKATEGORIA 1", label: "Subskrypcja 2" },
          ],
        },
      }),
    ).toEqual([
      'budget.plannedRefunds[1] " kategoria  a / PODKATEGORIA 1" repeats the old subcategory ' +
        "of budget.plannedRefunds[0].",
    ]);
  });

  it("rejects a malformed budget, unknown fields and a long label", () => {
    expect(problemsOf({ roots, budget: [] })).toEqual(['"budget" must be an object.']);
    expect(problemsOf({ roots, budget: { plannedRefunds: {} } })).toEqual([
      '"budget.plannedRefunds" must be an array.',
    ]);
    expect(
      problemsOf({
        roots,
        budget: {
          plannedRefunds: [
            "Podkategoria 1",
            {
              legacyRoot: "Kategoria A",
              legacyName: "Podkategoria 1",
              label: "x".repeat(201),
              note: "notatka",
            },
          ],
          items: [],
        },
      }),
    ).toEqual([
      '"budget" has an unknown field "items".',
      "budget.plannedRefunds[0] must be an object.",
      'budget.plannedRefunds[1] has an unknown field "note".',
      "budget.plannedRefunds[1] gives a label longer than 200 characters.",
    ]);
  });
});

describe("resolveLayoutPeople", () => {
  const STARTER = { id: "id-1", name: "Wspólne" };

  it("creates the people the database lacks and reuses those it has", () => {
    const result = resolveLayoutPeople({
      people: [" osoba A ", "wspólne", "osoba B", "osoba C"],
      accounts: [
        { account: "bank 1", person: "OSOBA A" },
        { account: "gotówka", person: "Wspólne" },
        { account: "bank 2", person: "osoba b" },
        { account: "bank 3", person: null },
      ],
      existing: [STARTER, { id: "id-2", name: "osoba D" }],
    });

    expect(result).toEqual({
      ok: true,
      create: ["osoba A", "osoba B", "osoba C"],
      people: [
        { create: "osoba A" },
        { existing: "id-1" },
        { create: "osoba B" },
        { existing: "id-1" },
      ],
      report: {
        created: ["osoba A", "osoba B", "osoba C"],
        reused: ["Wspólne"],
        assigned: [
          { account: "bank 1", person: "osoba A" },
          { account: "gotówka", person: "Wspólne" },
          { account: "bank 2", person: "osoba B" },
        ],
        defaulted: [{ account: "bank 3", person: "Wspólne" }],
        unused: ["osoba C"],
      },
    });
  });

  it("assigns a person the database has without listing it in people", () => {
    const result = resolveLayoutPeople({
      people: [],
      accounts: [{ account: "bank 1", person: "osoba D" }],
      existing: [STARTER, { id: "id-2", name: "osoba D" }],
    });
    expect(result).toMatchObject({ ok: true, create: [], people: [{ existing: "id-2" }] });
  });

  it("rejects an assignment to an unknown person", () => {
    expect(
      resolveLayoutPeople({
        people: ["osoba A"],
        accounts: [
          { account: "bank 1", person: "osoba A" },
          { account: "bank 2", person: "osoba X" },
        ],
        existing: [STARTER],
      }),
    ).toEqual({
      ok: false,
      problems: [
        'Layout account "bank 2" names the person "osoba X", who is neither in "people" nor in the database.',
      ],
    });
  });

  it("rejects an account without a person when the database has no person", () => {
    expect(
      resolveLayoutPeople({
        people: ["osoba A"],
        accounts: [
          { account: "bank 1", person: "osoba A" },
          { account: "bank 2", person: null },
        ],
        existing: [],
      }),
    ).toEqual({
      ok: false,
      problems: [
        'There is no person to assign account "bank 2" to: the layout file gives it none and the database has no person.',
      ],
    });
  });
});

describe("readCategoryLayoutFile", () => {
  it("reads a file and reports one that cannot be read", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kasa-nostra-category-layout-"));
    try {
      const path = join(dir, "layout.json");
      await writeFile(path, JSON.stringify({ roots: [{ name: "Kategoria A" }] }));
      expect((await readCategoryLayoutFile(path)).ok).toBe(true);

      expect(await readCategoryLayoutFile(join(dir, "missing.json"))).toEqual({
        ok: false,
        problems: ["Cannot read the category layout file (ENOENT)."],
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
