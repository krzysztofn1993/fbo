// The login role of the chat: the only role that runs the model's SQL. It may
// read the views of the schema `chat` and nothing else, so it is the boundary
// that keeps the chat read-only; the runner (`sql-runner.ts`) only limits harm
// and cost. This is the one place that grants rights to it.
//
// `ensureChatRole` creates or updates the role named in `CHAT_DATABASE_URL`
// through the owner connection of `DATABASE_URL`, after `npm run db:migrate`
// has created the views, and changes nothing when everything is already in
// place. Roles belong to the whole PostgreSQL cluster and the grants to one
// database, so several databases (and several processes at once) share one
// role: a race of two runs ends in a retry, never in a failure. Messages name
// variables and rights, never a password or a URL, and the statements carry
// the password only as its SCRAM-SHA-256 verifier (`scramVerifier`), so the
// server's log of a failed statement and `pg_stat_activity` never hold it.
//
// Loaded by a plain `node` script and the test setups, so it imports only
// packages and relative `.ts` paths.

import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";

import pg from "pg";
import { z } from "zod";

/** The name of the chat role: plain lower-case letters, digits and underscores. */
const ROLE_NAME = /^[a-z_][a-z0-9_]*$/;

/** The attributes of the role, as `pg_roles` shows them. */
const ROLE_ATTRIBUTES = {
  rolcanlogin: true,
  rolsuper: false,
  rolcreatedb: false,
  rolcreaterole: false,
  rolbypassrls: false,
  rolreplication: false,
  rolconnlimit: 3,
} as const;

/** Session defaults of the role (`ALTER ROLE … SET`), in the form `pg_roles.rolconfig` keeps. */
export const CHAT_ROLE_SETTINGS: readonly (readonly [name: string, value: string])[] = [
  ["default_transaction_read_only", "on"],
  ["statement_timeout", "5s"],
  ["idle_in_transaction_session_timeout", "10s"],
  ["work_mem", "16MB"],
  ["temp_file_limit", "64MB"],
];

/** A refusal of `ensureChatRole`: names variables and rights only. */
export class ChatRoleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChatRoleError";
  }
}

const CredentialsSchema = z.object({
  role: z.string().regex(ROLE_NAME, {
    error: "CHAT_DATABASE_URL must name a user of lower-case letters, digits and underscores.",
  }),
  password: z.string().min(1, { error: "CHAT_DATABASE_URL must give a password." }),
});

export type ChatRoleCredentials = z.infer<typeof CredentialsSchema>;

/** The role name and password of a chat database URL; throws `ChatRoleError` without the values. */
export function chatRoleCredentials(chatUrl: string): ChatRoleCredentials {
  let url: URL;
  try {
    url = new URL(chatUrl);
  } catch {
    throw new ChatRoleError("CHAT_DATABASE_URL is not a valid URL.");
  }
  let candidate: { role: string; password: string };
  try {
    candidate = {
      role: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
    };
  } catch {
    throw new ChatRoleError("CHAT_DATABASE_URL has a user or password that is not URL-encoded.");
  }
  const result = CredentialsSchema.safeParse(candidate);
  if (!result.success) {
    throw new ChatRoleError(result.error.issues[0].message);
  }
  return result.data;
}

/** What a run of `ensureChatRole` changed; empty when everything was in place. */
export type ChatRoleChange =
  | "created"
  | "password"
  | "attributes"
  | "settings"
  | "grants"
  | "default-privileges"
  | "membership";

export type ChatRoleOutcome = {
  changes: ChatRoleChange[];
  /**
   * Settings the owner may not set (a superuser setting, for an owner that is
   * no superuser and has no `SET` right on it), left as they are.
   */
  skippedSettings: string[];
};

type Owner = { name: string; super: boolean; createRole: boolean; createDb: boolean };

type RoleState = {
  attributes: Record<keyof typeof ROLE_ATTRIBUTES, boolean | number>;
  settings: string[];
  grants: { chatUsage: boolean; chatViews: string[]; publicTables: string[]; createOn: string[] };
  defaultPrivileges: string | null;
  membership: boolean;
};

const quote = pg.escapeIdentifier;

/** The PostgreSQL error code of `error`, if it has one. */
function errorCode(error: unknown): string | undefined {
  return error instanceof pg.DatabaseError ? error.code : undefined;
}

