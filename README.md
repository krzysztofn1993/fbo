<p align="center">
  <img src="src/app/icon.svg" alt="Kasa Nostra logo: a coin in a hat" width="96">
</p>

# Kasa Nostra

A household finance app that you run on your own computer. It keeps your
accounts, transactions and monthly budget in one place, and your data stays
with you.

![The month overview: income, expense and the plan of one month](docs/images/month-overview.png)

The app is in Polish. All screenshots show made-up data.

## Contents

- [What it does](#what-it-does)
- [Where the name comes from](#where-the-name-comes-from)
- [Screenshots](#screenshots)
- [What you need](#what-you-need)
- [Install](#install)
- [Try it with made-up data](#try-it-with-made-up-data)
- [Run it with your own data](#run-it-with-your-own-data)
- [First steps in the app](#first-steps-in-the-app)
- [Optional extras](#optional-extras)
- [Keep it safe](#keep-it-safe)
- [Back up and restore](#back-up-and-restore)
- [Update](#update)
- [When something does not work](#when-something-does-not-work)
- [More documentation](#more-documentation)
- [For developers](#for-developers)
- [Credits](#credits)
- [License](#license)

## What it does

A spreadsheet works for a home budget until you have several banks, a few
currencies and a small business on the side. Then most of the time goes into
copying rows and fixing formulas. Kasa Nostra takes over that work:

- **Transactions.** Add them by hand or download them from your banks. Give
  each one a category, or split it between several.
- **Tags.** Mark the transactions of one trip or one renovation with a tag such
  as "Trip A", then list them together and see what they add up to.
- **Budget.** Plan each month by category and see what is left. The app can
  suggest amounts from your past months.
- **Fixed items.** Rent, subscriptions or a salary come back on their own
  schedule, and the app shows which ones are still unpaid.
- **Reports.** See one month or a whole year, with personal and business money
  together or apart.
- **Suggested categories.** Your rules, your earlier decisions and, if you
  want, an AI model on your own hardware suggest a category.
- **Chat.** Ask a question about your money in plain words and see how the
  answer was counted.

Two ideas shape the app:

1. **You decide.** The app only suggests. A category counts in the reports
   after you approve it.
2. **You can check it.** The app keeps a history of decisions, so you can see
   what changed and when.

It is made for one household and has one login. You can still mark which person
each account and transaction belongs to.

## Where the name comes from

It is a play on words. *Kasa* is an everyday Polish word for money, and *Cosa
Nostra*, the name of the Sicilian mafia, means "our thing" in Italian. Put
together, *Kasa Nostra* is "our money": the family business, but a legal one.
That is also why the coin in the logo wears a hat.

## Screenshots

| Budget of a month | Report of a year |
| --- | --- |
| [![Budget: the plan and what was spent, by category](docs/images/budget.png)](docs/images/budget.png) | [![Annual report: income and expense month by month](docs/images/annual-report.png)](docs/images/annual-report.png) |

| List of transactions | On a phone |
| --- | --- |
| [![Transactions with their categories and states](docs/images/transactions.png)](docs/images/transactions.png) | [<img src="docs/images/phone.png" alt="The month overview on a phone" width="240">](docs/images/phone.png) |

## What you need

- [Git](https://git-scm.com/)
- [Node.js 26](https://nodejs.org/) (it comes with npm)
- [Docker](https://docs.docker.com/get-started/get-docker/) with Compose, which
  runs the database

The commands below are for a Linux or macOS terminal. On Windows, use
[WSL](https://learn.microsoft.com/windows/wsl/install).

## Install

Download the code, install its packages, start the database and build the app:

```bash
git clone --depth 1 https://github.com/krzysztofn1993/kasa-nostra.git
cd kasa-nostra
npm ci
docker compose up -d --wait
npm run build
```

`--depth 1` skips the old versions of the code, which take more than a
gigabyte.

Now either [try it with made-up data](#try-it-with-made-up-data) or
[run it with your own](#run-it-with-your-own-data). You can do both: they use
separate databases.

## Try it with made-up data

```bash
npm run e2e:manual
```

Open <http://localhost:3100> and sign in as `test-admin` with the password
`test-only-password-0123`. Click around as much as you like: every start of
this command brings the made-up data back. Press Ctrl+C to stop it.

The made-up data is mostly from the first months of 2026, so pick a month such
as March 2026 if a page looks empty. Never put real data here, because this
password is public.

## Run it with your own data

**1. Create the settings file.** This writes `.env.local` with a user name, a
random secret and the address of the database. Run it only once: it replaces
an existing file.

```bash
cat > .env.local <<END
ADMIN_USERNAME=admin
SESSION_SECRET=$(openssl rand -base64 32)
DATABASE_URL=postgres://kasa_nostra:kasa_nostra@127.0.0.1:5433/kasa_nostra
END
```

**2. Choose your password.** It needs at least 15 characters. The command asks
for it twice and saves only its hash, a scrambled form that cannot be turned
back into the password.

```bash
npm run -s auth:hash-password >> .env.local
```

**3. Create the tables and start the app.**

```bash
npm run db:migrate
npm run start
```

Open <http://localhost:3000> and sign in as `admin` with your password. Press
Ctrl+C to stop the app. Next time, `docker compose up -d --wait` and
`npm run start` are enough.

## First steps in the app

A new database is almost empty. This order works well:

1. **Osoby** (people): add the people in your household.
2. **Konta** (accounts): add your accounts, each with a currency and a person.
3. **Kategorie** (categories): add categories such as food, home and transport.
4. **Transakcje** (transactions): add your first transactions, or connect a
   bank first (see below).
5. **Budżet** (budget): plan the month.
6. **Pulpit** (overview): see how the month is going.

Many words in the app explain themselves: hover over them, or tap them on a
phone.

## Optional extras

The app works without these. Each needs a few more lines in `.env.local`.

| Extra | What it gives you | How to set it up |
| --- | --- | --- |
| Bank downloads | Transactions come straight from your banks through [Enable Banking](https://enablebanking.com/). The access is read-only, and the app never sees your bank password. | [Connection to banks](docs/configuration.md#connection-to-banks) |
| Automatic downloads | A second process, `npm run bank:scheduler`, downloads three times a day. | [Scripts](docs/scripts.md) |
| Chat and AI suggestions | A language model on a computer in your home network answers questions and suggests categories. | [Chat](docs/chat.md) |

## Keep it safe

- **Keep it off the open internet.** Use it at home, or put it behind a VPN or
  another gateway that lets in only people you know.
- **`npm run start` listens on your whole network,** not only on your computer.
  To keep it to this computer, run `npm run start -- --hostname 127.0.0.1`.
- **Other devices need HTTPS** to sign in. The
  [HTTPS](docs/configuration.md#https) and
  [reverse proxy](docs/configuration.md#reverse-proxy) notes explain the setup.
- **Never share `.env.local`** or a backup of the database. Git ignores
  `.env.local` already.

## Back up and restore

All your data is in the database. This saves it to one file in your home
folder:

```bash
docker compose exec -T db pg_dump -U kasa_nostra -Fc kasa_nostra > ~/kasa-nostra.dump
```

To bring it back, stop the app first. These commands load the file into a new
database and then put it **in place of the current one**. If the file cannot be
loaded, the current database stays as it was:

```bash
docker compose exec -T db dropdb -U kasa_nostra --if-exists kasa_nostra_new &&
docker compose exec -T db createdb -U kasa_nostra kasa_nostra_new &&
docker compose exec -T db pg_restore -U kasa_nostra -d kasa_nostra_new --exit-on-error --single-transaction < ~/kasa-nostra.dump &&
docker compose exec -T db dropdb -U kasa_nostra --force kasa_nostra &&
docker compose exec -T db psql -U kasa_nostra -d postgres -c "ALTER DATABASE kasa_nostra_new RENAME TO kasa_nostra" &&
npm run db:migrate
```

To move to a new computer, follow [Install](#install) there and copy
`.env.local` into the project folder. If you use the chat, run
`npm run db:migrate` and `npm run db:chat-role`. Then restore the file.

Keep a copy on another device, along with `.env.local`. `docker compose down`
stops the database and keeps your data; `docker compose down -v` **deletes
it**.

## Update

Make a backup, stop the app, then run:

```bash
git pull
npm ci
npm run build
npm run db:migrate
npm run start
```

## When something does not work

| What you see | What to do |
| --- | --- |
| Port 5433 is already in use | Run `export KASA_NOSTRA_DB_PORT=5434` in every terminal before the `docker compose` commands, and write the same port in `DATABASE_URL`. For the made-up data, also run `export E2E_DATABASE_URL=postgres://kasa_nostra:kasa_nostra@127.0.0.1:5434/kasa_nostra_e2e`. |
| Port 3000 is already in use | Run `npm run start -- --port 3001` and open that port. |
| The sign-in page says that sign-in is unavailable | A setting in `.env.local` is missing or wrong. The terminal with the app names it. |
| Pages say that the database is not configured | Check `DATABASE_URL` in `.env.local`, then restart the app. |
| You forgot the password | Delete the `ADMIN_PASSWORD_HASH` line from `.env.local`, repeat step 2 of [Run it with your own data](#run-it-with-your-own-data) and restart the app. |

## More documentation

- [Configuration](docs/configuration.md): every setting, sign-in, banks, HTTPS
- [Database](docs/database.md): the database and the rules behind the pages
- [Rules and suggestions of categories](docs/category-suggestions.md)
- [Chat](docs/chat.md): the chat and the AI model at home
- [Scripts](docs/scripts.md): every command
- [Moving data from the old version](docs/migration.md): only for users of the
  app that came before this one

## For developers

Kasa Nostra is built with Next.js, React, TypeScript, Tailwind CSS and
PostgreSQL with Drizzle ORM.

`npm run dev` starts the app with live reload. Before you commit, run the full
check; the first time, install the test browser too:

```bash
npx playwright install chromium
LANGUAGE=en npm run verify
```

`LANGUAGE=en` matters when your system is not in English: the browser writes
date fields in the language of the system, and the screenshot tests expect
English ones.

[AGENTS.md](AGENTS.md) holds the rules of the code, for people and AI agents
alike.

## Credits

The way this app looks at a home budget is built on what
[Marcin Iwuć](https://marciniwuc.com/) teaches on his Polish blog about
personal finance, *Finanse Bardzo Osobiste*. If you want to learn how to plan a
budget, start with his articles
[on the home budget](https://marciniwuc.com/category/budzet-domowy/) (in
Polish).

Kasa Nostra is an independent project. Marcin Iwuć did not make it and does not
endorse it.

## License

Copyright (C) 2026 krzysztofn1993

Kasa Nostra is free software under the
[GNU Affero General Public License](LICENSE), version 3 or any later version.
In short: you may use, change and share it. If you share a changed version, or
let other people use one over a network, you must give them its source code
under the same license. The app comes with no warranty. The
[LICENSE](LICENSE) file holds the full terms.
