import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createEnableBankingClient } from "@/lib/banking/enable-banking";
import {
  FAKE_BANK_SCENARIOS,
  FakeBankProvider,
  fakeTransaction,
  isFakeBankScenarioName,
} from "@/lib/banking/fake-provider";
import type { BankProvider } from "@/lib/banking/provider";
import { BankProviderError } from "@/lib/banking/provider-errors";

// The HTTP fake lives with the browser tests, outside src/.
import { type FakeBankServer, startFakeBankServer } from "../../../e2e/fake-bank-provider";

const REDIRECT_URL = "http://localhost:3137/bank-connections/callback";
const DAY_MS = 24 * 60 * 60 * 1000;

/** A consent that ends `days` from now. */
const validFor = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString();

async function rejection(promise: Promise<unknown>): Promise<BankProviderError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(BankProviderError);
    return error as BankProviderError;
  }
  throw new Error("expected a rejection");
}

/** Signs in at `bank` and gives the session, through `provider`; `follow` plays the bank. */
async function connect(
  provider: BankProvider,
  follow: (url: string) => Promise<string>,
  bank = "bank 1",
) {
  const { url } = await provider.startAuthorization({
    bank: { name: bank, country: "PL" },
    validUntil: validFor(30),
    state: "state-1",
    redirectUrl: REDIRECT_URL,
  });
  const back = new URL(await follow(url));
  expect(`${back.origin}${back.pathname}`).toBe(REDIRECT_URL);
  expect(back.searchParams.get("state")).toBe("state-1");
  return provider.createSession(back.searchParams.get("code") ?? "");
}

