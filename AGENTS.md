# Repository Guidelines

FBO is a self-hosted household finance web app. Stack: Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, npm. The repository holds the application scaffold, sign-in for the single administrator (`src/lib/auth/`, `src/proxy.ts`, `src/app/login/`), the first domain rules (split totals and the exact amount formatter in `src/lib/money/`, the display date formatter in `src/lib/dates/`), the data layer (PostgreSQL 18 through Drizzle ORM and `pg`: schema and helpers in `src/lib/db/`, generated migrations in `drizzle/`), the transaction model with its classification-state rule, the list and detail queries and the manual approval of a classification and the withdrawal of an approval, which keeps the parts and sends the transaction back to review (approval rules, the writes and their Server Actions, in `src/lib/transactions/`), the history of decisions (the append-only table's write contract, kind rule and query in `src/lib/history/`, the `/history` page in `src/app/(app)/history/` with its components in `src/components/history/`), the one-time migration from the old version (`src/lib/legacy/`), the month rules and month totals (`src/lib/reporting/`), the UI theme and shared components (`src/app/globals.css`, `src/components/`), the app shell of the signed-in pages (`src/app/(app)/layout.tsx`, `src/components/app-shell/`), the month overview on the home page (`src/app/(app)/page.tsx`, `src/app/(app)/month-overview.tsx`), the accounts, categories and transactions pages (`src/app/(app)/accounts/`, `src/app/(app)/categories/`, `src/app/(app)/transactions/`, catalog queries in `src/lib/catalog/`, Polish names in `src/i18n/pl.ts`), their tests, and the CI gate.

## Hard Rules

- Everything ignored in `@.gitignore` stays out of history: never use `git add -f`, and never copy the contents of ignored files into tracked ones.
- The repository is public. Keep personal data out of code, fixtures, docs, and commit messages: no real names, account numbers, bank or merchant names, real amounts, host paths, or usernames. Use placeholders such as "person A" and "bank 1".
- Write code, comments, identifiers, and commit messages in English.
- Keep `eslint` on 9 and `typescript` on 5.9 until the lint plugins behind `eslint-config-next` declare support for newer majors. Do not install with `--force` or `--legacy-peer-deps`.
- Do not hand-edit the Next.js section below or its marker comments; `next dev` rewrites it.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Project Structure

- Import from `src/` through the `@/*` alias defined in `@tsconfig.json`.
- `@next.config.ts` enables Cache Components and the Tailwind loader for Turbopack.

## Commands

- `docker compose up -d` starts the local PostgreSQL 18 from `@compose.yaml` on `127.0.0.1:5433`; database tests and `verify` need it running.
- `npm run dev` starts the development server on port 3000.
- `npm run lint` runs ESLint with the presets in `@eslint.config.mjs`.
- `npm run build` creates the production build and runs the type check.
- `npm test` runs the Vitest suite once; `npm run test:watch` reruns it on change.
- `npm run test:e2e` runs the Playwright suite against the production build; run `npm run build` first.
- `npm run db:generate` writes a new SQL migration to `drizzle/` from changes in `src/lib/db/schema.ts`; commit it together with the schema and never edit an applied migration. What Drizzle cannot express (such as an expression index with `NULLS NOT DISTINCT`) goes into a custom migration from `npx drizzle-kit generate --custom --name <name>`.
- `npm run db:migrate` applies the pending migrations to `DATABASE_URL` (from the environment or `.env.local`); running it again changes nothing.
- `npm run legacy:migrate` moves the accounts, categories and transactions of the old version from `LEGACY_DATABASE_URL` into the empty tables of `DATABASE_URL`, once and in one transaction, with the category order, root category renames, and account renames and merges from the file in `LEGACY_CATEGORY_LAYOUT_FILE` (format in `@README.md`). Transactions keep their parts (labels only in `labeled` categories, others dropped), source trace and old classification results, and are inserted in source order; any rule broken by the old data (rules in `@README.md`) stops the run before it writes, and a second run refuses. Its last write, in the same transaction, appends one history entry (`legacy_data_migrated`) with the numbers of moved accounts, categories (roots and subcategories) and transactions. The summary names the renamed and merged accounts, the renamed, merged, labeled and appended categories and any layout file warnings, and reports the transactions as counts only, with no descriptions or amounts. The translation rules live in `src/lib/legacy/`; its tests use a made-up old database and made-up counts, never real data or numbers from a dump.
- `npm run report:months` prints the month totals and classification completeness of `DATABASE_URL` as CSV on stdout, one line per reporting view, month and currency, counted by the one month totals query in `src/lib/reporting/`, which the month overview page uses as well; it writes nothing, problems go to stderr with a non-zero exit, and `npm run -s` drops npm's header. It prints real amounts, so keep its output out of the repository; tests of the format use made-up rows only.
- `npm run auth:hash-password` reads a password (twice on a terminal, one line from a pipe) and prints the `ADMIN_PASSWORD_HASH=` line.
- `npm run verify` runs lint, then build, then unit and database tests, then E2E tests, and stops at the first failure.

Run `npm run verify` before every commit; it must exit 0. GitHub Actions runs the same command on every push and pull request.

## Coding Style

- TypeScript runs in `strict` mode; do not relax compiler options in `@tsconfig.json` to make a build pass.
- Use npm only; `package-lock.json` is the single lockfile.
- Keep `next` and `eslint-config-next` on the same exact version, and `react` and `react-dom` likewise, as pinned in `@package.json`.
- Pin new and updated dependencies and GitHub actions to an exact version: the highest semver in the chosen major line published at least 14×24 h earlier. Pin actions to the full commit SHA with the version in a trailing comment.
- The Node.js version in `@.nvmrc` is the exception: it is pinned to the major only.
- Pin container images by tag and digest (`name:tag@sha256:…`) under the same 14-day rule, and keep `@compose.yaml` and `@.github/workflows/ci.yml` on the same image.
- The schema and every module that a plain `node` script or a test setup loads import only packages and relative paths with the `.ts` extension, never `@/` or `server-only`, and use erasable TypeScript syntax only.
- Enum values in the code and the database are English identifiers; names shown to the user live only in the translation file, `src/i18n/pl.ts`.
- Pages get the database from `getDb()` in `src/lib/db/client.ts` only after `verifySession()`, inside `<Suspense>`, so `next build` never connects; queries take the handle as a parameter.
- Every Server Action that reads or writes data starts with `verifySession()`, parses its `FormData` and bound arguments with Zod, and writes through a function that takes the database handle (as `src/lib/transactions/actions.ts` over `classification-write.ts`), so the write is tested in a `*.db.test.ts` without a request. Proxy lets every POST with a `Next-Action` header through without a session, whatever its path, so that an action can send the browser to `/login` itself; a Route Handler (`route.ts`) that reads or writes data therefore starts with `verifySession()` too.
- Every write of a decision about data, whether by the user, an automaton, the chat or a migration, appends an entry to `history_entries` through `appendHistoryEntry(tx, entry)` (`src/lib/history/write.ts`) in the same database transaction; it takes only a transaction handle, so a call with `db` outside a transaction does not compile. Entries are immutable: the `history_entries_append_only` trigger refuses `UPDATE` and `DELETE`, and another append-only table gets its own `<table>_append_only` trigger on `refuse_append_only_change()`. A new kind of entry is a value of `historyEntryKind` in the schema (no migration of the same release may use the new value in SQL), a strict details schema (`z.strictObject`) in `historyDetailsSchemas` (`src/lib/history/entries.ts`), its name in `historyEntryKindNames` in `src/i18n/pl.ts`, its renderer in the `entryChangeRenderers` map of `EntryChange` (`src/components/history/entry-change.tsx`) and a test; a kind missing from any of these maps is a type error. Old entries never change, so an existing kind may only gain an optional field, and a field removed or with a new meaning needs a new kind. A write that changes nothing leaves no entry and does not move the version (`classificationEntryKind` in `src/lib/history/classification-change.ts` returns `null` for a classification that stays the same). Details hold IDs and values, never transaction descriptions or comments.
- New IDs are UUIDv7 given by the database (`uuidv7()` as the column default); do not generate IDs in the application.
- Validate every external input (environment variables, files, rows from another system's database, request and form data, API responses) with a Zod schema where it enters, and work with the parsed type inside; name the failing variable or field in problems, never the value of a secret.
- Model identifiers as branded types from `src/lib/ids.ts`, one brand per entity and separate brands for legacy IDs, so they cannot be mixed up. An ID gets its brand where it enters: from the schema that parses it, or from `$type<…>()` on its column in `src/lib/db/schema.ts` when the database returns it.
- Represent money as `bigint` in the smallest currency unit, never as `number`; this is why `target` in `@tsconfig.json` is ES2020.

## UI

- The theme is "08 Steel Index", dark only. `src/app/globals.css` holds its tokens: the `.dark` values are used because the root layout sets `class="dark"`, and the light values in `:root` are kept but not used. `@theme inline` publishes the tokens as Tailwind colours. Views use these roles only (the full list is the `@theme inline` block), for example `bg-background`, `bg-card`, `text-foreground`, `text-muted-foreground`, `bg-muted`, `bg-primary`/`text-primary`, `border-border`, `text-income`/`text-expense`, `bg-state-*`, `bg-warning`, and in the shell `bg-sidebar` with the other `sidebar-*` roles. The destructive colour is a fill (`bg-destructive text-destructive-foreground`) and is never used as text on a card.
- Views contain no palette classes (`bg-zinc-50`), literal colours or arbitrary sizes. A missing value becomes a token in `globals.css` first. ESLint enforces this in the files listed in `@eslint.config.mjs` (a palette colour after any utility, any arbitrary value or property except a grid template such as `grid-cols-[auto_1fr]`, a `style` attribute, a literal `fill`, `stroke` or `color`); add every new view there.
- Fonts: Inter (`font-sans`) for text and numbers, Roboto Slab (`font-heading`) for headings only. Amounts go through `<Amount>`. Dates shown to the user go through `<DateText>`, which displays `DD.MM.YYYY` (`formatDate` in `src/lib/dates/format.ts`) and keeps the ISO value in `datetime`. Dates stay ISO `YYYY-MM-DD` wherever they are values: URLs, query parameters, form values and CSV.
- Components: shadcn/ui lives in `src/components/ui/` (configured in `@components.json`) and is fitted to the theme (badge variants for the classification states, warnings and the reporting scope of an account; the button sizes `default` and `icon` are the 44 px touch target on a phone and 40 px from `md`, `lg` is 44 px everywhere, and the smaller sizes `xs`, `sm`, `icon-xs`, `icon-sm` and `icon-lg` are not for touch). Before creating a component, check `src/components/ui/`, `src/components/`, `src/components/app-shell/`, `src/components/transactions/`, `src/components/categories/` and `src/components/history/`. Add a missing shadcn component with `npx shadcn add <name>`, which runs the CLI pinned in `@package.json`, then fit it to the theme. Every choice of a category, in a filter or a form, uses `CategoryCombobox` (`src/components/transactions/category-combobox.tsx`), never a native select. Take `cn` from `@/lib/utils`, which knows the theme's own utilities: the CLI writes `import { cn } from "cn"`, which ESLint rejects, so change that import. Icons come from `lucide-react`; put `aria-hidden` on an icon next to text.
- Signed-in pages live in `src/app/(app)/` under the app shell. Each starts with `<PageHeader>` and shows a skeleton as its `<Suspense>` fallback. An error at request time (a failing query) ends in `src/app/(app)/error.tsx`, which keeps the shell and shows `<PageError>` with a retry. Each view also has a real empty state and shows a missing `DATABASE_URL` with `<DatabaseNotConfigured>`.
- Only the sign-in page (`src/app/login/`) and the fallback `src/app/not-found.tsx` render outside the shell. A 404 is always seen signed in (Proxy sends every page request without a session to `/login`), so it keeps the shell. `notFound()` from a page ends in the nearest `not-found.tsx`: a page that looks up one record has its own in its segment, which names what is missing and leads back to its list (`src/app/(app)/transactions/[id]/not-found.tsx`); every other page ends in `src/app/(app)/not-found.tsx`, and any unknown address in the catch-all `src/app/(app)/[...missing]/page.tsx`, which renders the same content itself, so the server sends it as HTML. All of them render `<NotFoundContent>` (`src/components/not-found-content.tsx`): without props it is the general 404 leading to the home page, and a record's `not-found.tsx` passes its own title, description and way back. Form fields use `Input` and `Label` from `src/components/ui/`; the input height follows the button sizes (44 px on a phone, 40 px from `md`). A failed sign-in marks no field invalid, so it never hints which field was wrong.
- Each view shows its states on `/kitchen-sink` (`src/app/(app)/kitchen-sink/page.tsx`, made-up data) and in the screenshot gate `e2e/visual.spec.ts`, at desktop width and at 390 px. Update a baseline (`npx playwright test e2e/visual.spec.ts --update-snapshots`, after `npm run build`) only for an intended visual change, and say what changed in the commit.

## Testing

- Vitest runs in a Node environment, configured in `@vitest.config.mts`.
- Tests live next to the code as `src/**/*.test.ts`; files elsewhere or with other names are not collected. Vitest has two projects: `unit` takes every such file except `*.db.test.ts`, and `db` takes `src/**/*.db.test.ts`.
- Database tests (`*.db.test.ts`) need the local database, so `npm test` and `npm run verify` fail without it. The `db` global setup creates `fbo_test` and `fbo_test_legacy` when missing (override with `TEST_DATABASE_URL` and `TEST_LEGACY_DATABASE_URL`), drops and recreates their schema, and applies the migrations to `fbo_test`. The helper in `src/lib/db/test-database.ts` refuses any database whose name does not end in `_test`, `_test_legacy` or `_e2e`. Database test files run one at a time; empty the tables with `truncateTables()` before each test.
- Import code under test through the `@/` alias.
- Component tests need jsdom and Testing Library; add them in the change that first needs them.
- E2E tests live in `e2e/*.spec.ts` and run in Playwright with Chromium only, configured in `@playwright.config.ts`. They start `next start` on port 3100, so they need a prior `npm run build`, and pass the server a test-only account, a random session secret and a `DATABASE_URL` for the `fbo_e2e` database (override with `E2E_DATABASE_URL`). These five variables take precedence over a local `.env.local`, but any other variable set there still reaches the server, and outside CI a server already listening on port 3100 is reused. The global setup in `e2e/global-setup.ts` recreates `fbo_e2e` with the same name guard, applies the migrations and writes the made-up data from `e2e/fixtures/catalog.ts`, `e2e/fixtures/transactions.ts` and `e2e/fixtures/history.ts`, so E2E tests need the local database running.
- `e2e/fixtures/` holds only test data; never put a real account or secret there.
- `e2e/visual.spec.ts` compares screenshots with the baselines in `e2e/visual.spec.ts-snapshots/`. They were made with Playwright's Chromium on Linux, the same as CI. When a CI run fails, the workflow uploads the HTML report and `test-results/` (with the expected, actual and diff images) as the `playwright-report` artifact.
- Report only tests that actually ran.

## Commits

- Use Conventional Commits subjects (`feat:`, `chore:`), as in `git log`.
- Explain what changed and why in prose. Never list the changed files.
- End every message with the line `Developed with <model> (effort: <level>).`, a blank line, then the `Co-Authored-By:` trailer for that model.
