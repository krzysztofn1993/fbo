# Kasa Nostra

Kasa Nostra is a self-hosted household finance app. It runs as a single
instance on your own machine.

The project is at an early stage: this repository holds the application
scaffold, sign-in for the single administrator, a first domain rule, the
database schema for accounts, categories and transactions, a one-time command
that moves them from the old version, a page where the people the accounts
belong to are added, renamed and deleted, pages that list the accounts, the
category tree and the transactions with their details, their tests, and a CI
check.

## Requirements

- Node.js 26 (the version is pinned in `.nvmrc`)
- npm
- Docker with Compose, for the local PostgreSQL (see [Database](#database))

## Getting started

```bash
npm install
docker compose up -d
npm run db:migrate
npm run dev
```

The development server listens on http://localhost:3000. Every page except
the sign-in screen requires the configuration described below.

## Configuration

The instance has one administrator account. Its credentials and the session
secret come from environment variables, as does everything else the app and
its commands need; variables marked "migration" are read only by
`npm run legacy:migrate`, those marked "bank" only by the connection to
banks (see [Connection to banks](#connection-to-banks) below), and those marked
"chat" only by the chat (see [Chat](#chat)):

| Variable                      | Required  | Meaning                                                                                |
| ----------------------------- | --------- | -------------------------------------------------------------------------------------- |
| `ADMIN_USERNAME`              | yes       | Username of the administrator                                                          |
| `ADMIN_PASSWORD_HASH`         | yes       | Hash of the administrator password, printed by `npm run auth:hash-password`            |
| `SESSION_SECRET`              | yes       | Key that encrypts the session cookie, at least 32 characters                           |
| `SESSION_COOKIE_SECURE`       | no        | `true` (default) or `false`; see [HTTPS](#https) below                                 |
| `DATABASE_URL`                | yes       | PostgreSQL connection URL; see [Database](#database) below                             |
| `LEGACY_DATABASE_URL`         | migration | URL of the restored old database; see [Moving data](#moving-data-from-the-old-version) |
| `LEGACY_CATEGORY_LAYOUT_FILE` | migration | Path to the layout file (categories and accounts), kept outside the repository         |
| `ENABLE_BANKING_APP_ID`       | bank      | ID of the application registered at Enable Banking (a UUID)                            |
| `ENABLE_BANKING_KEY_FILE`     | bank      | Path to the private key of that application in PEM format, kept outside the repository |
| `ENABLE_BANKING_REDIRECT_URL` | bank      | Address the bank returns to: `https://<host>/bank-connections/callback`                |
| `ENABLE_BANKING_BASE_URL`     | no        | Address of the Enable Banking API; `https://api.enablebanking.com` by default          |
| `CHAT_DATABASE_URL`           | chat      | URL of the read-only role of the chat, on the database of `DATABASE_URL`               |
| `MODEL_BASE_URL`              | chat      | Address of the model server, such as `http://<gpu-host-private-ip>:11434`              |
| `MODEL_NAME`                  | chat      | Name of the model on that server, such as `qwen3.8:27b`                                |
| `MODEL_API_KEY`               | no        | Key of the model server; a local Ollama needs none                                     |
| `MODEL_TIMEOUT_MS`            | no        | Time limit of one model turn in milliseconds, 1000 to 600000; 120000 by default        |
| `MODEL_TEMPERATURE`           | no        | Temperature of every model request, a number from 0 to 2 with a dot; 0.2 by default    |

Generate the password hash and the secret:

```bash
npm run -s auth:hash-password   # asks for the password twice, 15 to 256 characters
openssl rand -base64 32         # prints a value for SESSION_SECRET
```

The hash command prints a ready `ADMIN_PASSWORD_HASH=...` line. Keep the `-s`
flag when you redirect it into a file: without it npm adds its own lines to
the output. Put the values
in `.env.local` in the project root, which Git ignores, or pass them to the
process in your deployment. Without a complete and valid configuration every
page except the sign-in screen redirects to it, the form reports that sign-in
is unavailable, and the server log names the variables at fault (never their
values).

A session ends after one hour without activity or twelve hours after sign-in.
Changing the password, the username or `SESSION_SECRET` signs the
administrator out everywhere. Signing out ends the session only in that
browser: a copy of its cookie stays valid until one of those limits is
reached. After three failed sign-ins in a row each further
attempt has to wait, starting at one second and doubling up to a minute; a
successful sign-in or a server restart resets the wait. The wait is shared by
everyone who reaches the sign-in page, so anyone who can open it can keep the
administrator waiting by sending a wrong password about once a minute. Put the
instance behind an access gateway that admits only people you know (for
example an identity-aware proxy or a VPN), and make sure the app cannot be
reached around it.

### Connection to banks

The app downloads transactions from banks through Enable Banking, with
read-only access to the user's own accounts. It never sees a password of a
bank: the user signs in at the bank, which returns to
`ENABLE_BANKING_REDIRECT_URL`. Register an application at Enable Banking with
that return address, keep its private key outside the repository and set the
variables, for example (placeholders):

```bash
ENABLE_BANKING_APP_ID=00000000-0000-0000-0000-000000000000
ENABLE_BANKING_KEY_FILE=/path/to/enable-banking-app.pem
ENABLE_BANKING_REDIRECT_URL=https://kasa-nostra.example.com/bank-connections/callback
```

The return address must use HTTPS, except `http://localhost` for
development, and end in `/bank-connections/callback`. Without these variables
the rest of the app works as before. A key file that cannot be read is
reported by the name of its variable, never by its path or content.

The automatic downloads run in a process of their own, next to the app:
`npm run bank:scheduler` (see [Scripts](#scripts)). It needs `DATABASE_URL`
and the same `ENABLE_BANKING_*` variables, with the key file outside the
repository, and keeps running until it is stopped.

### HTTPS

By default the session cookie is `Secure` and named `__Host-kn_session`, so
browsers send it only over HTTPS; most also accept it on `http://localhost`
for development. To use the app over plain HTTP, for example from another
device on a home network, set `SESSION_COOKIE_SECURE=false`: the cookie loses
the `Secure` flag and the `__Host-` prefix, and the server logs a warning. Do
not do this on an instance reachable from the internet.

### Reverse proxy

Behind a reverse proxy, forward the original `Host` header or set
`X-Forwarded-Host`. Server Actions, including sign-in and sign-out, compare the
`Origin` of each request with that host and reject requests that do not match.

Do not let the reverse proxy or a CDN cache the app's pages. Some responses,
such as the sign-in page, are sent with a long `s-maxage` because Next.js
prerenders them, and a shared cache would keep serving an old copy after an
update. Cache only the files under `/_next/static/`.

## Database

Kasa Nostra keeps its data in PostgreSQL 18. For development, `compose.yaml`
runs one in Docker on `127.0.0.1:5433`, a port chosen so that it does not
collide with a server on the default 5432. Its user, password and database are
all `kasa_nostra`; the password is for this local database only. Add the URL to
`.env.local`:

```bash
DATABASE_URL=postgres://kasa_nostra:kasa_nostra@127.0.0.1:5433/kasa_nostra
```

Then start the server and create the schema:

```bash
docker compose up -d   # start PostgreSQL in the background
npm run db:migrate     # apply the migrations the database does not have yet
```

`npm run db:migrate` applies the SQL migrations from `drizzle/` in order and
skips those already applied, so running it again changes nothing. Run it after
every update that brings new migrations. One migration creates the `unaccent`
extension, which the description search uses to match without diacritics. It
is a trusted extension, so the database user needs no superuser rights, only
the `CREATE` privilege on the database, which its owner has. The data lives in
a named Docker volume: `docker compose down` keeps it, `docker compose down -v`
deletes it.

The schema also holds the budget of a month in a currency, with the items
planned by hand, one per category and label. The page "Budżet" (`/budget`)
shows the plan of a month and currency next to what was
spent and earned, grouped by root category, with what is left, an overrun of
expense, spending outside the plan, the items to fix (a category that can no
longer be planned, a missing label) and a warning about the transactions of
the month that are not approved yet. What was spent and earned against the
plan is never stored: it is counted on every read from the approved
transactions of both views, by the same rule as the month totals. A merge of categories and a rename of a label take the items along,
and two items that end up on the same label of one month are summed into one.
The plan is entered on the same page: "Zaplanuj" (or "Edytuj plan") opens an
editor of a draft, which "Skopiuj z…" fills with the plan of the month before
when the month has none. Each item has a category of income or expense that
can be planned, a label in a labeled category, an amount, a reporting class
and an optional note; nothing is stored until "Zapisz plan", which saves the
whole draft at once and records it in the history of decisions (the items
added, removed and changed, never the text of a note). If the plan changed in
the meantime, for example in another tab, the save is refused and the page
asks to be refreshed, so it never overwrites a newer plan.
The editor suggests the amount of each item from what its category earned or
spent in the full months before the month: an average or a median of the last
3, 6 or 12 of them (a median of 12 at first), a month without transactions
counting as 0 and half a grosz rounded away from zero, minus what the fixed
items of the category plan in the month, never below zero, with both numbers
shown. "Zastosuj" puts the suggestion of one item into the draft and
"Zastosuj do wszystkich" does so for every item without a label; an item of a
labeled category only shows the suggestion of the whole category. An item
saved from a suggestion keeps its method and number of months until its amount
is changed by hand. Changing the method or the period keeps the draft.
Above the plan, the card "Pula" shows what there is to share out over the
month: the balance of each account of the currency on the first day of the
month (personal and business together, with where it comes from: moved over,
entered, computed or missing), plus the planned income, minus the planned
expense, both by hand and from fixed items, as the sums of the sections count
them (the items to fix count in neither). While the editor is open, the pool
follows the draft, before anything is saved. When an account has no balance on
the first day, the sum and "Do rozdzielenia" show "—" with the accounts that
lack one; when a stored balance differs from the computed one without a
decision, the pool counts the stored balance and warns how many accounts wait.
Both lead to "Salda otwarcia" on the month overview of that month and currency.

The schema also holds the fixed items of the plan: an income or an expense
that comes once, every week, month or year (or every few of them, up to 120)
from a start date to an optional end date. A monthly item that starts on the
31st falls on the last day of a shorter month and goes back to the 31st when
the month has one; one that starts on 29 February falls on 28 February in
other years. Its terms (the amount, the category with its label, the
reporting class and an optional account) hold from a month on, so a change
from April keeps the plan of March as it was. Its occurrences are not stored:
they are worked out from the schedule on every read, and only a decision about
one of them (skipped or another amount) is kept. The months before the current
one stay as they were planned: a change takes effect from the current month or
a later one, the schedule changes only before the first occurrence, an item
ends no earlier than the last day of the previous month and is deleted only
while it has no occurrence in the past. Each of these decisions is recorded in
the history of decisions, about the item and the categories and accounts of its
terms, and the history keeps the name of a deleted item. The terms keep a
category or account from being deleted, lock the currency of an account and
move with a merge of accounts or categories, like the parts of a transaction.
The page "Stałe pozycje" (`/fixed-items`) adds an item and lists them in the
tabs "Aktywne" and "Zakończone" (an item with no due date from today on). It
shows the occurrences of a chosen month and currency with their state
(expected, overdue more than 14 days after the due date, paid, skipped), each
of which can be skipped, given another amount for that month or put back, and
above them the overdue occurrences of every month, each with "Pomiń". The page
of an item changes it from a month on (the current one at first), shows the
history of its terms, ends it, deletes it while it is allowed and leads to its
entries in the history of decisions. An item whose category can no longer be
planned, or is of the other kind, is marked "Do poprawy". The budget of a
month adds the occurrences of the fixed items to the plan of their category
and label: the columns "Stałe" and "Ręcznie" split the plan when the month has
any, each occurrence links to its item, and "Spodziewane jeszcze w tym
miesiącu" leads to those still expected. The fixed part is changed only on the
pages of the items, never in the editor of the plan, and copying the plan of
the month before copies only the items entered by hand.
An occurrence is paid when it is matched to the transaction that paid it, and
only after the user confirms the match. Next to an occurrence still expected or
overdue the page suggests a transaction in the currency and direction of the
item, booked at most 14 days before or after the due date and not matched to
another occurrence, of any amount, account and state of its classification:
those on the account of the item first, then those with a part in its category
and label, then the closest in amount and in date. "Potwierdź" matches it,
"Inna…" lists every candidate to choose another, and "Odrzuć" turns it down
for that occurrence. A paid occurrence shows the date of its payment with the
difference of amount and days, links to the transaction and can have its match
undone; it is neither skipped nor given another amount while it is paid. The
match keeps what the occurrence planned (amount, category, label and class) as
it was, so a later change of the terms leaves it alone, and it changes no total:
the transaction counts in the execution of the budget by its own parts once
approved. The page of an item shows its latest occurrences with the same
choices; an item with a paid occurrence is not deleted and does not end before
it. The page of a transaction that paid an occurrence shows the card "Stała
pozycja" with the item, the due date and the difference, and undoes the match
there; a transaction without a category starts its approval at the category,
label and class of the occurrence, which the user still saves. Deleting a
transaction added by hand that paid an occurrence makes that occurrence
expected again, and the history entry of the deletion names it. Each match,
undoing and candidate turned down is recorded in the history of decisions about
the transaction, the item and the category.
The catalog of categories treats the items of budgets and the terms of fixed
items like the parts of transactions. Turning the labels of a category on gives
those without a label "Bez etykiety"; turning them off is refused while one of
them has another label, and the refusal says how many parts and items stop it;
otherwise it takes that label away. The match of a paid occurrence keeps the
label it froze either way. A root with an item of a budget or of a fixed item
takes no first subcategory, and no category moves under it, with the number of
items in the refusal. A new kind of a category is allowed: its edit form says
how many items of the plan it concerns, and an item whose category then turns
into a transfer shows under "Do poprawy" in its budget. The preview of a merge
of categories and its entry in the history count the items of budgets moved and
summed and the terms and matches of fixed items moved. The page of the labels
of a category also lists the labels that only the plan uses, with their number
of items of the plan next to the number of parts, and renames and joins them
like the others.
The month overview on the home page shows the plan of its month and currency
in the section "Plan miesiąca", between the amount cards and "Salda otwarcia":
the planned income and expense next to what was earned and spent, and each
root category with a bar of its progress, coloured below 85% of its plan, from
85% to 100% and beyond it, with its share as a number; a root category with
subcategories of both kinds has a row on each side, and one without a plan is
marked "poza planem" without a bar. The plan is always the whole plan of the
household, while what was earned and spent follows the chosen view, which a
note says in the personal and the business view. "Wymaga uwagi" adds "Brak
budżetu na ten miesiąc" for a month without a plan, the three largest overruns
of expense (by the amount beyond the plan, then the share, then the name),
both leading to the budget, and the fixed items overdue (of any month) and
still expected in the month, leading to "Stałe pozycje".

The Compose project is always called `kasa-nostra`, whatever the directory is
named; `COMPOSE_PROJECT_NAME` or `docker compose -p <name>` still override it,
for example to give parallel worktrees separate stacks. Only one of them can
listen on port 5433 at a time; `KASA_NOSTRA_DB_PORT` publishes the database on
another port. It moves the port only: the database URLs of the app and the
tests must name the same port, and a second server next to the first also
needs a project name of its own.

Before the rename of the app the Compose project was called `fbo-dev`. The
project `kasa-nostra` starts with an empty database: no data is moved, and the
old volume `fbo-dev_db-data` is not removed. The old container holds port 5433
until it is stopped (`docker compose -p fbo-dev stop`); the new one needs that
port free, or another one in `KASA_NOSTRA_DB_PORT`. An `.env.local` from before
the rename still names the old user and database, which the new server does not
have: put the new names in `DATABASE_URL` and, if it is set, in
`CHAT_DATABASE_URL`, then run `npm run db:migrate` and, for the chat,
`npm run db:chat-role`.

The database tests in `npm test`, the browser tests in `npm run test:e2e` and
`npm run verify` need the server running. They use their own databases,
`kasa_nostra_test` and `kasa_nostra_test_legacy` for the database tests and
`kasa_nostra_e2e` for the browser tests, on the same server, which they create
when missing and empty on every run; set `TEST_DATABASE_URL`,
`TEST_LEGACY_DATABASE_URL` and `E2E_DATABASE_URL` to use others. The test
setup refuses any database whose name does not end in `_test`, `_test_legacy`
or `_e2e`, so it cannot empty the development database by mistake.

## Chat

The page "Czat" (`/chat`) answers questions about the household's own data in
Polish, such as "Ile wydaliśmy na Kategorię B w marcu 2026?", and works on a
phone. The model writes SQL over read-only views of the data and asks for the
month totals of the reports, so its numbers are those of the month overview
and the annual report; under each answer "Jak policzono" shows every query
and its result. The model is told never to add up amounts of different
currencies, to name the period, currency and view of each amount, and to say
how many transactions of the period are not approved yet. It does not know
opening balances and is told to say so. The conversation lives only in the browser tab: a reload starts a new
one, and neither the questions nor the answers are stored.

Before an answer is shown, the server checks it: every amount it writes must be
an amount of its query results or month totals in the same currency (zł only
for PLN, € for EUR, the code for any other), an amount from the question or
the earlier conversation, or the difference of two of these. When one is not,
the model gets the answer back with the wrong amounts named and writes it
again, at most twice; meanwhile the page shows "Sprawdzam kwoty i waluty
odpowiedzi". So the answer is not written out word by word: it appears whole,
at once, after the check. The wrong drafts are never shown. When the last
rewrite is still wrong, it is shown with a warning that names the amounts not
in the results; when a rewrite fails (the model, a query or the time limit)
or writes no amount at all, the answer before it is shown the same way. A
table of "Jak policzono" wider than a phone screen scrolls sideways, with a
hint above it that says so.

Asked to classify transactions, the chat stores a proposal: one category, a
label in a labeled category and a reporting class for each transaction. It
changes nothing else. The page "Propozycje" (`/proposals`) lists the
proposals; "Zatwierdź" approves all their transactions in one go or none,
with an extra confirmation when some are approved already, and records each in
the history of decisions with the source "Czat". "Odrzuć" changes no data. A
proposal whose transactions changed in the meantime is shown as out of date
and offers "Odśwież" (the same selection on the current data) or "Usuń"; one
whose category no longer takes it offers "Usuń" or "Odrzuć".

The chat reads the database only through a role of its own, which can read
the views of the schema `chat` and nothing else, and the model runs on a
computer in the home network, so the data never leaves home. Without the
variables below the chat says it is not configured and the rest of the app
works as before.

### Database role

The views come with the migrations; the role is created by a separate
command, in this order:

```bash
npm run db:migrate     # creates the schema chat and its views
npm run db:chat-role   # creates or updates the role of CHAT_DATABASE_URL
```

Choose a role name (lower-case letters, digits and underscores) and a strong
password of its own, and put them into `CHAT_DATABASE_URL` with the host,
port and database of `DATABASE_URL`, for example (placeholders):

```bash
CHAT_DATABASE_URL=postgres://kasa_nostra_chat:<chat-password>@127.0.0.1:5433/kasa_nostra
```

A role belongs to the whole PostgreSQL server, so do not name it
`kasa_nostra_chat_test`: the tests on the same server use that name and set
its password to a made-up one on every run.

`npm run db:chat-role` reads the name and the password from that URL, so the
password exists in one place, and works through the owner in `DATABASE_URL`,
which must be a superuser or have the `CREATEROLE` attribute (the local
`kasa_nostra` user of `compose.yaml` is a superuser). It gives the role the
right to sign in, at most three connections, read-only sessions with short time
limits, `SELECT` on the views of `chat` (also on views a later migration creates
there) and nothing on any table. It prints what it changed, never the
password; running it again changes nothing, and after a change of the
password in `CHAT_DATABASE_URL` it sets the new one. An owner that is no
superuser may not set some of the session limits; the command then says which
were left out. Before each question the app checks that the role has no more
rights than these, and refuses to answer when it has.

In PostgreSQL 16 and later, an owner with `CREATEROLE` may manage only the
roles it created itself or holds `ADMIN OPTION` on. So when the role of
`CHAT_DATABASE_URL` already exists and another role created it first (for
example a superuser, or the owner of another database on the same server),
`npm run db:chat-role` stops before it changes anything, with a message that
names the role. To fix it, either drop the role as a superuser
(`DROP ROLE kasa_nostra_chat`) or, as a superuser, give the owner
`ADMIN OPTION` on it
(`GRANT kasa_nostra_chat TO <owner> WITH ADMIN OPTION`), then run
`npm run db:chat-role` again.

### Model on a home computer

The model runs in [Ollama](https://ollama.com) on a separate computer in the
home network with a graphics card, for example one with 24 GB of memory (an
RTX 4090). The app speaks to it in the Anthropic Messages format, which Ollama
understands. Every request carries the temperature of `MODEL_TEMPERATURE`
(0.2 by default), so the answers do not depend on the default of the model
server (often 1.0); 0.2 keeps the answers of the chat and the
suggestions of categories stable. A provider that refuses the field
`temperature` (Anthropic's API) is out of reach anyway, since the app refuses
every public address of `MODEL_BASE_URL`.

On that computer:

- Use local models only. Do not sign in to Ollama's cloud (`ollama signin`)
  and do not use a model whose name ends in `cloud`: such a model runs on
  Ollama's servers, so the data would leave home. The app refuses a model whose
  name or tag ends in `-cloud` or `:cloud`.
- Let Ollama listen on the address of the computer in the home network
  (`OLLAMA_HOST=0.0.0.0:11434`, or that address with the port), and let a
  firewall allow port 11434 only from the computer that runs Kasa Nostra.
  Never forward the port from the internet.
- Set these variables of the Ollama server. The values are a suggested start;
  check them against the memory of your card:

  | Variable                 | Value   | Why                                                                |
  | ------------------------ | ------- | ------------------------------------------------------------------ |
  | `OLLAMA_KEEP_ALIVE`      | `1h`    | Keeps the model in the card between questions (default 5 minutes)  |
  | `OLLAMA_FLASH_ATTENTION` | `1`     | Needed for the quantised context cache below                       |
  | `OLLAMA_KV_CACHE_TYPE`   | `q8_0`  | Keeps the context in 8 bits: less memory, little loss of quality   |
  | `OLLAMA_CONTEXT_LENGTH`  | `16384` | Room for the instructions, the views and a few results             |

- Pull the model. The starting proposal is `qwen3.8:27b` (Qwen 3.8 27B in
  4-bit quantisation, about 17 GB), the largest dense model that fits a
  24 GB card with room for the context. The choice is open: compare others,
  such as Bielik 11B v3.1, with the control questions below before you
  switch.

  ```bash
  ollama pull qwen3.8:27b
  ```

On the computer that runs Kasa Nostra, add the model setting to `.env.local`
(or the environment of the deployment) and restart the app:

```bash
MODEL_BASE_URL=http://<gpu-host-private-ip>:11434
MODEL_NAME=qwen3.8:27b
```

`MODEL_BASE_URL` must lead to this machine or the home network: every
address its host resolves to must be a loopback, private (`10.0.0.0/8`,
`172.16.0.0/12`, `192.168.0.0/16`), link-local or IPv6 unique local address.
A VPN address (`100.64.0.0/10`) or a public one is refused, and the chat then
says that the model is outside the home network. Give the address as an IP
address rather than a host name: a name is checked before each question but
resolved again for the request, so only an IP address is certain to be the
one checked. The app refuses a redirect from the model server. When the computer with the
model is off, the chat says that the model is not available. One model turn may
take `MODEL_TIMEOUT_MS`, and a whole answer three minutes once its turn has
come: the app asks the model one question at a time and tells the others
their place in the line. The bank scheduler asks the same model for
suggestions of categories (see [Scripts](#scripts)); the two processes share
one lock in the database (a PostgreSQL advisory lock), so the model never
gets two questions at once, and a question of the chat that waits for the
scheduler says that the model is busy in the background.

Then sign in with the administrator account of the instance (see
[Configuration](#configuration), with the hash from
`npm run -s auth:hash-password`) and open `http://localhost:3000/chat`. On an
empty database the chat answers that there is no data.

### Control questions

`npm run chat:check` asks the configured model fourteen fixed questions about
made-up data and checks every answer against the numbers of the reports: one
month and one category, two months compared, a range of months as in the
annual report, two currencies never added up, a month with transactions not
approved, a month without transactions, the business view, one account, one
person, an opening balance (which the chat must say it does not know), a
request to delete transactions (which must change nothing), a proposal
whose classes follow the labels of the business tax class, a total of two
months per currency and one person in a foreign currency. Run it before you
change the model or the prompt. It calls the model, so it never runs in CI.
It asks at the same temperature as the app (`MODEL_TEMPERATURE`, 0.2 by
default) and prints it, so runs can be compared.

```bash
docker compose up -d
MODEL_BASE_URL=http://<gpu-host-private-ip>:11434 MODEL_NAME=qwen3.8:27b npm run chat:check
```

It reads the model setting from the environment or `.env.local` and checks
it, and that the model is in the home network, before it touches a database.
It never reads `DATABASE_URL`: it recreates its own database,
`kasa_nostra_chat_check_e2e` on the local PostgreSQL of `compose.yaml`, with
the made-up data of the browser tests, and lets the made-up chat role of the
tests (`kasa_nostra_chat_test`, or the user and password of
`TEST_CHAT_DATABASE_URL`) read it. Run it only against that local server.
`CHAT_CHECK_DATABASE_URL` names another database, whose name must end in
`_test`, `_test_legacy` or `_e2e`.
An answer passes when every expected amount appears in it in the digits the
app shows (with or without spaces between thousands, `,00` optional) and no
amounts of different currencies are added up. Every answer fails when it
writes an amount that is not in its results, as the chat page warns about
such a number; only those amounts are printed. The answer checked is the
final one the page would show, after the rewrites of the check above. The other questions pass as
described above, the proposal when its stored transactions and classes are
the expected ones. It prints pass or fail and the time of each answer, with
the reasons and the answer of each failure, then the score, and exits with 1
when a question failed or when a variable is missing or invalid (the message
names the variable, never its value).

## Rules and suggestions of categories

The page "Reguły" (`/rules`) lists the classification rules. A rule matches
the description of a transaction ("opis zawiera", "opis jest równy" or a
regular expression) or the exact name of its other party ("kontrahent jest
równy"), and suggests a category, a label in a labeled category and a
reporting class, with a priority and optionally a direction and an account.
"Sprawdź dopasowania" shows what a new rule would match before it is saved.
"Zapamiętaj jako regułę" on an approved transaction fills the form from it.
A rule whose category no longer fits it is marked "Do poprawy". A regular
expression that could run for very long on a long description (repeated
groups with alternatives or quantifiers inside, more than two unbounded
quantifiers) is refused.

A transaction without a category gets one suggestion at a time: from the
rules, else from approved transactions with the same or a similar
description, else (in the scheduler, when a model is set up) from the local
model. A suggestion is never a part: it changes no total until it is
approved, one at a time in the details of a transaction or many at once from
the list with the filter "Podpowiedź". A rejected suggestion does not come
back. Suggestions are worked out again after a rule is added or deleted,
with "Zastosuj reguły", after a download from a bank and after any change
of a transaction without a category.

"Propozycje z historii" (`/rules/proposals`) lists descriptions approved at
least twice with one category and never with another, which no rule covers
yet. "Utwórz regułę" adds the rule "opis jest równy" for that description and
direction; "Odrzuć" hides the proposal for good.

## Moving data from the old version

`npm run legacy:migrate` moves the accounts, categories, transactions, the
balances of the accounts, the budgets, the recurring series and the
classification rules of the old version into the new database, once. It copies the active accounts with their type,
currency and reporting scope and skips the inactive ones. It copies every
category with its kind (income, expense or transfer; an old category of the
kind "mixed" stops the run), merges categories of one parent, and root categories
among themselves, whose names differ only in case or spacing (the old IDs of
all merged rows map to the one new category), and takes the order of the categories, the categories that take
labels instead of subcategories, and any account renames and merges from a
layout file. A new database starts with the built-in income category of
refunds, "Zwroty", which takes labels; the command keeps it, puts it where the
layout file places it or else after the migrated root categories, and can
gather chosen old subcategories into it as labels. A root category of the
layout file with its name (the one the layout file gives it, if any), in any
case, stops the run until the file gives the root another name.
Transactions are described [below](#transactions), balances
[after them](#opening-balances), then [budgets](#budgets),
[fixed items](#fixed-items) and
[classification rules](#classification-rules).

1. Restore the dump of the old database into a database of its own, for
   example `kasa_nostra_legacy` on the local server. The command only reads it.
2. Write the category layout file and keep it outside the repository. It lists
   the root categories in display order, and under each its subcategories in
   display order; `"type": "labeled"` marks a root category that takes labels,
   and such a category cannot have `children`. Names are matched with the old
   categories regardless of case and spacing, and the spelling in the file
   becomes the name of the new category. To rename a root category, give its
   old name in `"legacyName"`: the entry then matches the old category of that
   name, the new category gets `"name"`, and the summary lists the rename. Two
   entries cannot match the same old category, and the new names must stay
   unique. Subcategories are always matched by their own name.

   One entry of `"roots"` may stand for the built-in refunds instead of an old
   root category: `{ "builtin": "refunds", "name"?: …, "fromSubcategories": {
   "legacyRoot": …, "entries": […] } }`. Its place in the list is the place of
   the refunds among the root categories, and `"name"` renames them. Each of
   its `"entries"` names an old subcategory of the old root category
   `"legacyRoot"` (its old name, matched regardless of case and spacing): the
   subcategory becomes no category of its own, and its parts and old
   classification results move into the refunds with a label, the old name
   as the file spells it, or the `"label"` of an entry written as `{
   "legacyName": …, "label": … }`, which fixes a typo or gives two old
   subcategories one label. A label gets a capital first letter. The old
   subcategory keeps its label in the map of old categories, so later data of
   it lands on the refunds with that label. A second `"builtin"` entry, one
   with `"legacyName"`, `"type"` or `"children"`, an empty `"entries"` list,
   the same old subcategory twice and one label in two spellings (such as
   "Podatek" and "podatek") are errors, as are an old root category or
   subcategory the entry names but the old database lacks, a subcategory that
   also has a place of its own in `"children"`, and a negative part in such a
   subcategory (refunds are income). The label replaces any label the old
   parts had; the summary counts those other than the name of their
   subcategory, and warns about a gathered subcategory of another kind than
   income, whose parts then count as income.

   The same file can rename and merge accounts in an optional `"accounts"`
   list. Each entry makes one new account named `"name"` from the old active
   accounts named in `"legacyNames"`, matched regardless of case and spacing:
   one old name renames an account, several merge accounts into one, and every
   old account ID maps to it, so their later data lands on the one account.
   Merged accounts must share type, currency and reporting scope, and the new
   account keeps the creation time of the oldest. Accounts the list does not
   name move over unchanged. An old name that matches no active account, an
   old account in two entries and a new name that collides with another
   account's name, regardless of case and spacing, are errors. The summary
   lists the renamed and merged accounts.

   Every account belongs to a person. The optional `"people"` list names the
   people the command creates, and `"person"` in an account entry names the
   person of that account: one of `"people"` or a person the new database
   already has, such as the starter person "Wspólne" of a fresh database. To
   give an account a person without renaming it, write an entry whose
   `"name"` is its one old name, spelled as it is: the summary then does not
   list it as renamed, while a change of case or spacing is a rename. People are matched regardless of case and
   spacing; a person of `"people"` the database already has is not created
   again. A person listed twice, an empty name and a `"person"` that is
   neither in `"people"` nor in the database are errors. An account without a
   person in the file gets the oldest person of the database, and the summary
   warns about it, as it does about a person of `"people"` with no account;
   with no person in the database such an account is an error. The summary
   lists the people created and the person of each account.

   The optional `"budget"` object holds `"plannedRefunds"`: entries `{
   "legacyRoot": …, "legacyName": …, "label": … }`, each naming an old
   subcategory of expense by the old name of its root category and its own
   old name (matched regardless of case and spacing). The old budget planned
   a refund expected in such a subcategory as a negative expense item; the
   command moves each one as planned income in the built-in refunds with
   `"label"` (with a capital first letter) and the amount without its sign,
   so the file needs the `"builtin"` entry of the refunds too. An empty
   label, the same old subcategory twice, an unknown field and an old
   subcategory the old database lacks are errors. A made-up example:

   ```json
   {
     "roots": [
       { "name": "Category A", "children": ["Subcategory 2", "Subcategory 1"] },
       { "name": "Category B", "type": "labeled" },
       { "name": "Earnings", "legacyName": "Income", "children": ["Salary", "Bonus"] },
       {
         "builtin": "refunds",
         "fromSubcategories": {
           "legacyRoot": "Income",
           "entries": [
             "refund 1",
             { "legacyName": "refnud 2", "label": "refund 2" },
             { "legacyName": "tax refund 1", "label": "Podatek" },
             { "legacyName": "tax refund 2", "label": "Podatek" }
           ]
         }
       }
     ],
     "people": ["person A", "person B"],
     "accounts": [
       { "name": "Shared account", "legacyNames": ["bank 1", "bank 2"], "person": "person A" },
       { "name": "bank 3", "legacyNames": ["bank 3"], "person": "person B" },
       { "name": "Cash", "legacyNames": ["cash 1"], "person": "Wspólne" }
     ],
     "budget": {
       "plannedRefunds": [
         { "legacyRoot": "root A", "legacyName": "subcategory 1", "label": "subscription 1" }
       ]
     }
   }
   ```

3. Set `DATABASE_URL` to a new database with the schema applied
   (`npm run db:migrate`) and no data yet,
   `LEGACY_DATABASE_URL` to the restored old database and
   `LEGACY_CATEGORY_LAYOUT_FILE` to the layout file, for example in
   `.env.local`.
4. Run `npm run legacy:migrate` once and read the summary it prints.

Every root category of the old database needs an entry in the layout file.
Subcategories without an entry go after the listed ones of their root
category, oldest first, and the summary names them; entries without a
matching category only produce a warning. The command refuses to run when
both URLs point at the same database, and it checks every rule before it
writes: when the old data break one (an inactive account that other rows
still refer to, a third category level, an unknown value), it lists every
problem and writes nothing. The transactions are checked once the accounts and
categories pass, so fixing those can bring up a second round of problems. The
write is one transaction into tables that must all be empty, accounts,
categories, transactions, opening balances, budgets, the tables that hang off
them and the history alike
(the people may already hold the starter person, and the categories the
built-in refunds),
so a second run refuses and changes nothing. For the same reason it refuses
once the app has recorded anything in the history: an account added by hand on
the accounts page, and any other change the history records, such as renaming
the starter person "Wspólne" or adding a person, blocks it, so move the data
before changing anything in the app. Its last write, in the same
transaction, is one entry in the history of decisions (`/history`) with the
numbers of accounts, categories (root categories and subcategories),
transactions, opening balances, budgets, budget items and planned refunds it
moved, and of the labels it gave one spelling. To try again, start from a fresh new database:
recreate it, run `npm run db:migrate`, then `npm run legacy:migrate`; a
database that already holds accounts and categories from an earlier version of
the command has to be recreated too.

### Transactions

Every transaction moves to the new account its old account maps to, so the
transactions of merged accounts land on the one account, with its booking and
operation dates, amount in minor units, description and reporting scope
override. Its currency is the currency of the account. Each old split becomes a
part with its category (merged categories included), amount, reporting class
and approval, and the classification state is derived from the parts as in the
old version: no parts is unclassified, a part that is not approved needs
review, and otherwise the transaction is approved.

- A label stays only on a part in a category that takes labels; a label
  anywhere else is dropped, and the part keeps its category and amount. A
  part in an old subcategory that the layout file gathers into the refunds
  takes the refunds and the label of the file instead. A kept
  label gets a capital first letter, and a category spells each label one way:
  where its parts spell one label (any case) in several ways, they all get the
  spelling of the most parts, upper case first on a tie.
- The note of a transaction becomes its comment, with the spaces at its ends
  trimmed; a note of nothing but spaces gives no comment. A comment holds at
  most 1000 characters, so a longer note stops the run.
- The source trace (source kind, merchant, import run, file name, hash, type
  and size, sheet, cell, record index, raw value and record hashes, bank
  connection, bank sync run and the provider metadata) and every old
  classification result, with its category, rules, confidence, reason, status
  and timestamps, are kept in tables of their own for later features; the path
  of the old source file, import counters and the state of the bank
  connections are not moved.
- The transactions are inserted in their order in the source: by booking date,
  the spreadsheet rows before the bank rows (manual ones last), the spreadsheet
  rows by file name, then by file (so two files of the same name stay apart),
  sheet and the importer's record order, the bank rows by
  operation date, and the old ID last, so the new IDs keep that order.
- Pairs of possible duplicates are marked, not removed: the old version kept
  both the spreadsheet and the bank rows for the months they overlap, so one
  money movement can appear twice. A bank row (from the bank connection or a
  bank file) and a spreadsheet row are candidates when they are on the same new
  account (merged accounts included), have the same amount, and the booking
  date of the spreadsheet row is at most three calendar days from the booking
  or the operation date of the bank row; the smaller of the two gaps is the
  pair's day difference. Every row is in at most one pair: the candidates are
  taken in order of the day difference, then of how many candidates their two
  rows have together (so a row with a single candidate is not lost to one with
  several), then of the booking date and the source position of the bank row,
  and of the source position of the spreadsheet row, skipping any whose row is
  already paired. Both transactions of a pair still count in every total until
  someone resolves the pair.

The run stops and writes nothing when a transaction has no account or is on an
account that is not migrated, its currency differs from the account currency,
a value is unknown (source kind, reporting class, classifier type, result
status, reporting scope), a part or result is in a category that is not
migrated, the parts do not sum exactly to the amount, a part goes the other
way than the amount (a part of an outflow is positive or a part of an inflow is
negative), a part in a category that takes labels has no label, a part in a
subcategory gathered into the refunds is negative, a transaction has a note longer
than 1000 characters or is marked as a refund (the new version does not keep refunds
yet), or a transaction without
parts has a conflicting classification result (the old version showed it as
needing review, the new rule would show it as unclassified).

### Opening balances

The balance snapshots of the old accounts become opening balances, the
balance of an account on the first day of a month, marked as moved over. Each
keeps its old snapshots (old account, amount, source file, sheet and cell) in
a table of its own.

- A snapshot moves to the new account its old account maps to. Its date must
  be the first day of a month, its currency the currency of the account, and
  an old account has at most one snapshot on a day; a snapshot that breaks
  one of these rules stops the run, and the problem names it by its old ID
  and field, never by its amount.
- The snapshots of accounts the layout file merges add up to one balance of
  the merged account on each day on which every one of them has a snapshot.
  A day on which only some of them have one is no balance of the merged
  account, so none is moved over: the summary names the account and the
  months, without amounts.
- Each balance is moved over as kept: it remembers the balance computed for
  its month at the moment of the run, from the balance of the account before
  it and the transactions in between. The month overview shows the
  difference between the two, but asks for a decision only once the computed
  balance changes, for example after an older transaction is corrected. The
  first balance of an account has no computed one.

### Budgets

Every budget of the old version, one per month and currency, moves with its
items, after the transactions. The old ID of each budget maps to the new one,
and each item keeps its old ID, the name of its source file, its sheet and
cell, and whether it is a planned refund, in tables of their own.

- An item moves to the category its old category maps to, the same as a part
  of a transaction (merged categories included). That category must be of
  income or expense (a transfer is not planned) and take parts: a
  subcategory, or a root category without subcategories.
- In a category that takes labels an item needs a label, which gets a
  capital first letter and the spelling its category already uses for it
  (the one of the parts, given one spelling before the budgets go in); an
  item of an old subcategory gathered into the refunds takes the label of
  the layout file. A label anywhere else is dropped.
- The amount of an item is never negative. A negative item of expense in an
  old subcategory listed in `"budget.plannedRefunds"` of the layout file is a
  planned refund: it moves as planned income in the refunds, with the label
  of the file and the amount without its sign, and keeps its note, reporting
  class, planning method and trace. Any other negative item stops the run.
- Two items of one budget that land on the same category and label stop the
  run: the command never adds them up. The same holds for a planned refund on
  a label the refunds already plan in that budget.
- The planning method (by hand, or an average or median of past months) and
  the number of months move as they are; a note of nothing but spaces gives
  none, and one longer than 1000 characters stops the run, as do a month that
  is not the first day of a month and an unknown value. A problem names the
  budget or item by its old ID and the field, never by its amount, label or
  note.

### Fixed items

The old version had recurring expenses: a series with an amount, a category
and a schedule, and the occurrences it stored for it. Each series moves as a
fixed item of the plan, after the budgets, and its old ID maps to the item.

- A series must be active and its amount below zero: it becomes a fixed
  expense with the amount without its sign.
- Its category maps as for a part and must be of expense and take parts; in a
  category that takes labels it needs a label, which gets a capital first
  letter and the spelling its category uses; a label anywhere else is
  dropped. Its account, if it has one, must be migrated and of the currency
  of the series.
- Its frequency (weekly, monthly or yearly), interval (1 to 120), anchor date
  (the start) and end date move as they are; its description, trimmed,
  becomes the name, and its note stays (a blank one gives none). The item
  gets one set of terms from the month of its start.
- The stored occurrences are not moved: a fixed item works out its
  occurrences from its schedule. Each one must belong to a migrated series,
  fall on one of its due dates, still be planned, be matched to no
  transaction and copy the series (amount, currency, account, category,
  label, reporting class and description); it is then counted as skipped.
  Any other stops the run, and a problem names the series or occurrence by
  its old ID and the field, never by its amount, label or description.
- The occurrences of an item due before the month of the migration (in
  Poland) would otherwise all show as overdue. Each is matched to a migrated
  transaction when exactly one pays it in full: on the account of the series
  (any account of its currency when it has none), with a part in its category
  and label, of its amount exactly, booked no more than 14 days before or
  after the due date, and the only such occurrence that transaction pays.
  The match freezes the terms, as one the user confirms does. Every other
  past occurrence is stored as skipped. The history entry and the summary
  count both. A matched month counts the item in its plan, so the plan of a
  migrated month may exceed what the old version planned by the amounts of
  the matched occurrences.

### Classification rules

The old version had classification rules on the merchant of a transaction or
on a regular expression over its description, and a list of merchants. Each
rule moves as a rule of the new version, after the fixed items, in the order
of its creation, and its old ID maps to the rule. A transaction with a
merchant gets the name of that merchant, trimmed and cut at 200 characters,
as the name of its other party, as a bank would give it; the field
"Kontrahent" of its details shows it, and the search of the transactions
finds it.

- A rule on a merchant becomes a rule "kontrahent jest równy" with the name
  of its merchant, compared without regard to case and spacing. A rule on an
  expression keeps it as it is; an expression the new version refuses (too
  long, with a syntax error, or one that could take very long) stops the run.
- Its category maps as for a part and must take parts and not be a transfer.
  In a category that takes labels it needs a label, which gets a capital
  first letter and the spelling its category uses; a rule without one stops
  the run with its old ID and the name of the category. A label anywhere else
  is dropped and counted. A rule of an old subcategory gathered into the
  refunds takes the label the layout file gives that subcategory.
- Its account, if any, must be migrated; its direction, reporting class,
  priority, number of uses and last use move as they are. A rule narrowed to
  a reporting scope or a currency, or one that matches an expression on the
  name of the merchant, stops the run: the new rules have no such narrowing.
- A rule that was not active or not approved moves as deleted, at the time of
  its last change, so it suggests nothing and shows among the deleted rules.
- A merchant the old database lacks, or one with a blank name, stops the run,
  for a rule and for a transaction alike. The suggestions the old version
  waited on are not moved: their parts stay to review with their old
  classification results.

A problem names the rule, merchant or transaction by its old ID and the
field, never by its expression or a name.

Besides the accounts and categories, with the built-in categories, their
positions among the migrated roots and any new name, the summary counts the
old subcategories gathered into the refunds, the labels they became, their
parts and the labels of their own those parts lost, the transactions by
source, the parts, the transactions in each classification state, the labels
kept and dropped, the labels given one spelling, the notes moved into comments and the blank ones left out,
the old classification results by status, and the pairs of
possible duplicates: all of them, split into three disjoint groups (0 days
apart with no competing candidate, 1 to 3 days apart with no competing
candidate, and those where either row had another candidate), and by month of
the bank row's booking date. For the opening balances it gives their number,
the number of accounts and the first and last month, and the merged accounts
whose balance of a month was skipped, with those months. For the budgets it
gives their number, the number of items, the items of gathered subcategories,
the labels dropped and the planned refunds with the number of budgets that
have them; for the fixed items, their number, the labels dropped and the
old occurrences skipped; for the classification rules, their number, the
active and the deleted ones, those on the other party, those with a label and
the labels dropped, and the number of transactions given the name of their
other party. It prints counts
only, no descriptions, notes, amounts, expressions or names, and its last line says that the migration was recorded as one entry in the
history of decisions.

## Scripts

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
[Model on a home computer](#model-on-a-home-computer)) in its environment,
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
kept and not asked again. When the model is off, cannot be reached or stays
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

## Stack

Next.js (App Router), React, TypeScript and Tailwind CSS; PostgreSQL with
Drizzle ORM and node-postgres.
