import { describe, expect, it } from "vitest";

import { psuHeadersFrom } from "@/lib/banking/psu-headers";

function request(values: Record<string, string>): Headers {
  return new Headers(values);
}

describe("psuHeadersFrom", () => {
  const browser = request({
    "x-forwarded-for": "192.0.2.10, 198.51.100.1",
    "user-agent": "browser 1",
    "accept-language": "pl-PL",
    referer: "http://localhost:3000/bank-connections",
  });

  it("gives every required header from the request", () => {
    expect(
      psuHeadersFrom(browser, ["psu-ip-address", "psu-user-agent", "PSU-Accept-Language"]),
    ).toEqual({
      "psu-ip-address": "192.0.2.10",
      "psu-user-agent": "browser 1",
      "psu-accept-language": "pl-PL",
    });
  });

  it("takes the address without the IPv6 prefix of an IPv4 address", () => {
    expect(
      psuHeadersFrom(request({ "x-forwarded-for": "::ffff:127.0.0.1" }), ["psu-ip-address"]),
    ).toEqual({ "psu-ip-address": "127.0.0.1" });
    expect(psuHeadersFrom(request({ "x-forwarded-for": "::1" }), ["psu-ip-address"])).toEqual({
      "psu-ip-address": "::1",
    });
  });

  it("gives none when one required header cannot be known", () => {
    expect(psuHeadersFrom(browser, ["psu-ip-address", "psu-geo-location"])).toBeNull();
    expect(psuHeadersFrom(browser, ["psu-user-agent", "psu-accept-encoding"])).toBeNull();
    expect(psuHeadersFrom(request({ "user-agent": "browser 1" }), ["psu-ip-address"])).toBeNull();
    expect(psuHeadersFrom(browser, ["user-agent"])).toBeNull();
  });

  it("never copies a header outside the PSU headers, such as the cookie", () => {
    const signedIn = request({
      "user-agent": "browser 1",
      cookie: "session=made-up",
      authorization: "Bearer made-up",
    });
    expect(psuHeadersFrom(signedIn, ["psu-user-agent", "psu-cookie"])).toBeNull();
    expect(psuHeadersFrom(signedIn, ["psu-authorization"])).toBeNull();
    expect(psuHeadersFrom(signedIn, ["psu-user-agent"])).toEqual({ "psu-user-agent": "browser 1" });
  });

  it("gives an empty set when the bank requires none", () => {
    expect(psuHeadersFrom(browser, [])).toEqual({});
  });
});
