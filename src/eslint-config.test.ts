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
