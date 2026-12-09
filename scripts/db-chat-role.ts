// Creates or updates the read-only login role of the chat, named with its
// password in CHAT_DATABASE_URL, through the owner connection of DATABASE_URL
// (`ensureChatRole` in src/lib/chat/role.ts): its attributes, its session
// defaults, `SELECT` on the views of the schema `chat` with the default
// privileges for views created there later, and nothing on `public`. Run it
// after `npm run db:migrate`, which creates the views; a second run changes
// nothing and says so.
//
// Needs DATABASE_URL (a superuser, or an owner with CREATEROLE) and
// CHAT_DATABASE_URL. Prints what changed and names variables only, never a
// password or a URL. Exits with a non-zero code and a message on stderr when a
// variable is missing, the owner lacks the right or the database fails.
//
// Run by plain `node` (type stripping): erasable syntax and relative imports
// with the `.ts` extension only.

import pg from "pg";

import { type ChatRoleChange, ensureChatRole } from "../src/lib/chat/role.ts";
import { readDatabaseUrl } from "../src/lib/db/config.ts";

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

const CHANGE_NAMES: Record<ChatRoleChange, string> = {
  created: "role created with its password and attributes",
  password: "password set",
  attributes: "attributes set",
  settings: "session defaults set",
  grants: "rights on the schemas chat and public set",
  "default-privileges": "default privileges on new views of chat set",
  membership: "membership of the owner granted, so it can cancel chat queries",
};

async function main(): Promise<void> {
  const owner = readDatabaseUrl("DATABASE_URL");
  if (!owner.ok) {
    fail(`Cannot set up the chat role: ${owner.problem}`);
  }
  const chat = readDatabaseUrl("CHAT_DATABASE_URL");
  if (!chat.ok) {
    fail(`Cannot set up the chat role: ${chat.problem}`);
  }

  const pool = new pg.Pool({ connectionString: owner.url, max: 1 });
  let outcome;
  try {
    outcome = await ensureChatRole(pool, chat.url);
  } catch (error) {
    await pool.end().catch(() => undefined);
    // A PostgreSQL message names objects and rights, never a password.
    fail(`Cannot set up the chat role: ${error instanceof Error ? error.message : String(error)}`);
  }
  await pool.end();

  if (outcome.changes.length === 0) {
    process.stdout.write("The chat role of CHAT_DATABASE_URL is already set up; nothing changed.\n");
  } else {
    process.stdout.write(
      "The chat role of CHAT_DATABASE_URL:\n" +
        outcome.changes.map((change) => `- ${CHANGE_NAMES[change]}\n`).join(""),
    );
  }
  for (const setting of outcome.skippedSettings) {
    process.stdout.write(
      `Warning: ${setting} was not set; only a superuser may set it for the chat role.\n`,
    );
  }
}

await main();
