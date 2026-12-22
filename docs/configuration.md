# Configuration

The instance has one administrator account. Its credentials and the session
secret come from environment variables, as does everything else the app and
its commands need; variables marked "migration" are read only by
`npm run legacy:migrate`, those marked "bank" only by the connection to
banks (see [Connection to banks](#connection-to-banks) below), and those marked
"chat" only by the chat (see [Chat](chat.md)):

| Variable                      | Required  | Meaning                                                                                |
| ----------------------------- | --------- | -------------------------------------------------------------------------------------- |
| `ADMIN_USERNAME`              | yes       | Username of the administrator                                                          |
| `ADMIN_PASSWORD_HASH`         | yes       | Hash of the administrator password, printed by `npm run auth:hash-password`            |
| `SESSION_SECRET`              | yes       | Key that encrypts the session cookie, at least 32 characters                           |
| `SESSION_COOKIE_SECURE`       | no        | `true` (default) or `false`; see [HTTPS](#https) below                                 |
| `DATABASE_URL`                | yes       | PostgreSQL connection URL; see [Database](database.md)                             |
| `LEGACY_DATABASE_URL`         | migration | URL of the restored old database; see [Moving data](migration.md) |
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

## Connection to banks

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
`npm run bank:scheduler` (see [Scripts](scripts.md)). It needs `DATABASE_URL`
and the same `ENABLE_BANKING_*` variables, with the key file outside the
repository, and keeps running until it is stopped.

## HTTPS

By default the session cookie is `Secure` and named `__Host-kn_session`, so
browsers send it only over HTTPS; most also accept it on `http://localhost`
for development. To use the app over plain HTTP, for example from another
device on a home network, set `SESSION_COOKIE_SECURE=false`: the cookie loses
the `Secure` flag and the `__Host-` prefix, and the server logs a warning. Do
not do this on an instance reachable from the internet.

## Reverse proxy

Behind a reverse proxy, forward the original `Host` header or set
`X-Forwarded-Host`. Server Actions, including sign-in and sign-out, compare the
`Origin` of each request with that host and reject requests that do not match.

Do not let the reverse proxy or a CDN cache the app's pages. Some responses,
such as the sign-in page, are sent with a long `s-maxage` because Next.js
prerenders them, and a shared cache would keep serving an old copy after an
update. Cache only the files under `/_next/static/`.
