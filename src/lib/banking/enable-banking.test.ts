import { generateKeyPairSync, type KeyObject, verify } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { BankProviderConfig } from "@/lib/banking/config";
import { createEnableBankingClient, createApplicationJwt } from "@/lib/banking/enable-banking";
import { longestConsentValidUntil, MAX_TRANSACTION_PAGES } from "@/lib/banking/provider";
import { BankProviderConfigError, BankProviderError } from "@/lib/banking/provider-errors";

// The client on a fetch the test answers: every request is recorded, every
// response comes from a queue. Made-up data only.

const APP_ID = "0190a0b0-0000-7000-8000-000000000001";
const NOW = Date.parse("2026-03-01T10:00:00Z");

let dir: string;
let config: BankProviderConfig;
let publicKey: KeyObject;

beforeAll(() => {
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  publicKey = pair.publicKey;
  dir = mkdtempSync(join(tmpdir(), "kasa-nostra-enable-banking-"));
  const keyFile = join(dir, "app.pem");
  writeFileSync(keyFile, pair.privateKey.export({ type: "pkcs8", format: "pem" }));
  config = {
    appId: APP_ID,
    keyFile,
    redirectUrl: "https://kasa-nostra.example.test/bank-connections/callback",
    baseUrl: "https://api.example.test/v1/",
  };
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

type Recorded = { method: string; url: URL; headers: Record<string, string>; body: unknown };
type Reply = { status?: number; body?: unknown; raw?: string; headers?: Record<string, string> } | Error;

/** A client whose fetch answers with `replies` in order and records the requests. */
function clientWith(replies: Reply[], options: { now?: () => number } = {}) {
  const requests: Recorded[] = [];
  const sleeps: number[] = [];
  const fetchFn = async (input: string | URL | Request, init?: RequestInit) => {
    requests.push({
      method: init?.method ?? "GET",
      url: new URL(String(input)),
      headers: { ...(init?.headers as Record<string, string>) },
      body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
    });
    const reply = replies.shift();
    if (reply === undefined) {
      throw new Error("no reply left");
    }
    if (reply instanceof Error) {
      throw reply;
    }
    return new Response(reply.raw ?? JSON.stringify(reply.body ?? {}), {
      status: reply.status ?? 200,
      headers: reply.headers,
    });
  };
  const client = createEnableBankingClient(config, {
    fetch: fetchFn as typeof fetch,
    now: options.now ?? (() => NOW),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { client, requests, sleeps };
}

async function rejection(promise: Promise<unknown>): Promise<BankProviderError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(BankProviderError);
    return error as BankProviderError;
  }
  throw new Error("expected a rejection");
}

function decodePart(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
}

const apiTransaction = (fields: Record<string, unknown> = {}) => ({
  entry_reference: "fake-entry-1",
  transaction_amount: { currency: "PLN", amount: "10.00" },
  credit_debit_indicator: "DBIT",
  status: "BOOK",
  booking_date: "2025-03-03",
  ...fields,
});

describe("the token of the application", () => {
  it("is a JWT signed with RS256, with the ID of the application and claims valid for 300 seconds", async () => {
    const { client, requests } = clientWith([{ body: { aspsps: [] } }]);
    await client.listBanks("PL");

    const authorization = requests[0].headers.authorization;
    expect(authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    const [header, payload, signature] = authorization.slice("Bearer ".length).split(".");
    expect(decodePart(header)).toEqual({ typ: "JWT", alg: "RS256", kid: APP_ID });
    const iat = Math.floor(NOW / 1000);
    expect(decodePart(payload)).toEqual({
      iss: "enablebanking.com",
      aud: "api.enablebanking.com",
      iat,
      exp: iat + 300,
    });
    expect(
      verify(
        "RSA-SHA256",
        Buffer.from(`${header}.${payload}`),
        publicKey,
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);
  });

  it("is made anew for every attempt", async () => {
    let now = NOW;
    const { client, requests } = clientWith(
      [{ status: 503 }, { body: { aspsps: [] } }],
      { now: () => (now += 60_000) },
    );
    await client.listBanks("PL");

    const tokens = requests.map((request) => request.headers.authorization);
    expect(tokens).toHaveLength(2);
    expect(tokens[0]).not.toBe(tokens[1]);
  });

  it("is refused with the name of the variable when the key file cannot be read", () => {
    const missing = join(dir, "missing-key.pem");
    let error: unknown;
    try {
      createEnableBankingClient({ ...config, keyFile: missing });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(BankProviderConfigError);
    expect(error).toMatchObject({ variable: "ENABLE_BANKING_KEY_FILE" });
    expect(String((error as Error).message)).not.toContain(missing);
  });

  it("is valid for 300 seconds from the time it is made", () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const token = createApplicationJwt({ appId: APP_ID, privateKey, nowSeconds: 1_000 });
    expect(decodePart(token.split(".")[1])).toMatchObject({ iat: 1_000, exp: 1_300 });
  });
});

describe("the list of banks", () => {
  it("reads the longest consent in seconds and the required headers, under the path of the base URL", async () => {
    const { client, requests } = clientWith([
      {
        body: {
          aspsps: [
            {
              name: "bank 1",
              country: "PL",
              maximum_consent_validity: 15_552_000,
              required_psu_headers: ["psu-ip-address", "psu-user-agent"],
              psu_types: ["personal", "business", "other"],
              beta: false,
              logo: "https://example.test/logo.png",
            },
            { name: "bank 2", country: "PL", maximum_consent_validity: 7_776_000 },
          ],
        },
      },
    ]);

    const banks = await client.listBanks("PL");
    expect(requests[0].url.toString()).toBe("https://api.example.test/v1/aspsps?country=PL");
    expect(banks).toEqual([
      {
        name: "bank 1",
        country: "PL",
        maximumConsentValiditySeconds: 15_552_000,
        requiredPsuHeaders: ["psu-ip-address", "psu-user-agent"],
        psuTypes: ["personal", "business"],
        beta: false,
      },
      {
        name: "bank 2",
        country: "PL",
        maximumConsentValiditySeconds: 7_776_000,
        requiredPsuHeaders: [],
        psuTypes: [],
        beta: false,
      },
    ]);
    // The API gives `maximum_consent_validity` in seconds: 15 552 000 s is 180 days.
    expect(longestConsentValidUntil(new Date(NOW), banks[0].maximumConsentValiditySeconds)).toEqual(
      new Date(NOW + 180 * 24 * 60 * 60 * 1000),
    );
  });
});

describe("the sign-in and the session", () => {
  it("starts a sign-in for a private user with the longest consent asked for", async () => {
    const { client, requests } = clientWith([
      { body: { url: "https://bank.example.test/auth/1", authorization_id: "x", psu_id_hash: "y" } },
    ]);

    const result = await client.startAuthorization({
      bank: { name: "bank 1", country: "PL" },
      validUntil: "2026-08-28T10:00:00.000Z",
      state: "state-1",
      redirectUrl: config.redirectUrl,
    });
    expect(result).toEqual({ url: "https://bank.example.test/auth/1" });
    expect(requests[0]).toMatchObject({
      method: "POST",
      body: {
        access: { valid_until: "2026-08-28T10:00:00.000Z" },
        aspsp: { name: "bank 1", country: "PL" },
        state: "state-1",
        redirect_url: config.redirectUrl,
        psu_type: "personal",
      },
    });
    expect(requests[0].headers["content-type"]).toBe("application/json");
  });

  it("refuses an address of a bank over HTTP outside the own machine", async () => {
    const { client } = clientWith([{ body: { url: "http://bank.example.test/auth/1" } }]);
    const error = await rejection(
      client.startAuthorization({
        bank: { name: "bank 1", country: "PL" },
        validUntil: "2026-08-28T10:00:00.000Z",
        state: "state-1",
        redirectUrl: config.redirectUrl,
      }),
    );
    expect(error).toMatchObject({ kind: "invalid_response", fieldPaths: ["url"] });
  });

  it("maps the accounts of a new session, with their usage and number", async () => {
    const { client } = clientWith([
      {
        body: {
          session_id: "session-1",
          aspsp: { name: "bank 1", country: "PL" },
          psu_type: "personal",
          access: { valid_until: "2026-08-28T10:00:00.000000+00:00" },
          accounts: [
            {
              uid: "uid-1",
              identification_hash: "hash-1",
              name: "konto 1",
              account_id: { iban: "TEST00000001" },
              currency: "PLN",
              usage: "PRIV",
              cash_account_type: "CACC",
            },
            {
              uid: null,
              identification_hash: "hash-2",
              account_id: { other: { identification: "TEST00000002", scheme_name: "BBAN" } },
              currency: "EUR",
              usage: "ORGA",
            },
            { identification_hash: "hash-3", currency: "PLN" },
          ],
        },
      },
    ]);

    expect(await client.createSession("code-1")).toEqual({
      sessionId: "session-1",
      bank: { name: "bank 1", country: "PL" },
      psuType: "personal",
      validUntil: "2026-08-28T10:00:00.000000+00:00",
      accounts: [
        {
          uid: "uid-1",
          identificationHash: "hash-1",
          name: "konto 1",
          accountNumber: "TEST00000001",
          currency: "PLN",
          usage: "private",
        },
        {
          uid: null,
          identificationHash: "hash-2",
          name: null,
          accountNumber: "TEST00000002",
          currency: "EUR",
          usage: "business",
        },
        {
          uid: null,
          identificationHash: "hash-3",
          name: null,
          accountNumber: null,
          currency: "PLN",
          usage: "unknown",
        },
      ],
    });
  });

  it("reads a session and deletes it", async () => {
    const { client, requests } = clientWith([
      {
        body: {
          status: "AUTHORIZED",
          accounts: ["uid-1"],
          accounts_data: [{ uid: "uid-1", identification_hash: "hash-1" }],
          aspsp: { name: "bank 1", country: "PL" },
          psu_type: "personal",
          access: { valid_until: "2026-08-28T10:00:00Z" },
        },
      },
      { raw: "" },
    ]);

    expect(await client.getSession("session/1")).toEqual({
      status: "AUTHORIZED",
      bank: { name: "bank 1", country: "PL" },
      psuType: "personal",
      validUntil: "2026-08-28T10:00:00Z",
      accounts: [{ uid: "uid-1", identificationHash: "hash-1" }],
    });
    await client.deleteSession("session/1");
    expect(requests.map((request) => `${request.method} ${request.url.pathname}`)).toEqual([
      "GET /v1/sessions/session%2F1",
      "DELETE /v1/sessions/session%2F1",
    ]);
  });
});

describe("the transactions of an account", () => {
  it("fetches every page of booked transactions and passes the headers about the user present as they are", async () => {
    const psuHeaders = { "psu-ip-address": "192.0.2.10", "psu-user-agent": "Browser 1" };
    const { client, requests } = clientWith([
      { body: { transactions: [apiTransaction()], continuation_key: "key-1" } },
      {
        body: {
          transactions: [
            apiTransaction({
              entry_reference: "fake-entry-2",
              credit_debit_indicator: "CRDT",
              remittance_information: ["wpływ 1"],
              debtor: { name: "nadawca 1", postal_address: {} },
              creditor: null,
              merchant_category_code: "5411",
            }),
          ],
          continuation_key: null,
        },
      },
    ]);

    const transactions = await client.listTransactions("uid 1", {
      dateFrom: "2025-03-01",
      dateTo: "2025-03-31",
      psuHeaders,
    });
    expect(transactions).toEqual([
      {
        entryReference: "fake-entry-1",
        amount: { currency: "PLN", amount: "10.00" },
        creditDebit: "DBIT",
        status: "BOOK",
        bookingDate: "2025-03-03",
        valueDate: null,
        transactionDate: null,
        remittanceInformation: [],
        creditorName: null,
        debtorName: null,
        referenceNumber: null,
        merchantCategoryCode: null,
      },
      expect.objectContaining({
        entryReference: "fake-entry-2",
        creditDebit: "CRDT",
        remittanceInformation: ["wpływ 1"],
        debtorName: "nadawca 1",
        merchantCategoryCode: "5411",
      }),
    ]);
    expect(requests.map((request) => request.url.pathname)).toEqual([
      "/v1/accounts/uid%201/transactions",
      "/v1/accounts/uid%201/transactions",
    ]);
    expect(Object.fromEntries(requests[0].url.searchParams)).toEqual({
      date_from: "2025-03-01",
      date_to: "2025-03-31",
      transaction_status: "BOOK",
      strategy: "default",
    });
    expect(requests[1].url.searchParams.get("continuation_key")).toBe("key-1");
    for (const request of requests) {
      expect(request.headers).toMatchObject(psuHeaders);
    }
  });

  it("sends no header about the user present when none is given", async () => {
    const { client, requests } = clientWith([
      { body: { transactions: [] } },
      { body: { balances: [] } },
      { body: { identification_hash: "hash-1", currency: "PLN" } },
    ]);
    await client.listTransactions("uid-1");
    await client.getBalances("uid-1");
    await client.getAccountDetails("uid-1");

    for (const request of requests) {
      expect(Object.keys(request.headers).filter((name) => name.startsWith("psu-"))).toEqual([]);
    }
    expect([...requests[0].url.searchParams.keys()]).toEqual(["transaction_status", "strategy"]);
  });

  it("stops at a continuation key it has seen before", async () => {
    const { client, requests } = clientWith([
      { body: { transactions: [], continuation_key: "key-1" } },
      { body: { transactions: [], continuation_key: "key-2" } },
      { body: { transactions: [], continuation_key: "key-1" } },
    ]);

    const error = await rejection(client.listTransactions("uid-1"));
    expect(error).toMatchObject({ kind: "invalid_response", code: "pagination_loop" });
    expect(requests).toHaveLength(3);
  });

  it("stops after 100 pages", async () => {
    const replies: Reply[] = Array.from({ length: MAX_TRANSACTION_PAGES + 1 }, (_, n) => ({
      body: { transactions: [], continuation_key: `key-${n}` },
    }));
    const { client, requests } = clientWith(replies);

    const error = await rejection(client.listTransactions("uid-1"));
    expect(error).toMatchObject({ kind: "failed", code: "transaction_page_limit_exceeded" });
    expect(requests).toHaveLength(MAX_TRANSACTION_PAGES);
  });

  it("stops past 20 000 transactions", async () => {
    const page = (key: string | null) => ({
      body: { transactions: Array.from({ length: 10_001 }, () => apiTransaction()), continuation_key: key },
    });
    const { client } = clientWith([page("key-1"), page(null)]);

    expect(await rejection(client.listTransactions("uid-1"))).toMatchObject({
      kind: "failed",
      code: "transaction_limit_exceeded",
    });
  });

  it("reads balances, negative ones too, and the details of the account", async () => {
    const psuHeaders = { "psu-ip-address": "192.0.2.10" };
    const { client, requests } = clientWith([
      {
        body: {
          balances: [
            {
              name: "saldo",
              balance_amount: { currency: "PLN", amount: "-12.34" },
              balance_type: "CLBD",
              reference_date: "2025-03-31",
            },
          ],
        },
      },
      { body: { uid: "uid-1", identification_hash: "hash-1", name: "konto 1", currency: "PLN", usage: "PRIV" } },
    ]);

    expect(await client.getBalances("uid-1", { psuHeaders })).toEqual([
      {
        name: "saldo",
        amount: { currency: "PLN", amount: "-12.34" },
        balanceType: "CLBD",
        referenceDate: "2025-03-31",
        lastChangeDateTime: null,
      },
    ]);
    expect(await client.getAccountDetails("uid-1", { psuHeaders })).toEqual({
      uid: "uid-1",
      identificationHash: "hash-1",
      name: "konto 1",
      accountNumber: null,
      currency: "PLN",
      usage: "private",
    });
    expect(requests.map((request) => request.url.pathname)).toEqual([
      "/v1/accounts/uid-1/balances",
      "/v1/accounts/uid-1/details",
    ]);
    expect(requests[0].headers["psu-ip-address"]).toBe("192.0.2.10");
  });
});

describe("retries and errors", () => {
  it("tries a 5xx again up to 3 attempts, waiting as Retry-After asks, at most 10 seconds", async () => {
    const { client, requests, sleeps } = clientWith([
      { status: 503, headers: { "retry-after": "2" } },
      { status: 502, headers: { "retry-after": "60" } },
      { body: { aspsps: [] } },
    ]);

    expect(await client.listBanks("PL")).toEqual([]);
    expect(requests).toHaveLength(3);
    expect(sleeps).toEqual([2000, 10_000]);
  });

  it("gives a transient error after the third 5xx of a GET", async () => {
    const { client, requests, sleeps } = clientWith([
      { status: 500 },
      { status: 500 },
      { status: 500, body: { error: "INTERNAL_ERROR" } },
    ]);

    expect(await rejection(client.getSession("session-1"))).toMatchObject({
      kind: "transient",
      code: "internal_error",
      status: 500,
    });
    expect(requests).toHaveLength(3);
    expect(sleeps).toHaveLength(2);
  });

  it("does not try a 5xx of a POST again, which may have created a session", async () => {
    const { client, requests, sleeps } = clientWith([
      { status: 500, body: { error: "INTERNAL_ERROR" } },
      { body: {} },
    ]);

    expect(await rejection(client.createSession("code-1"))).toMatchObject({
      kind: "transient",
      code: "internal_error",
      status: 500,
    });
    expect(requests).toHaveLength(1);
    expect(sleeps).toHaveLength(0);
  });

  it("does not try a 429 again", async () => {
    const { client, requests } = clientWith([
      { status: 429, body: { error: "ASPSP_RATE_LIMIT_EXCEEDED", message: "limit" } },
    ]);

    expect(await rejection(client.listTransactions("uid-1"))).toMatchObject({
      kind: "rate_limited",
      code: "aspsp_rate_limit_exceeded",
      status: 429,
    });
    expect(requests).toHaveLength(1);
  });

  it("maps refusals to the kind of what to do next, with a sanitized code", async () => {
    const cases: [Reply, object][] = [
      [{ status: 401, body: { error: "UNAUTHORIZED" } }, { kind: "reconnect", code: "unauthorized" }],
      [{ status: 403 }, { kind: "reconnect", code: "http_403" }],
      [{ status: 404, body: { error: "NOT_FOUND" } }, { kind: "reconnect", code: "not_found" }],
      [{ status: 400, body: { error: "EXPIRED_SESSION" } }, { kind: "reconnect", code: "expired_session" }],
      [{ status: 422, body: { error: "CONSENT_REVOKED" } }, { kind: "reconnect", code: "consent_revoked" }],
      [{ status: 400, body: { error: "WRONG_AUTHORIZATION_CODE" } }, { kind: "reconnect" }],
      [{ status: 422, body: { error: "WRONG_REQUEST_PARAMETERS" } }, { kind: "failed", code: "wrong_request_parameters" }],
      [
        { status: 400, body: { error: "Bad value: 1/2 " + "x".repeat(60) } },
        { kind: "failed", code: `bad_value__1_2_${"x".repeat(25)}` },
      ],
    ];
    for (const [reply, expected] of cases) {
      const { client } = clientWith([reply]);
      expect(await rejection(client.getSession("session-1")), JSON.stringify(reply)).toMatchObject(
        expected,
      );
    }
  });

  it("tries a GET or a DELETE again after a network failure, but never a POST", async () => {
    const get = clientWith([new TypeError("fetch failed"), new TypeError("fetch failed"), { raw: "" }]);
    await get.client.deleteSession("session-1");
    expect(get.requests).toHaveLength(3);

    const getFailing = clientWith([
      new TypeError("fetch failed"),
      new TypeError("fetch failed"),
      new TypeError("fetch failed"),
    ]);
    expect(await rejection(getFailing.client.listBanks("PL"))).toMatchObject({
      kind: "transient",
      code: "network_error",
      status: null,
    });
    expect(getFailing.requests).toHaveLength(3);

    const post = clientWith([new TypeError("fetch failed")]);
    expect(await rejection(post.client.createSession("code-1"))).toMatchObject({
      kind: "transient",
      code: "network_error",
    });
    expect(post.requests).toHaveLength(1);
  });

  it("names the paths of the fields of a response of the wrong shape, never their values", async () => {
    const { client } = clientWith([
      {
        body: {
          transactions: [
            apiTransaction({ credit_debit_indicator: "secret-value-1", booking_date: "03.03.2025" }),
          ],
        },
      },
    ]);

    const error = await rejection(client.listTransactions("uid-1"));
    expect(error).toMatchObject({ kind: "invalid_response", code: "invalid_response" });
    expect([...error.fieldPaths].sort()).toEqual([
      "transactions.0.booking_date",
      "transactions.0.credit_debit_indicator",
    ]);
    expect(error.message).toContain("transactions.0.credit_debit_indicator");
    expect(error.message).not.toContain("secret-value-1");
    expect(error.message).not.toContain("03.03.2025");
  });

  it("names at most 16 paths", async () => {
    const { client } = clientWith([
      { body: { transactions: Array.from({ length: 20 }, () => apiTransaction({ status: 1 })) } },
    ]);

    expect((await rejection(client.listTransactions("uid-1"))).fieldPaths).toHaveLength(16);
  });

  it("refuses a body that is not JSON", async () => {
    const { client } = clientWith([{ raw: "<html>secret-value-1</html>" }]);

    const error = await rejection(client.listBanks("PL"));
    expect(error).toMatchObject({ kind: "invalid_response", code: "invalid_json" });
    expect(error.message).not.toContain("secret-value-1");
  });
});