describe("the fake intermediary in memory", () => {
  it("connects a bank of the scenario and gives its accounts and transactions", async () => {
    const fake = new FakeBankProvider(FAKE_BANK_SCENARIOS.default());

    expect((await fake.listBanks("PL")).map((bank) => bank.name)).toEqual(["bank 1", "bank 2"]);
    expect(await fake.listBanks("DE")).toEqual([]);
    const session = await connect(fake, async (url) => fake.authorize(url));
    expect(session.accounts.map((account) => [account.name, account.usage])).toEqual([
      ["konto 1", "private"],
      ["konto firmowe 1", "business"],
    ]);
    const [account] = session.accounts;
    const transactions = await fake.listTransactions(account.uid ?? "", {
      dateFrom: "2025-03-04",
      psuHeaders: { "psu-ip-address": "192.0.2.10" },
    });
    expect(transactions.map((tx) => tx.entryReference)).toEqual([
      "fake-bank-1-entry-2",
      "fake-bank-1-entry-3",
      null,
    ]);
    expect(fake.callsOf("listTransactions")).toEqual([
      {
        operation: "listTransactions",
        accountUid: account.uid,
        dateFrom: "2025-03-04",
        psuHeaders: { "psu-ip-address": "192.0.2.10" },
      },
    ]);
    expect((await fake.getSession(session.sessionId)).status).toBe("AUTHORIZED");
  });

  it("gives new account IDs in every session, with the same identification hashes", async () => {
    const fake = new FakeBankProvider(FAKE_BANK_SCENARIOS.default());
    const first = await connect(fake, async (url) => fake.authorize(url));
    const second = await connect(fake, async (url) => fake.authorize(url));

    expect(second.accounts.map((account) => account.identificationHash)).toEqual(
      first.accounts.map((account) => account.identificationHash),
    );
    expect(second.accounts[0].uid).not.toBe(first.accounts[0].uid);
  });

  it("refuses a code twice, a consent longer than the bank gives and a session that ended", async () => {
    const fake = new FakeBankProvider(FAKE_BANK_SCENARIOS.default());
    const { url } = await fake.startAuthorization({
      bank: { name: "bank 2", country: "PL" },
      validUntil: validFor(30),
      state: "state-1",
      redirectUrl: REDIRECT_URL,
    });
    const code = new URL(fake.authorize(url)).searchParams.get("code") ?? "";
    const session = await fake.createSession(code);

    expect(await rejection(fake.createSession(code))).toMatchObject({ kind: "failed" });
    expect(
      await rejection(
        fake.startAuthorization({
          bank: { name: "bank 2", country: "PL" },
          // Bank 2 gives 90 days.
          validUntil: validFor(91),
          state: "state-2",
          redirectUrl: REDIRECT_URL,
        }),
      ),
    ).toMatchObject({ kind: "failed", code: "wrong_valid_until" });
    await fake.deleteSession(session.sessionId);
    expect((await fake.getSession(session.sessionId)).status).toBe("CLOSED");
    expect(
      await rejection(fake.getBalances(session.accounts[0].uid ?? "")),
    ).toMatchObject({ kind: "reconnect" });
  });

  it("ends a session when its consent runs out", async () => {
    let now = new Date();
    const fake = new FakeBankProvider(FAKE_BANK_SCENARIOS.default(), { now: () => now });
    const session = await connect(fake, async (url) => fake.authorize(url));

    now = new Date(Date.now() + 31 * DAY_MS);
    expect((await fake.getSession(session.sessionId)).status).toBe("EXPIRED");
    expect(await rejection(fake.listTransactions(session.accounts[0].uid ?? ""))).toMatchObject({
      kind: "reconnect",
      status: 401,
    });
  });

  it("answers a denied sign-in with an error and the state", async () => {
    const fake = new FakeBankProvider(FAKE_BANK_SCENARIOS.default());
    const { url } = await fake.startAuthorization({
      bank: { name: "bank 1", country: "PL" },
      validUntil: validFor(1),
      state: "state-1",
      redirectUrl: REDIRECT_URL,
    });
    const back = new URL(fake.authorize(url, "deny"));
    expect(Object.fromEntries(back.searchParams)).toEqual({ error: "access_denied", state: "state-1" });
  });

  it("fails the next calls as the test says, then answers again", async () => {
    const fake = new FakeBankProvider({
      banks: [],
      failures: { listBanks: [{ status: 503, code: "SERVICE_UNAVAILABLE" }] },
    });
    fake.failNext("listBanks", { status: 429, code: "ASPSP_RATE_LIMIT_EXCEEDED" });

    expect(await rejection(fake.listBanks("PL"))).toMatchObject({ kind: "transient" });
    expect(await rejection(fake.listBanks("PL"))).toMatchObject({
      kind: "rate_limited",
      code: "aspsp_rate_limit_exceeded",
    });
    expect(await fake.listBanks("PL")).toEqual([]);
  });

  it("takes back the failures not yet used", async () => {
    const fake = new FakeBankProvider({ banks: [] });
    fake.failNext("listBanks", { status: 400, code: "WRONG_REQUEST_PARAMETERS" }, 2);
    fake.clearFailures();
    expect(await fake.listBanks("PL")).toEqual([]);
  });

  it("pages the transactions as the API does", async () => {
    const paged = new FakeBankProvider(
      {
        banks: [
          {
            ...FAKE_BANK_SCENARIOS.default().banks[1],
            accounts: [
              {
                ...FAKE_BANK_SCENARIOS.default().banks[1].accounts[0],
                transactions: Array.from({ length: 5 }, (_, n) =>
                  fakeTransaction({ entryReference: `fake-entry-${n}` }),
                ),
              },
            ],
          },
        ],
      },
      { pageSize: 2 },
    );
    const session = await connect(paged, async (url) => paged.authorize(url), "bank 2");
    const uid = session.accounts[0].uid ?? "";

    const first = paged.transactionsPage(uid, {});
    expect(first).toMatchObject({ continuationKey: "page-2" });
    expect(paged.transactionsPage(uid, { continuationKey: "page-4" })).toMatchObject({
      continuationKey: null,
    });
    expect((await paged.listTransactions(uid)).map((tx) => tx.entryReference)).toEqual([
      "fake-entry-0",
      "fake-entry-1",
      "fake-entry-2",
      "fake-entry-3",
      "fake-entry-4",
    ]);
  });

  it("gives an account other transactions, for any dates when asked, and those of the start back", async () => {
    const fake = new FakeBankProvider(FAKE_BANK_SCENARIOS.default());
    const session = await connect(fake, async (url) => fake.authorize(url), "bank 2");
    const uid = session.accounts[0].uid ?? "";
    const old = fakeTransaction({ entryReference: "fake-old-entry", bookingDate: "2025-03-10" });

    expect(fake.replaceTransactions("fake-bank-2-account-1", [old], false)).toBe(true);
    expect(await fake.listTransactions(uid, { dateFrom: "2026-01-01" })).toEqual([]);
    expect(fake.replaceTransactions("fake-bank-2-account-1", [old], true)).toBe(true);
    expect(await fake.listTransactions(uid, { dateFrom: "2026-01-01" })).toEqual([old]);
    expect(fake.replaceTransactions("no-such-account", [old], true)).toBe(false);

    fake.resetTransactions(FAKE_BANK_SCENARIOS.default());
    expect(await fake.listTransactions(uid)).toEqual(
      FAKE_BANK_SCENARIOS.default().banks[1].accounts[0].transactions,
    );
    expect(await fake.listTransactions(uid, { dateFrom: "2026-01-01" })).toEqual([]);
  });

  it("puts one operation of each reason aside in the scenario of the operations to decide on", () => {
    const account = FAKE_BANK_SCENARIOS.held().banks[0].accounts[0];
    expect(account.wholeHistory).toBe(true);
    expect(account.transactions.map((tx) => tx.entryReference)).toEqual([
      "fake-migrated-entry-1",
      "fake-migrated-entry-2",
      "fake-held-entry-1",
      "fake-held-entry-2",
    ]);
  });

  it("gives bank 2 a consent of 10 days in the scenario of a consent that ends soon", () => {
    const [bank1, bank2] = FAKE_BANK_SCENARIOS.expiring().banks;
    expect(bank2.name).toBe("bank 2");
    expect(bank2.maximumConsentValiditySeconds).toBe(10 * 24 * 60 * 60);
    expect(bank1.maximumConsentValiditySeconds).toBe(
      FAKE_BANK_SCENARIOS.default().banks[0].maximumConsentValiditySeconds,
    );
  });

  it("knows its scenarios by name", () => {
    expect(isFakeBankScenarioName("default")).toBe(true);
    expect(isFakeBankScenarioName("held")).toBe(true);
    expect(isFakeBankScenarioName("expiring")).toBe(true);
    expect(isFakeBankScenarioName("toString")).toBe(false);
    // Each call gives a fresh copy, so one fake cannot change another's data.
    expect(FAKE_BANK_SCENARIOS.default()).not.toBe(FAKE_BANK_SCENARIOS.default());
  });
});

