import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Tailwind palette classes and literal colours or sizes in a class string:
// views take colours, type, radius and spacing from the theme tokens in
// src/app/globals.css (bg-primary, text-muted-foreground, bg-state-approved...).
const LITERAL_STYLE =
  "/\\b(bg|text|border|ring|outline|from|via|to|fill|stroke|shadow|divide|decoration|placeholder|caret|accent)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black)\\b|-\\[(#|rgb|hsl|oklch|[0-9.]+(px|rem))/";
const LITERAL_STYLE_MESSAGE =
  "Use a theme token (see the UI section of AGENTS.md), not a palette class or a literal colour or size.";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // The views already built on the theme. Add a view here when its UI change
    // moves it onto the tokens; the shadcn components keep their own classes.
    files: [
      "src/app/(app)/layout.tsx",
      "src/app/(app)/error.tsx",
      "src/app/(app)/kitchen-sink/**/*.tsx",
      "src/app/(app)/transactions/page.tsx",
      "src/components/**/*.tsx",
    ],
    ignores: ["src/components/ui/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: `Literal[value=${LITERAL_STYLE}]`, message: LITERAL_STYLE_MESSAGE },
        { selector: `TemplateElement[value.raw=${LITERAL_STYLE}]`, message: LITERAL_STYLE_MESSAGE },
      ],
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
