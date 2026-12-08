// The headers that tell the bank the user is present (PSU headers), for a
// download the user started with "Pobierz teraz". The intermediary takes all
// the headers the bank requires or none: a download with only some of them
// may be refused, while one with none counts as a download in the background
// (limited to a few a day). So either every required header is known, or none
// is sent.
//
// Each comes from the request of the user: `psu-ip-address` from the first
// address of `x-forwarded-for` (which the server fills with the address of
// the connection when no proxy did), without the `::ffff:` of an IPv4 address
// in IPv6 form; `psu-geo-location` from nowhere; any other `psu-<name>` from
// the header `<name>` (`psu-user-agent` from `user-agent`, `psu-accept-language`
// from `accept-language`...). Their values are never logged.
//
// Imports nothing, so the unit tests and the Server Action load it alike.

/** The headers of a request, as `headers()` of Next or `Headers` give them. */
export type RequestHeaders = { get(name: string): string | null };

const PSU_PREFIX = "psu-";

/** The address of the user: the first of `x-forwarded-for`, without `::ffff:`. */
function clientAddress(headers: RequestHeaders): string | null {
  const first = headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  const address = first.toLowerCase().startsWith("::ffff:") ? first.slice("::ffff:".length) : first;
  return address === "" ? null : address;
}

/** The value of the required header `name` from the request, or null when it cannot be known. */
function psuHeaderValue(name: string, headers: RequestHeaders): string | null {
  if (name === "psu-ip-address") {
    return clientAddress(headers);
  }
  if (!name.startsWith(PSU_PREFIX) || name === "psu-geo-location") {
    return null;
  }
  const value = headers.get(name.slice(PSU_PREFIX.length))?.trim() ?? "";
  return value === "" ? null : value;
}

/**
 * Every header of `required` (names in lower case, as the list of banks gives
 * them) with its value from the request `headers`, or null when any of them
 * cannot be known, in which case none is sent. A bank that requires none
 * gets an empty set.
 */
export function psuHeadersFrom(
  headers: RequestHeaders,
  required: readonly string[],
): Record<string, string> | null {
  const result: Record<string, string> = {};
  for (const raw of required) {
    const name = raw.trim().toLowerCase();
    const value = psuHeaderValue(name, headers);
    if (value === null) {
      return null;
    }
    result[name] = value;
  }
  return result;
}
