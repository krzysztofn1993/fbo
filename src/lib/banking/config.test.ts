import { describe, expect, it } from "vitest";

import { DEFAULT_ENABLE_BANKING_BASE_URL, readBankProviderConfig } from "@/lib/banking/config";

// Made-up values only.
const VALID = {
  ENABLE_BANKING_APP_ID: "0190a0b0-0000-7000-8000-000000000001",
  ENABLE_BANKING_KEY_FILE: "keys/app-1.pem",
  ENABLE_BANKING_REDIRECT_URL: "https://kasa-nostra.example.test/bank-connections/callback",
};

describe("readBankProviderConfig", () => {
  it("reads the configuration, with the API of Enable Banking by default", () => {
    expect(readBankProviderConfig(VALID)).toEqual({
      ok: true,
      config: {
        appId: VALID.ENABLE_BANKING_APP_ID,
        keyFile: VALID.ENABLE_BANKING_KEY_FILE,
        redirectUrl: VALID.ENABLE_BANKING_REDIRECT_URL,
        baseUrl: DEFAULT_ENABLE_BANKING_BASE_URL,
      },
    });
    expect(DEFAULT_ENABLE_BANKING_BASE_URL).toBe("https://api.enablebanking.com");
  });

  it("takes another API address and a return address on localhost over HTTP", () => {
    const result = readBankProviderConfig({
      ...VALID,
      ENABLE_BANKING_REDIRECT_URL: "http://localhost:3137/bank-connections/callback",
      ENABLE_BANKING_BASE_URL: "http://127.0.0.1:3190/api",
    });
    expect(result).toMatchObject({
      ok: true,
      config: {
        redirectUrl: "http://localhost:3137/bank-connections/callback",
        baseUrl: "http://127.0.0.1:3190/api",
      },
    });
  });

  it("names the missing variables, blank ones included, and not the optional one", () => {
    expect(readBankProviderConfig({})).toEqual({
      ok: false,
      missing: ["ENABLE_BANKING_APP_ID", "ENABLE_BANKING_KEY_FILE", "ENABLE_BANKING_REDIRECT_URL"],
      invalid: [],
    });
    expect(
      readBankProviderConfig({ ...VALID, ENABLE_BANKING_KEY_FILE: "  ", ENABLE_BANKING_BASE_URL: "" }),
    ).toEqual({ ok: false, missing: ["ENABLE_BANKING_KEY_FILE"], invalid: [] });
  });

  it("names the invalid variables and never their values", () => {
    const secretLooking = "https://user-1:secret-password-1@api.example.test";
    const result = readBankProviderConfig({
      ENABLE_BANKING_APP_ID: "not-a-uuid",
      ENABLE_BANKING_KEY_FILE: VALID.ENABLE_BANKING_KEY_FILE,
      ENABLE_BANKING_REDIRECT_URL: "https://kasa-nostra.example.test/other-path",
      ENABLE_BANKING_BASE_URL: secretLooking,
    });

    expect(result).toEqual({
      ok: false,
      missing: [],
      invalid: ["ENABLE_BANKING_APP_ID", "ENABLE_BANKING_REDIRECT_URL", "ENABLE_BANKING_BASE_URL"],
    });
    const serialized = JSON.stringify(result);
    for (const value of ["not-a-uuid", "secret-password-1", "other-path", "keys/app-1.pem"]) {
      expect(serialized).not.toContain(value);
    }
  });

  it("refuses a return address that is not HTTPS, outside localhost, or elsewhere than the callback", () => {
    for (const value of [
      "http://kasa-nostra.example.test/bank-connections/callback",
      "http://127.0.0.1:3137/bank-connections/callback",
      "https://kasa-nostra.example.test/bank-connections/callback?x=1",
      "https://kasa-nostra.example.test/bank-connections/callback#x",
      "https://user-1:pass-1@kasa-nostra.example.test/bank-connections/callback",
      "https://kasa-nostra.example.test/bank-connections/callback/",
      "ftp://kasa-nostra.example.test/bank-connections/callback",
      "kasa-nostra.example.test/bank-connections/callback",
    ]) {
      expect(
        readBankProviderConfig({ ...VALID, ENABLE_BANKING_REDIRECT_URL: value }),
        value,
      ).toEqual({ ok: false, missing: [], invalid: ["ENABLE_BANKING_REDIRECT_URL"] });
    }
  });

  it("refuses an API address with credentials, a query, a fragment, another scheme or HTTP elsewhere than this machine", () => {
    for (const value of [
      "http://api.example.test",
      "http://192.0.2.10:3190/api",
      "https://user-1:pass-1@api.example.test",
      "https://api.example.test/?x=1",
      "https://api.example.test/#x",
      "ftp://api.example.test",
      "api.example.test",
    ]) {
      expect(readBankProviderConfig({ ...VALID, ENABLE_BANKING_BASE_URL: value }), value).toEqual({
        ok: false,
        missing: [],
        invalid: ["ENABLE_BANKING_BASE_URL"],
      });
    }
  });

  it("accepts an HTTP API address on this machine, for a fake intermediary", () => {
    for (const value of ["http://localhost:3190", "http://127.0.0.1:3190/api", "http://[::1]:3190"]) {
      expect(readBankProviderConfig({ ...VALID, ENABLE_BANKING_BASE_URL: value }).ok, value).toBe(true);
    }
  });
});
