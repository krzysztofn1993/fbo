import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Tailwind palette classes and literal values in a class string: views take
// colours, type, radius and spacing from the theme tokens in
// src/app/globals.css (bg-primary, text-muted-foreground, bg-state-approved...).
// The pattern catches, in any string of a view:
// - a palette colour after any utility (bg-zinc-50, border-t-zinc-500,
//   ring-offset-white);
// - an arbitrary value (w-[248px], w-[60%], text-[color:#fff],
//   shadow-[0_0_0_1px_red], bg-[var(--x)], bg-black/[.08]), also in the
//   Tailwind 4 short form for a CSS variable (px-(--card-spacing),
//   bg-(color:--x), bg-primary/(--alpha)), except a grid template
//   (grid-cols-[auto_1fr]), which is layout, not a size;
// - an arbitrary property ([color:red]).
// Arbitrary variants (data-[state=open]:, has-[>svg]/alert:, [&_svg]:) are
// selectors and stay allowed. esquery ends a regex at the first slash, hence
// \x2f. A style attribute, and a literal fill, stroke or color other than
// currentColor or none, are not allowed either.
const PALETTE =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black";
const LITERAL_STYLE = `/${[
  `[a-z]-(${PALETTE})(?![a-z])`,
  "(?<!grid-(cols|rows))(-|\\x2f)(\\[[^\\]]*\\]|\\(([a-z-]+:)?--[^)]*\\))(?!:|\\x2f[a-z-]+:)",
  "(^|[\\s:!])\\[[a-z-]+:[^\\]]*\\](?!:|\\x2f[a-z-]+:)",
].join("|")}/i`;
const LITERAL_STYLE_MESSAGE =
  "Use a theme token (see the UI section of AGENTS.md), not a palette class or a literal colour or size.";
const STYLE_ATTRIBUTE_MESSAGE =
  "Style a view with classes on the theme tokens, not with a style attribute or a literal colour.";

// Writes through the database handle, which is always named `db` or `tx`:
// only a write function in src/lib/<area>/*-write.ts, which the test in
// src/lib/history/coverage.test.ts holds to the kinds of history entries it
// declares, may insert, update or delete. `execute` runs raw SQL, which can
// change data as well; a raw-SQL read gets its file added to the ignores below
// with the reason. The rule looks at names only, so `getDb().insert(...)` or a
// handle with another name slips through; the database test of each write
// function is the last guard.
const DATA_WRITE_MESSAGE =
  "Write data only in a write function in src/lib/<area>/*-write.ts, which appends its history entry (see the history rule under Coding Style in AGENTS.md).";
const DATA_WRITE_RESTRICTIONS = ["db", "tx"].flatMap((object) =>
  ["insert", "update", "delete", "execute"].map((property) => ({
    object,
    property,
    message: DATA_WRITE_MESSAGE,
  })),
);

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // The views, all built on the theme. Add every new view here; the shadcn
    // components keep their own classes.
    files: [
      "src/app/(app)/layout.tsx",
      "src/app/(app)/categories/**/*.{ts,tsx}",
      "src/app/(app)/error.tsx",
      "src/app/(app)/page.tsx",
      "src/app/(app)/month-overview.tsx",
      "src/app/(app)/annual-report/**/*.{ts,tsx}",
      "src/app/(app)/budget/**/*.{ts,tsx}",
      "src/app/(app)/fixed-items/**/*.{ts,tsx}",
      "src/app/(app)/kitchen-sink/**/*.{ts,tsx}",
      "src/app/(app)/accounts/**/*.{ts,tsx}",
      "src/app/(app)/bank-connections/**/*.{ts,tsx}",
      "src/app/(app)/people/**/*.{ts,tsx}",
      "src/app/(app)/tags/**/*.{ts,tsx}",
      "src/app/(app)/transactions/page.tsx",
      "src/app/(app)/transactions/move/**/*.{ts,tsx}",
      "src/app/(app)/transactions/suggestions/**/*.{ts,tsx}",
      "src/app/(app)/transactions/tags/**/*.{ts,tsx}",
      "src/app/(app)/transactions/new/**/*.{ts,tsx}",
      "src/app/(app)/history/**/*.{ts,tsx}",
      "src/app/(app)/chat/**/*.{ts,tsx}",
      "src/app/(app)/proposals/**/*.{ts,tsx}",
      "src/app/(app)/rules/**/*.{ts,tsx}",
      "src/app/(app)/not-found.tsx",
      "src/app/(app)/\\[...missing\\]/page.tsx",
      "src/app/login/**/*.{ts,tsx}",
      "src/app/not-found.tsx",
      "src/app/(app)/transactions/[[]id]/**/*.{ts,tsx}",
      "src/components/**/*.{ts,tsx}",
    ],
    ignores: ["src/components/ui/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        // Not in a type: a typed route such as PageProps<"/transactions/[id]"> is no class string.
        {
          selector: `Literal[value=${LITERAL_STYLE}]:not(TSLiteralType > Literal)`,
          message: LITERAL_STYLE_MESSAGE,
        },
        { selector: `TemplateElement[value.raw=${LITERAL_STYLE}]`, message: LITERAL_STYLE_MESSAGE },
        { selector: "JSXAttribute[name.name='style']", message: STYLE_ATTRIBUTE_MESSAGE },
        {
          selector:
            "JSXAttribute[name.name=/^(fill|stroke|color)$/][value.type='Literal'][value.value!=/^(currentColor|none)$/]",
          message: STYLE_ATTRIBUTE_MESSAGE,
        },
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      // The same pattern the coverage test collects.
      "src/lib/**/*-write.ts",
      // The migration from the old version, also collected by the coverage test.
      "src/lib/legacy/write.ts",
      // The history itself: the helper every write calls, and the insert for tests and fixtures.
      "src/lib/history/write.ts",
      "src/lib/history/fixture-insert.ts",
      // Tests, the database setup of the tests and the rows they insert.
      "src/**/*.test.ts",
      "src/lib/db/test-database.ts",
      "src/lib/db/db-global-setup.ts",
      "src/lib/db/test-rows.ts",
    ],
    rules: {
      "no-restricted-properties": ["error", ...DATA_WRITE_RESTRICTIONS],
    },
  },
  {
    // `cn` comes from src/lib/utils.ts, which configures it for the theme's own
    // utilities. `npx shadcn add` writes `import { cn } from "cn"`; change such
    // an import to "@/lib/utils".
    files: ["**/*.{ts,tsx,mts,mjs}"],
    ignores: ["src/lib/utils.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["cn", "cn/*"],
              message: 'Import cn from "@/lib/utils", which knows the theme\'s utilities.',
            },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Local-only planning notes and reference material, not part of the app:
    "context/**",
    "reference/**",
  ]),
]);

export default eslintConfig;
