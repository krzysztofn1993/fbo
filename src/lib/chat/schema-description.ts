// The description of the views of the schema `chat` that the model reads in
// its system prompt, made from their `COMMENT ON` texts, so the migration that
// creates the views is the one source of what the model is told about them.
// Read through the chat role, as the model's queries are, and kept per pool
// (one per process) once read.
//
// Takes its pool as a parameter and imports only packages and relative `.ts`
// paths, so tests and scripts load it directly.

import type pg from "pg";

type ColumnRow = {
  view: string;
  view_comment: string | null;
  column: string;
  data_type: string;
  column_comment: string | null;
};

/** The views and columns of `chat` with their comments and types, in a fixed order. */
async function readDescription(chatPool: pg.Pool): Promise<string> {
  const schema = await chatPool.query<{ comment: string | null }>(
    "SELECT obj_description(n.oid, 'pg_namespace') AS comment FROM pg_namespace n WHERE n.nspname = 'chat'",
  );
  const { rows } = await chatPool.query<ColumnRow>(
    `SELECT c.relname::text AS view, obj_description(c.oid, 'pg_class') AS view_comment,
       a.attname::text AS column, format_type(a.atttypid, a.atttypmod) AS data_type,
       col_description(c.oid, a.attnum) AS column_comment
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
     WHERE n.nspname = 'chat' AND c.relkind = 'v'
     ORDER BY c.relname, a.attnum`,
  );
  if (rows.length === 0) {
    throw new Error("The chat role sees no views in the schema chat.");
  }

  const lines: string[] = [];
  const schemaComment = schema.rows[0]?.comment;
  if (schemaComment) {
    lines.push(schemaComment, "");
  }
  let current: string | undefined;
  for (const row of rows) {
    if (row.view !== current) {
      if (current !== undefined) {
        lines.push("");
      }
      current = row.view;
      lines.push(`chat.${row.view}: ${row.view_comment ?? ""}`.trimEnd());
    }
    const comment = row.column_comment === null ? "" : ` ${row.column_comment}`;
    lines.push(`- ${row.column} (${row.data_type}):${comment}`);
  }
  return lines.join("\n");
}

const descriptions = new WeakMap<pg.Pool, Promise<string>>();

/**
 * The views of the schema `chat`, each with its comment and its columns with
 * their types and comments, as plain text for the system prompt. Read once
 * per pool; a failure is thrown and not kept.
 */
export function describeChatSchema(chatPool: pg.Pool): Promise<string> {
  const cached = descriptions.get(chatPool);
  if (cached !== undefined) {
    return cached;
  }
  const description = readDescription(chatPool);
  descriptions.set(chatPool, description);
  description.catch(() => {
    if (descriptions.get(chatPool) === description) {
      descriptions.delete(chatPool);
    }
  });
  return description;
}