/** Errors that another run of this function at the same time can cause; the run is repeated. */
function isRace(error: unknown): boolean {
  const code = errorCode(error);
  return (
    code === "42710" || // duplicate_object: the role was created meanwhile
    code === "23505" || // unique_violation on the role's catalog row
    code === "40001" ||
    code === "40P01" ||
    (code === "XX000" && error instanceof Error && error.message.includes("concurrently"))
  );
}

async function readOwner(client: pg.PoolClient): Promise<Owner> {
  const { rows } = await client.query<Owner>(
    `SELECT rolname AS name, rolsuper AS super, rolcreaterole AS "createRole",
       rolcreatedb AS "createDb"
     FROM pg_roles WHERE rolname = current_user`,
  );
  return rows[0];
}

/** The state of `role` in this database, or null when the role does not exist. */
async function readRoleState(client: pg.PoolClient, role: string): Promise<RoleState | null> {
  const { rows } = await client.query<{
    attributes: RoleState["attributes"];
    settings: string[];
    chat_usage: boolean;
    chat_views: string[];
    public_tables: string[];
    create_on: string[];
    default_privileges: string | null;
    membership: boolean;
  }>(
    `SELECT
       json_build_object(
         'rolcanlogin', r.rolcanlogin, 'rolsuper', r.rolsuper, 'rolcreatedb', r.rolcreatedb,
         'rolcreaterole', r.rolcreaterole, 'rolbypassrls', r.rolbypassrls,
         'rolreplication', r.rolreplication, 'rolconnlimit', r.rolconnlimit
       ) AS attributes,
       ARRAY(SELECT setting FROM unnest(coalesce(r.rolconfig, '{}')) AS setting ORDER BY setting)
         AS settings,
       coalesce(
         (SELECT has_schema_privilege(r.oid, n.oid, 'USAGE') FROM pg_namespace n
          WHERE n.nspname = 'chat'),
         false
       ) AS chat_usage,
       ARRAY(
         SELECT c.relname::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'chat' AND has_table_privilege(r.oid, c.oid, 'SELECT')
         ORDER BY c.relname
       ) AS chat_views,
       ARRAY(
         SELECT c.relname::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
           AND has_table_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
         ORDER BY c.relname
       ) AS public_tables,
       ARRAY(
         SELECT n.nspname::text FROM pg_namespace n
         WHERE n.nspname IN ('public', 'chat') AND has_schema_privilege(r.oid, n.oid, 'CREATE')
         ORDER BY n.nspname
       ) AS create_on,
       (SELECT d.defaclacl::text FROM pg_default_acl d
          JOIN pg_namespace n ON n.oid = d.defaclnamespace
        WHERE n.nspname = 'chat' AND d.defaclobjtype = 'r'
          AND d.defaclrole = (SELECT oid FROM pg_roles WHERE rolname = current_user)
       ) AS default_privileges,
       pg_has_role(current_user, r.oid, 'USAGE') AS membership
     FROM pg_roles r WHERE r.rolname = $1::name`,
    [role],
  );
  const row = rows[0];
  if (row === undefined) {
    return null;
  }
  return {
    attributes: row.attributes,
    settings: row.settings,
    grants: {
      chatUsage: row.chat_usage,
      chatViews: row.chat_views,
      publicTables: row.public_tables,
      createOn: row.create_on,
    },
    defaultPrivileges: row.default_privileges,
    membership: row.membership,
  };
}

function attributesInPlace(state: RoleState): boolean {
  return Object.entries(ROLE_ATTRIBUTES).every(
    ([name, value]) => state.attributes[name as keyof typeof ROLE_ATTRIBUTES] === value,
  );
}

/**
 * The attribute clause an owner may give: a superuser all of them; an owner
 * with `CREATEROLE` only those PostgreSQL lets it change (naming `SUPERUSER`,
 * `REPLICATION` or `BYPASSRLS` at all needs a superuser, `CREATEDB` needs it
 * on the owner).
 */
function attributeClause(owner: Owner): string {
  const clauses = ["LOGIN"];
  if (owner.super) {
    clauses.push("NOSUPERUSER", "NOREPLICATION", "NOBYPASSRLS");
  }
  if (owner.super || owner.createDb) {
    clauses.push("NOCREATEDB");
  }
  clauses.push("NOCREATEROLE", `CONNECTION LIMIT ${ROLE_ATTRIBUTES.rolconnlimit}`);
  return clauses.join(" ");
}

