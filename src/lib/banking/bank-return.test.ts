import { describe, expect, it } from "vitest";

import { bankAuthorizeHref, readBankReturn } from "@/lib/banking/bank-return";

const STATE = "A".repeat(42) + "_";

function read(search: string) {
  return readBankReturn(new URLSearchParams(search));
}

describe("readBankReturn", () => {
  it("reads a code and the state, and drops any other parameter", () => {
    expect(read(`code=abc-123&state=${STATE}&extra=1`)).toEqual({
      kind: "code",
      code: "abc-123",
      state: STATE,
    });
  });

  it("reads an error of the bank, which wins over a code", () => {
    expect(read(`error=access_denied&state=${STATE}`)).toEqual({
      kind: "error",
      error: "access_denied",
    });
    expect(read(`error=access_denied&code=abc&state=${STATE}`)).toMatchObject({ kind: "error" });
  });

  it("refuses missing, repeated and malformed parameters", () => {
    for (const search of [
      "",
      "code=abc",
      `state=${STATE}`,
      `code=abc&code=def&state=${STATE}`,
      `code=abc&state=${STATE}&state=${STATE}`,
      "code=abc&state=short",
      `code=a b&state=${STATE}`,
      `code=${"x".repeat(2049)}&state=${STATE}`,
      "error=",
      "error=a<b",
      "error=x&error=y",
    ]) {
      expect(read(search), search).toEqual({ kind: "invalid" });
    }
  });
});

describe("bankAuthorizeHref", () => {
  it("passes on the code and the state, or the error, and nothing else", () => {
    expect(bankAuthorizeHref({ kind: "code", code: "abc/=", state: STATE })).toBe(
      `/bank-connections/authorize?code=abc%2F%3D&state=${STATE}`,
    );
    expect(bankAuthorizeHref({ kind: "error", error: "access_denied" })).toBe(
      "/bank-connections/authorize?error=access_denied",
    );
    expect(bankAuthorizeHref({ kind: "invalid" })).toBe(
      "/bank-connections/authorize?error=invalid_request",
    );
  });
});
