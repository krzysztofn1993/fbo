# Chat

The page "Czat" (`/chat`) answers questions about the household's own data in
Polish, such as "Ile wydaliśmy na Kategorię B w marcu 2026?", and works on a
phone. The model writes SQL over read-only views of the data and asks for the
month totals of the reports, so its numbers are those of the month overview
and the annual report; under each answer "Jak policzono" shows every query
and its result. The model is told never to add up amounts of different
currencies, to name the period, currency and view of each amount, and to say
how many transactions of the period are not approved yet. It does not know
opening balances and is told to say so.

It can also count a tag: "Ile kosztował wyjazd A?" gives the expense of the
transactions with the tag "wyjazd A" per currency, and how many of them are
not approved yet. Only approved transactions count, by the rules of the
reports, so the answer can differ from the sum under the list of transactions,
which takes the whole amount of every listed one. The chat reads the names of
the tags and which transactions have them, and cannot change them.

The conversation lives only in the browser tab: a reload starts a new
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

## Database role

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

## Model on a home computer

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
suggestions of categories (see [Scripts](scripts.md)); the two processes share
one lock in the database (a PostgreSQL advisory lock), so the model never
gets two questions at once, and a question of the chat that waits for the
scheduler says that the model is busy in the background.

Then sign in with the administrator account of the instance (see
[Configuration](configuration.md), with the hash from
`npm run -s auth:hash-password`) and open `http://localhost:3000/chat`. On an
empty database the chat answers that there is no data.

## Control questions

`npm run chat:check` asks the configured model fifteen fixed questions about
made-up data and checks every answer against the numbers of the reports: one
month and one category, two months compared, a range of months as in the
annual report, two currencies never added up, a month with transactions not
approved, a month without transactions, the business view, one account, one
person, an opening balance (which the chat must say it does not know), a
request to delete transactions (which must change nothing), a proposal
whose classes follow the labels of the business tax class, a total of two
months per currency, one person in a foreign currency, and the cost of a tag
with the number of its transactions not approved. Run it before you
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