/**
 * The password as PostgreSQL normalizes it before hashing (SASLprep, RFC 4013):
 * non-ASCII spaces become a space, characters mapped to nothing go, then NFKC.
 * The same steps as the `pg` client, so the role signs in from the app.
 */
function saslprep(password: string): string {
  const mappedToNothing = /[\u00AD\u034F\u1806\u180B\u180C\u180D\u200C\u200D\u2060\uFE00-\uFE0F\uFEFF]/g;
  return password
    .replace(/[\u00A0\u1680\u2000-\u200B\u202F\u205F\u3000]/g, " ")
    .replace(mappedToNothing, "")
    .normalize("NFKC");
}

/** The number of iterations of a verifier, PostgreSQL's default. */
const SCRAM_ITERATIONS = 4096;

/**
 * The SCRAM-SHA-256 verifier of `password` in the form PostgreSQL stores
 * (`SCRAM-SHA-256$<iterations>:<salt>$<StoredKey>:<ServerKey>`, RFC 5802),
 * which `PASSWORD` accepts as is, so the password itself never reaches the
 * server. The salt is random unless given (tests).
 */
export function scramVerifier(password: string, salt: Buffer = randomBytes(16)): string {
  const salted = pbkdf2Sync(saslprep(password), salt, SCRAM_ITERATIONS, 32, "sha256");
  const clientKey = createHmac("sha256", salted).update("Client Key").digest();
  const storedKey = createHash("sha256").update(clientKey).digest();
  const serverKey = createHmac("sha256", salted).update("Server Key").digest();
  return (
    `SCRAM-SHA-256$${SCRAM_ITERATIONS}:${salt.toString("base64")}` +
    `$${storedKey.toString("base64")}:${serverKey.toString("base64")}`
  );
}

