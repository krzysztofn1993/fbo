// A computed column of a subquery, qualified with the subquery's alias.
// Drizzle writes such a column bare, which would turn ambiguous as soon as a
// joined table had a column of the same name.
//
// Imports only packages, so any query module can use it.

import { type SQL, sql } from "drizzle-orm";

export function subqueryColumn<T>(
  subquery: { _: { alias: string } },
  column: SQL.Aliased<T>,
): SQL<T> {
  return sql<T>`${sql.identifier(subquery._.alias)}.${sql.identifier(column.fieldAlias)}`;
}
