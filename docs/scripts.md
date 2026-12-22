# Scripts

| Command                        | What it does                                                          |
| ------------------------------ | --------------------------------------------------------------------- |
| `npm run dev`                  | Start the development server                                          |
| `npm run build`                | Create a production build                                             |
| `npm run start`                | Serve the production build                                            |
| `npm run lint`                 | Check the code with ESLint                                            |
| `npm test`                     | Run the unit and database tests once                                  |
| `npm run test:watch`           | Rerun the unit and database tests on every change                     |
| `npm run test:e2e`             | Run the browser tests on the production build                         |
| `npm run verify`               | Run lint, build, unit, database and browser tests in order            |
| `npm run db:migrate`           | Apply pending migrations to `DATABASE_URL`                            |
| `npm run db:generate`          | Write a migration for changes in the schema                           |
| `npm run db:chat-role`         | Create or update the read-only role of the chat after `db:migrate`    |
| `npm run legacy:migrate`       | Move the data of the old version, budgets, fixed items and rules too  |
| `npm run report:months`        | Print the month totals of `DATABASE_URL` as CSV                       |
| `npm run catalog:unify-labels` | Give each label of a category one spelling, once after an update      |
| `npm run bank:scheduler`       | Download from the banks at 8:00, 15:30 and 23:00 until stopped        |
| `npm run e2e:manual`           | Start the made-up E2E data, fake bank and app for manual checks       |
| `npm run chat:check`           | Ask the model the control questions of the chat on made-up data       |
| `npm run auth:hash-password`   | Print the `ADMIN_PASSWORD_HASH` line                                  |

`npm run test:e2e` starts the production build on port 3100 (or the port in
`E2E_PORT`) with a test-only account and the `kasa_nostra_e2e` database filled
with made-up accounts, categories, transactions and a connection to a made-up
bank, so run `npm run build` first and keep PostgreSQL running. It also starts a
fake bank intermediary on 127.0.0.1, 100 ports above the app (or on
`FAKE_BANK_PORT`), and points the app at it with made-up `ENABLE_BANKING_*`
values and a made-up key written to `test-results/`. Outside CI a server
already listening on either port is reused, so when another app holds port
3100, set `E2E_PORT` to a free one. `npm run e2e:manual` (after
`npm run build`) starts the same database, fake bank and app for manual checks
and stops them on Ctrl+C.
The first run needs the browser: `npx playwright install chromium`.

`npm run report:months` prints CSV with one line per reporting view (all,
personal, business), month and currency that has transactions: income,
expense, business tax, savings and investment, expense without them, and net
in minor units, then the approved and total transaction counts, the
completeness in basis points, and the count and sum of the transactions not
approved yet. It counts with the one month totals query that the month overview
page uses as well, and writes nothing; the amounts go only to the terminal.
`npm run -s report:months` drops npm's header, so the output is the CSV alone.

`npm run catalog:unify-labels` runs once on a database with data, after the
update that gave every label of a category one spelling: a label is one
whatever its case, a new label gets a capital first letter, and a part takes
the spelling its category already uses. The command gives the labels written
before that one spelling each, with a capital first letter, the spelling of the
most parts winning and upper case going first on a tie; the parts, the old
classification results and the version of every changed transaction change in
one database transaction, with one entry in the history of decisions for each
category that changed. It prints how many categories, labels and parts
changed, never the labels, and a second run changes nothing.

`npm run bank:scheduler` is the process of the automatic downloads from
banks. Run it all the time next to the app, with `DATABASE_URL` and the
`ENABLE_BANKING_*` variables of the app (from the environment or
`.env.local`): it waits for the next of 8:00, 15:30 and 23:00 in Poland
(Europe/Warsaw, following the change of time), downloads every active
connection in turn, as "Pobierz teraz" does but without the headers that say
the user is present, then gives the transactions without a category their
suggestions from the rules and the approved history once, and waits again.
A failure of the suggestions leaves the downloads as they were; the next hour
tries again. When a bank refuses more downloads for
now (HTTP 429), that connection waits for the next hour and the others go on;
an hour the process missed is not made up for. Each download that changed the
data is one entry of the history of decisions with the source "Bank". A
missing or invalid variable stops it at once, before it connects to the
database, with a message that names the variable. On stdout it logs only
times, the number of connections, the numbers of each download, the numbers
of the suggestions (`suggestions: created=… replaced=… …`, or `failed` with a
code), the numbers of the model pass (below) and codes of errors, never descriptions, amounts, names of banks or IDs. `SIGTERM` or
Ctrl+C ends it after the current run and stops a model pass at once (a second one ends it at once).

With `MODEL_BASE_URL` and `MODEL_NAME` (see
[Model on a home computer](chat.md#model-on-a-home-computer)) in its environment,
the scheduler then asks the local model about the transactions that neither
a rule nor the history caught and that some category it may choose fits, the
newest first, at most 50 an hour, one
question at a time with a pause of 5 seconds between two, each under the lock
it shares with the chat (it waits at most 10 minutes for a question of the
chat). The model gets only the description with every run of 8 or more
digits and every IBAN masked, the name of the other party, the direction,
the currency and the categories it may choose; never an account number, an
amount, an ID or a comment. Its answer becomes a suggestion only when it
names a category of that list and is at least 70 % sure, and the model is
asked about a transaction once: an answer, with or without a suggestion, is
kept. It is asked again only when the categories it may choose for that
transaction change, for example after a category is added. When the model is off, cannot be reached or stays
busy, the pass ends without an error of the downloads and the transactions
wait for the next hour. The log line is `model: candidates=… asked=…
suggested=… no_suggestion=… invalid_answer=… skipped_changed=…`, with
`stopped code=…` when the pass ended early; `model: off` without the
setting, and `model: not configured variables=…` when it has a problem. The
rules page shows when the model last answered and how many transactions wait
for it.
`npm run bank:scheduler -- --once` downloads once at once and ends, with a
non-zero exit code when a download ended in an error of the app or the
database (a failure of the suggestions does not change it).
