// The write modules against the declaration in coverage.ts: every function
// they export says what history entries it appends, and every kind of entry
// has a function that appends it. The modules are found on disk, so a new
// `src/lib/<area>/*-write.ts` is checked without being added here.

import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { historyEntryKind } from "@/lib/db/schema";
import { historyCoverage, historyExempt } from "@/lib/history/coverage";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** The write modules, by their path from the root of the repository. */
const WRITE_MODULES = globSync(["src/lib/**/*-write.ts", "src/lib/legacy/write.ts"], {
  cwd: ROOT,
  exclude: ["**/*.test.ts"],
}).sort();

/** The functions each write module exports; an exported error class is no write. */
async function exportedFunctions(): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  for (const path of WRITE_MODULES) {
    const exports: Record<string, unknown> = await import(/* @vite-ignore */ `${ROOT}${path}`);
    result.set(
      path,
      Object.entries(exports)
        .filter(([, value]) => typeof value === "function" && !(value.prototype instanceof Error))
        .map(([name]) => name)
        .sort(),
    );
  }
  return result;
}

const listed = [...historyCoverage, ...historyExempt];

describe("the coverage of the history", () => {
  it("finds the write modules", () => {
    expect(WRITE_MODULES).toContain("src/lib/transactions/classification-write.ts");
    expect(WRITE_MODULES).toContain("src/lib/legacy/write.ts");
    expect(WRITE_MODULES).not.toContain("src/lib/history/write.ts");
  });

  it("declares every exported function of a write module, or exempts it", async () => {
    for (const [path, functions] of await exportedFunctions()) {
      for (const fn of functions) {
        expect(
          listed.filter((item) => item.module === path && item.fn === fn),
          `${path}: ${fn} is declared in historyCoverage or historyExempt, once`,
        ).toHaveLength(1);
      }
    }
  });

  it("lists only exported functions of write modules", async () => {
    const functions = await exportedFunctions();
    for (const item of listed) {
      expect(WRITE_MODULES, `${item.module} is a write module`).toContain(item.module);
      expect(functions.get(item.module), `${item.module} exports ${item.fn}`).toContain(item.fn);
    }
  });

  it("gives each declared function its kinds and each exemption its reason", () => {
    for (const item of historyCoverage) {
      expect(item.kinds.length, `${item.module}: ${item.fn}`).toBeGreaterThan(0);
      expect(new Set(item.kinds).size, `${item.module}: ${item.fn}`).toBe(item.kinds.length);
    }
    for (const item of historyExempt) {
      expect(item.reason.trim(), `${item.module}: ${item.fn}`).not.toBe("");
    }
  });

  it("has a write function for every kind of entry", () => {
    const declared = new Set(historyCoverage.flatMap((item) => item.kinds));
    for (const kind of historyEntryKind.enumValues) {
      expect(declared.has(kind), `a function in historyCoverage writes ${kind}`).toBe(true);
    }
  });
});

/** The files of src/ but the tests that import the module named `module`. */
function importersOutsideTests(module: string): string[] {
  const sources = globSync("src/**/*.{ts,tsx,mts}", { cwd: ROOT, exclude: ["**/*.test.ts"] });
  const pattern = new RegExp(`(from|import)\\s*\\(?\\s*["'][^"']*\\/${module}(\\.ts)?["']`);
  return sources.filter((source) => pattern.test(readFileSync(`${ROOT}${source}`, "utf8")));
}

describe("insertFixtureHistoryEntry", () => {
  it("is imported only by tests", () => {
    expect(importersOutsideTests("fixture-insert")).toEqual([]);
  });
});

describe("the rows the tests insert", () => {
  // They write without a history entry, which only tests and fixtures may do.
  it("are imported only by tests", () => {
    expect(importersOutsideTests("test-rows")).toEqual([]);
  });
});
