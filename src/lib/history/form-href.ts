// The address a submit of the history filter form goes to. The "Operacja"
// field sends an area or a kind in one value (`area:<area>`, `kind:<kind>`),
// which this splits into separate `area` and `kind` parameters in the order of
// `historyHref` (`filters.ts`), so a submit gives the same address as a link
// with the same filters. It runs in the browser, so it imports nothing: the
// schema and Zod stay out of the client bundle. It does not validate the
// values; the page parses the address with `parseHistoryFilters`, which drops
// a malformed one, as it does for a typed address.

/** The parameters of a history address, in the order of `historyHref`. */
export const HISTORY_PARAM_ORDER = [
  "transaction",
  "area",
  "kind",
  "source",
  "batch",
  "subject",
  "from",
  "to",
  "page",
] as const;

/** The value of the "Operacja" field split into its parameter, if it has a prefix. */
function operationParam(value: string): [name: "area" | "kind", value: string] {
  if (value.startsWith("area:")) {
    return ["area", value.slice("area:".length)];
  }
  if (value.startsWith("kind:")) {
    return ["kind", value.slice("kind:".length)];
  }
  return ["kind", value];
}

/**
 * The history address for the fields of a submitted form: the set fields in
 * the canonical order, the operation split into area or kind, a kind before
 * an area dropped as `parseHistoryFilters` does, and no page.
 */
export function historyFormHref(fields: URLSearchParams): string {
  const values = new Map<string, string>();
  for (const [name, raw] of fields) {
    const value = raw.trim();
    if (value === "" || name === "page") {
      continue;
    }
    const [key, keyValue] = name === "kind" ? operationParam(value) : [name, value];
    if (keyValue !== "" && !values.has(key)) {
      values.set(key, keyValue);
    }
  }
  if (values.has("kind")) {
    values.delete("area");
  }
  const params = new URLSearchParams();
  for (const name of HISTORY_PARAM_ORDER) {
    const value = values.get(name);
    if (value !== undefined) {
      params.append(name, value);
    }
  }
  const query = params.toString();
  return query === "" ? "/history" : `/history?${query}`;
}
