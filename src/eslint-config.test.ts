// The rule against literal styles in eslint.config.mjs, run by ESLint itself
// on made-up view code.

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const MESSAGE = "Use a theme token (see the UI section of AGENTS.md), not a palette class or a literal colour or size.";

// A path inside the files the rule covers; the file does not need to exist.
const VIEW_PATH = "src/components/example-view.tsx";

const eslint = new ESLint();

/** The literal-style problems ESLint reports for one class string in a view. */
async function literalStyleProblems(className: string): Promise<number> {
  const code = `export function Example() {\n  return <div className=${JSON.stringify(className)} />;\n}\n`;
  const [result] = await eslint.lintText(code, { filePath: VIEW_PATH });
  return (result?.messages ?? []).filter((message) => message.message === MESSAGE).length;
}

describe("the rule against literal styles", { timeout: 60_000 }, () => {
  it.each([
    "bg-zinc-50",
    "p-[13px]",
    "bg-[var(--x)]",
    "bg-black/[.08]",
    "px-(--card-spacing)",
    "w-(--sidebar-width)",
    "bg-(color:--x)",
    "bg-primary/(--alpha)",
    "md:px-(--card-spacing)",
  ])("reports %s", async (className) => {
    expect(await literalStyleProblems(className)).toBe(1);
  });

  it.each([
    "px-5",
    "bg-primary/50",
    "text-amount-lead",
    "grid-cols-[auto_1fr]",
    "grid-cols-[repeat(auto-fit,minmax(16rem,1fr))]",
    "data-[state=open]:bg-muted",
    "has-[>svg]:px-3",
    "[&_svg]:size-4",
  ])("allows %s", async (className) => {
    expect(await literalStyleProblems(className)).toBe(0);
  });
});

// The rule against data writes outside the write functions, on made-up code.

/** The data-write problems ESLint reports for `code` at `filePath`; the file does not need to exist. */
async function dataWriteProblems(code: string, filePath: string): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).filter(
    (message) => message.ruleId === "no-restricted-properties" && message.message.includes("AGENTS.md"),
  ).length;
}

const TX_INSERT = "export async function example(tx: any) {\n  await tx.insert({}).values({});\n}\n";

describe("the rule against data writes outside the write functions", { timeout: 60_000 }, () => {
  it.each([
    ["tx.insert in a query module", TX_INSERT, "src/lib/example/queries.ts"],
    ["tx.insert in a write file outside src/lib", TX_INSERT, "src/app/example-write.ts"],
    [
      "db.update in a page",
      "export async function example(db: any) {\n  await db.update({}).set({});\n}\n",
      "src/app/example/page.tsx",
    ],
    ["db.delete in an action", "export async function example(db: any) {\n  await db.delete({});\n}\n", "src/lib/example/actions.ts"],
    ["tx.execute in a query module", "export async function example(tx: any) {\n  await tx.execute('');\n}\n", "src/lib/example/queries.ts"],
  ])("reports %s", async (_name, code, filePath) => {
    expect(await dataWriteProblems(code, filePath)).toBe(1);
  });

  it.each([
    ["tx.insert in a write file", TX_INSERT, "src/lib/example/example-write.ts"],
    ["tx.insert in a test", TX_INSERT, "src/lib/example/example.db.test.ts"],
    ["db.insert in the rows the tests insert", TX_INSERT.replaceAll("tx", "db"), "src/lib/db/test-rows.ts"],
    [
      "cookieStore.delete",
      "export function example(cookieStore: any) {\n  cookieStore.delete('session');\n}\n",
      "src/lib/example/actions.ts",
    ],
    [
      "createHash().update",
      "import { createHash } from 'node:crypto';\nexport function example(text: string) {\n  return createHash('sha256').update(text).digest();\n}\n",
      "src/lib/example/queries.ts",
    ],
  ])("allows %s", async (_name, code, filePath) => {
    expect(await dataWriteProblems(code, filePath)).toBe(0);
  });
});
