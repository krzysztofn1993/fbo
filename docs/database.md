# Database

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