/** Whether the role can sign in with the password of `chatUrl`. */
async function canSignIn(chatUrl: string): Promise<boolean> {
  const client = new pg.Client({ connectionString: chatUrl, connectionTimeoutMillis: 5_000 });
  try {
    await client.connect();
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** Settings the owner may set on the role: all for a superuser, else those it has a right to. */
async function settableSettings(client: pg.PoolClient, owner: Owner): Promise<Set<string>> {
  const names = CHAT_ROLE_SETTINGS.map(([name]) => name);
  if (owner.super) {
    return new Set(names);
  }
  const { rows } = await client.query<{ name: string }>(
    `SELECT s.name FROM pg_settings s
     WHERE s.name = ANY($1::text[])
       AND (s.context <> 'superuser' OR has_parameter_privilege(s.name, 'SET'))`,
    [names],
  );
  return new Set(rows.map((row) => row.name));
}

async function ensureOnce(
  client: pg.PoolClient,
  chatUrl: string,
  { role, password }: ChatRoleCredentials,
): Promise<ChatRoleOutcome> {
  const owner = await readOwner(client);
  if (!owner.super && !owner.createRole) {
    throw new ChatRoleError(
      "The role of DATABASE_URL needs the SUPERUSER or CREATEROLE attribute to create the role of CHAT_DATABASE_URL.",
    );
  }
  if (owner.name === role) {
    throw new ChatRoleError("CHAT_DATABASE_URL must name another role than DATABASE_URL.");
  }
  const schema = await client.query("SELECT 1 FROM pg_namespace WHERE nspname = 'chat'");
  if (schema.rowCount === 0) {
    throw new ChatRoleError(
      "The database of DATABASE_URL has no schema chat; run `npm run db:migrate` first.",
    );
  }

  const before = await readRoleState(client, role);
  if (before?.attributes.rolsuper === true) {
    throw new ChatRoleError("The role of CHAT_DATABASE_URL is a superuser; name another role.");
  }
  // In PostgreSQL 16 and later an owner with CREATEROLE manages only the roles
  // it created or holds ADMIN OPTION on; refused here, before any change.
  if (before !== null && !owner.super) {
    const admin = await client.query<{ admin: boolean }>(
      "SELECT pg_has_role(current_user, $1::name, 'MEMBER WITH ADMIN OPTION') AS admin",
      [role],
    );
    if (!admin.rows[0].admin) {
      throw new ChatRoleError(
        `The role ${role} of CHAT_DATABASE_URL exists and the role of DATABASE_URL may not manage it:` +
          ` drop it as a superuser (DROP ROLE ${quote(role)}) or, as a superuser, grant the role of` +
          ` DATABASE_URL ADMIN OPTION on it (GRANT ${quote(role)} TO ${quote(owner.name)} WITH ADMIN OPTION),` +
          " then run npm run db:chat-role again.",
      );
    }
  }

  const changes: ChatRoleChange[] = [];
  const name = quote(role);
  if (before === null) {
    await client.query(
      `CREATE ROLE ${name} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION` +
        ` CONNECTION LIMIT ${ROLE_ATTRIBUTES.rolconnlimit} PASSWORD ${pg.escapeLiteral(scramVerifier(password))}`,
    );
    changes.push("created");
  } else {
    if (!attributesInPlace(before)) {
      await client.query(`ALTER ROLE ${name} ${attributeClause(owner)}`);
    }
    if (!(await canSignIn(chatUrl))) {
      await client.query(`ALTER ROLE ${name} PASSWORD ${pg.escapeLiteral(scramVerifier(password))}`);
      changes.push("password");
    }
  }

  const settable = await settableSettings(client, owner);
  const skippedSettings: string[] = [];
  const current = new Set(before?.settings ?? []);
  for (const [setting, value] of CHAT_ROLE_SETTINGS) {
    if (current.has(`${setting}=${value}`)) {
      continue;
    }
    if (!settable.has(setting)) {
      skippedSettings.push(setting);
      continue;
    }
    await client.query(`ALTER ROLE ${name} SET ${setting} = ${pg.escapeLiteral(value)}`);
  }

  // Written down as intent: the role never had these.
  await client.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${name}`);
  await client.query(`REVOKE CREATE ON SCHEMA public FROM ${name}`);
  await client.query(`GRANT USAGE ON SCHEMA chat TO ${name}`);
  await client.query(`GRANT SELECT ON ALL TABLES IN SCHEMA chat TO ${name}`);
  // Views the owner creates in `chat` later, such as a view recreated by a migration.
  await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA chat GRANT SELECT ON TABLES TO ${name}`);

  // So the owner pool may cancel the role's queries (`pg_cancel_backend`); a superuser may anyway.
  const membership = await client.query<{ member: boolean }>(
    "SELECT pg_has_role(current_user, $1::name, 'USAGE') AS member",
    [role],
  );
  if (!membership.rows[0].member) {
    await client.query(`GRANT ${name} TO ${quote(owner.name)} WITH INHERIT TRUE`);
  }

  const after = await readRoleState(client, role);
  if (after === null) {
    throw new ChatRoleError("The role of CHAT_DATABASE_URL disappeared while it was set up.");
  }
  if (!attributesInPlace(after)) {
    throw new ChatRoleError(
      "The role of CHAT_DATABASE_URL keeps attributes the role of DATABASE_URL may not remove; a superuser must set it up.",
    );
  }
  // A new role is compared with one that has nothing, so the report names its grants too.
  const baseline: RoleState = before ?? {
    attributes: after.attributes,
    settings: [],
    grants: { chatUsage: false, chatViews: [], publicTables: [], createOn: [] },
    defaultPrivileges: null,
    membership: owner.super,
  };
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (!same(baseline.attributes, after.attributes)) changes.push("attributes");
  if (!same(baseline.settings, after.settings)) changes.push("settings");
  if (!same(baseline.grants, after.grants)) changes.push("grants");
  if (!same(baseline.defaultPrivileges, after.defaultPrivileges)) {
    changes.push("default-privileges");
  }
  if (baseline.membership !== after.membership) changes.push("membership");
  return { changes, skippedSettings };
}

const ATTEMPTS = 5;

/**
 * Creates or updates the chat role named in `chatUrl` through `ownerPool`
 * (the owner of the schema `chat`), with its attributes, session defaults,
 * grants on the views of `chat` and default privileges, and the membership
 * the owner needs to cancel its queries. Idempotent: a second run reports no
 * change. Throws `ChatRoleError` when the owner lacks the right or the URL
 * names an unusable role.
 */
export async function ensureChatRole(ownerPool: pg.Pool, chatUrl: string): Promise<ChatRoleOutcome> {
  const credentials = chatRoleCredentials(chatUrl);
  const client = await ownerPool.connect();
  try {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await ensureOnce(client, chatUrl, credentials);
      } catch (error) {
        if (attempt >= ATTEMPTS || !isRace(error)) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
      }
    }
  } finally {
    client.release();
  }
}