describe("the fake HTTP intermediary of the browser tests", () => {
  let dir: string;
  let server: FakeBankServer;
  let client: BankProvider;

  beforeAll(async () => {
    server = await startFakeBankServer({ port: 0 });
    dir = mkdtempSync(join(tmpdir(), "kasa-nostra-fake-bank-"));
    const keyFile = join(dir, "app.pem");
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    writeFileSync(keyFile, privateKey.export({ type: "pkcs8", format: "pem" }));
    client = createEnableBankingClient({
      appId: "0190a0b0-0000-7000-8000-000000000001",
      keyFile,
      redirectUrl: REDIRECT_URL,
      baseUrl: server.url,
    });
  });

  afterAll(async () => {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("answers the client in the shapes it reads, from signing in to the transactions", async () => {
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const [bank1] = await client.listBanks("PL");
    expect(bank1).toMatchObject({ name: "bank 1", requiredPsuHeaders: ["psu-ip-address", "psu-user-agent"] });

    // The bank redirects at once to the address the app gave.
    const session = await connect(client, async (url) => {
      expect(url.startsWith(`${server.url}/fake-bank/authorize/`)).toBe(true);
      const response = await fetch(url, { redirect: "manual" });
      expect(response.status).toBe(302);
      return response.headers.get("location") ?? "";
    });
    expect(session.accounts[0]).toMatchObject({
      name: "konto 1",
      accountNumber: "TEST 0000 0000 0000 0001",
      usage: "private",
    });
    expect((await client.getSession(session.sessionId)).status).toBe("AUTHORIZED");

    const uid = session.accounts[0].uid ?? "";
    const psuHeaders = { "psu-ip-address": "192.0.2.10", "psu-user-agent": "Browser 1" };
    const transactions = await client.listTransactions(uid, { psuHeaders });
    expect(transactions).toEqual(FAKE_BANK_SCENARIOS.default().banks[0].accounts[0].transactions);
    expect(await client.getBalances(uid)).toEqual(
      FAKE_BANK_SCENARIOS.default().banks[0].accounts[0].balances,
    );
    expect(await client.getAccountDetails(uid)).toMatchObject({ uid, identificationHash: "fake-bank-1-account-1" });
    expect(server.fake.callsOf("listTransactions")).toEqual([
      { operation: "listTransactions", accountUid: uid, psuHeaders },
    ]);

    await client.deleteSession(session.sessionId);
    expect(await rejection(client.listTransactions(uid))).toMatchObject({ kind: "reconnect" });
  });

  it("lets a test give an account other transactions and take those of the scenario back", async () => {
    const control = (path: string, body: unknown) =>
      fetch(`${server.url}/fake-bank/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const changed = fakeTransaction({
      entryReference: "fake-bank-2-entry-1",
      bookingDate: "2025-03-10",
    });
    const replaced = await control("transactions", {
      identificationHash: "fake-bank-2-account-1",
      transactions: [changed],
      wholeHistory: true,
    });
    expect(replaced.status).toBe(200);
    expect(server.fake.data.banks[1].accounts[0]).toMatchObject({
      transactions: [changed],
      wholeHistory: true,
    });
    const wrong = await control("transactions", {
      identificationHash: "fake-bank-2-account-1",
      transactions: "x",
      wholeHistory: true,
    });
    expect(wrong.status).toBe(422);
    const unknown = await control("transactions", {
      identificationHash: "no-such-account",
      transactions: [],
      wholeHistory: false,
    });
    expect(unknown.status).toBe(404);

    expect((await control("reset", {})).status).toBe(200);
    expect(server.fake.data.banks[1].accounts[0]).toMatchObject({
      transactions: FAKE_BANK_SCENARIOS.default().banks[1].accounts[0].transactions,
      wholeHistory: false,
    });
  });

  it("refuses a request without a well-formed token of an application", async () => {
    const response = await fetch(`${server.url}/aspsps?country=PL`, {
      headers: { authorization: "Bearer not-a-token" },
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "UNAUTHORIZED" });
  });
});
