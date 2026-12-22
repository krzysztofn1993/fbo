# Moving data from the old version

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

## Transactions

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

## Opening balances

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

## Budgets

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

## Fixed items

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

## Classification rules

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
