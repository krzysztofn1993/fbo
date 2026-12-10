// A fake Enable Banking API for the browser tests and the manual checks: the
// fake intermediary of `src/lib/banking/fake-provider.ts` behind a `node:http`
// server on 127.0.0.1, answering the paths the client uses in the shapes it
// reads. It accepts any well-formed token of an application (the shape of
// the JWT is checked, not its signature). Signing in at a bank needs no form:
// the page the user is sent to redirects at once to the address the app gave,
// with the code and the state (with `?deny=1`, with an error instead).
// `GET /fake-bank/calls` lists the calls received, with the headers about the
// user present, for a test to check. A test changes the data while the fake
// runs: `POST /fake-bank/transactions` gives an account other transactions
// (`{ identificationHash, transactions, wholeHistory }`, `wholeHistory` for
// every transaction whatever dates are asked), `POST /fake-bank/fail` makes
// the next calls of a method fail (`{ operation, status, code, times }`, as
// `failNext` of the fake), and `POST /fake-bank/reset` takes back the
// transactions of the scenario and the failures not yet used. The server
// listens on 127.0.0.1 only.
//
// Run with plain `node e2e/fake-bank-provider.ts`: the port comes from
// `FAKE_BANK_PORT` and the scenario of made-up data from `FAKE_BANK_SCENARIO`
// (`default` when not set). It imports only packages and relative `.ts`
// paths, uses erasable syntax only and never `import.meta`.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { z } from "zod";

import type {
  ApiAccount,
  ApiAspspListing,
  ApiBalances,
  ApiCreatedSession,
  ApiSession,
  ApiTransactionsPage,
} from "../src/lib/banking/enable-banking.ts";
import {
  FAKE_BANK_SCENARIOS,
  type FakeBankScenarioName,
  FakeBankProvider,
  isFakeBankScenarioName,
} from "../src/lib/banking/fake-provider.ts";
import type {
  BankTransaction,
  ProviderAccount,
  PsuHeaders,
} from "../src/lib/banking/provider.ts";
import { BankProviderError } from "../src/lib/banking/provider-errors.ts";

/** Transactions a test gives an account of the fake, in the shape of the fake. */
const ReplaceTransactionsSchema = z.strictObject({
  identificationHash: z.string().min(1),
  wholeHistory: z.boolean(),
  transactions: z.array(
    z.strictObject({
      entryReference: z.string().nullable(),
      amount: z.strictObject({ currency: z.string(), amount: z.string() }),
      creditDebit: z.enum(["CRDT", "DBIT"]),
      status: z.string(),
      bookingDate: z.iso.date().nullable(),
      valueDate: z.iso.date().nullable(),
      transactionDate: z.iso.date().nullable(),
      remittanceInformation: z.array(z.string()),
      creditorName: z.string().nullable(),
      debtorName: z.string().nullable(),
      referenceNumber: z.string().nullable(),
      merchantCategoryCode: z.string().nullable(),
    }),
  ),
});

/** The next calls of a method of the fake that fail, as a test asks for them. */
const FailNextSchema = z.strictObject({
  operation: z.enum([
    "listBanks",
    "startAuthorization",
    "createSession",
    "getSession",
    "deleteSession",
    "listTransactions",
    "getBalances",
    "getAccountDetails",
  ]),
  status: z.int().min(400).max(599),
  code: z.string().min(1).max(64),
  times: z.int().min(1).max(10).default(1),
});

/** Where the user is sent to sign in at a fake bank. */
const AUTHORIZE_PATH = "/fake-bank/authorize";
const MAX_BODY_BYTES = 64 * 1024;

class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function base64UrlJson(part: string): unknown {
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

/** Whether `authorization` is `Bearer` and a JWT of the shape the client signs. */
function wellFormedToken(authorization: string | undefined): boolean {
  const match = /^Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)$/.exec(authorization ?? "");
  if (match === null) {
    return false;
  }
  const header = base64UrlJson(match[1]) as Record<string, unknown> | null;
  const payload = base64UrlJson(match[2]) as Record<string, unknown> | null;
  return (
    header?.alg === "RS256" &&
    header.typ === "JWT" &&
    typeof header.kid === "string" &&
    payload?.iss === "enablebanking.com" &&
    payload.aud === "api.enablebanking.com" &&
    typeof payload.iat === "number" &&
    typeof payload.exp === "number" &&
    payload.exp > payload.iat
  );
}

/** The headers about the user present of a request (`psu-*`). */
function psuHeadersOf(request: IncomingMessage): PsuHeaders | undefined {
  const headers = Object.entries(request.headers).flatMap(([name, value]) =>
    name.startsWith("psu-") && typeof value === "string" ? [[name, value] as const] : [],
  );
  return headers.length === 0 ? undefined : Object.fromEntries(headers);
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) {
      throw new HttpError(413, "BODY_TOO_LARGE");
    }
    chunks.push(chunk as Buffer);
  }
  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    if (body !== null && typeof body === "object" && !Array.isArray(body)) {
      return body as Record<string, unknown>;
    }
  } catch {
    // Answered below.
  }
  throw new HttpError(422, "WRONG_REQUEST_PARAMETERS");
}

function text(value: unknown): string {
  if (typeof value !== "string") {
    throw new HttpError(422, "WRONG_REQUEST_PARAMETERS");
  }
  return value;
}

function apiAccount(account: ProviderAccount): ApiAccount {
  const usage = { private: "PRIV", business: "ORGA", unknown: null } as const;
  return {
    uid: account.uid,
    identification_hash: account.identificationHash,
    name: account.name,
    account_id: account.accountNumber === null ? null : { iban: account.accountNumber },
    currency: account.currency,
    usage: usage[account.usage],
  };
}

function apiTransaction(tx: BankTransaction): ApiTransactionsPage["transactions"][number] {
  return {
    entry_reference: tx.entryReference,
    transaction_amount: tx.amount,
    credit_debit_indicator: tx.creditDebit,
    status: tx.status,
    booking_date: tx.bookingDate,
    value_date: tx.valueDate,
    transaction_date: tx.transactionDate,
    remittance_information: tx.remittanceInformation,
    creditor: tx.creditorName === null ? null : { name: tx.creditorName },
    debtor: tx.debtorName === null ? null : { name: tx.debtorName },
    reference_number: tx.referenceNumber,
    merchant_category_code: tx.merchantCategoryCode,
  };
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

/**
 * Answers one request of the API, of the sign-in page or of a test, from
 * `fake`; `reset` gives it back the data of its scenario.
 */
async function handle(
  fake: FakeBankProvider,
  reset: () => void,
  request: IncomingMessage,
  response: ServerResponse,
) {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const method = request.method ?? "GET";
  const path = url.pathname;

  if (method === "GET" && path.startsWith(`${AUTHORIZE_PATH}/`)) {
    const outcome = url.searchParams.get("deny") === "1" ? "deny" : "approve";
    let location: string;
    try {
      location = fake.authorize(`${fake.authorizationPageUrl}${path.slice(AUTHORIZE_PATH.length)}`, outcome);
    } catch {
      throw new HttpError(404, "NOT_FOUND");
    }
    response.writeHead(302, { location, "cache-control": "no-store" });
    response.end();
    return;
  }
  if (method === "GET" && path === "/fake-bank/calls") {
    send(response, 200, { calls: fake.calls });
    return;
  }
  if (method === "POST" && path === "/fake-bank/transactions") {
    const body = ReplaceTransactionsSchema.safeParse(await readJson(request));
    if (!body.success) {
      throw new HttpError(422, "WRONG_REQUEST_PARAMETERS");
    }
    const { identificationHash, transactions, wholeHistory } = body.data;
    if (!fake.replaceTransactions(identificationHash, transactions, wholeHistory)) {
      throw new HttpError(404, "NOT_FOUND");
    }
    send(response, 200, { message: "OK" });
    return;
  }
  if (method === "POST" && path === "/fake-bank/fail") {
    const body = FailNextSchema.safeParse(await readJson(request));
    if (!body.success) {
      throw new HttpError(422, "WRONG_REQUEST_PARAMETERS");
    }
    const { operation, status, code, times } = body.data;
    fake.failNext(operation, { status, code }, times);
    send(response, 200, { message: "OK" });
    return;
  }
  if (method === "POST" && path === "/fake-bank/reset") {
    reset();
    send(response, 200, { message: "OK" });
    return;
  }
  if (!wellFormedToken(request.headers.authorization)) {
    throw new HttpError(401, "UNAUTHORIZED");
  }

  const psuHeaders = psuHeadersOf(request);
  const session = /^\/sessions\/([^/]+)$/.exec(path);
  const account = /^\/accounts\/([^/]+)\/(details|balances|transactions)$/.exec(path);

  if (method === "GET" && path === "/aspsps") {
    const banks = await fake.listBanks(url.searchParams.get("country") ?? "");
    const aspsps: ApiAspspListing[] = banks.map((bank) => ({
      name: bank.name,
      country: bank.country,
      maximum_consent_validity: bank.maximumConsentValiditySeconds,
      required_psu_headers: bank.requiredPsuHeaders,
      psu_types: bank.psuTypes,
      beta: bank.beta,
    }));
    send(response, 200, { aspsps });
  } else if (method === "POST" && path === "/auth") {
    const body = await readJson(request);
    const access = (body.access ?? {}) as Record<string, unknown>;
    const aspsp = (body.aspsp ?? {}) as Record<string, unknown>;
    const result = await fake.startAuthorization({
      bank: { name: text(aspsp.name), country: text(aspsp.country) },
      validUntil: text(access.valid_until),
      state: text(body.state),
      redirectUrl: text(body.redirect_url),
    });
    send(response, 200, { url: result.url });
  } else if (method === "POST" && path === "/sessions") {
    const body = await readJson(request);
    const created = await fake.createSession(text(body.code));
    const result: ApiCreatedSession = {
      session_id: created.sessionId,
      accounts: created.accounts.map(apiAccount),
      aspsp: created.bank,
      psu_type: created.psuType,
      access: { valid_until: created.validUntil },
    };
    send(response, 200, result);
  } else if (method === "GET" && session !== null) {
    const info = await fake.getSession(decodeURIComponent(session[1]));
    const result: ApiSession = {
      status: info.status,
      accounts_data: info.accounts.map((entry) => ({
        uid: entry.uid,
        identification_hash: entry.identificationHash,
      })),
      aspsp: info.bank,
      psu_type: info.psuType,
      access: { valid_until: info.validUntil },
    };
    send(response, 200, result);
  } else if (method === "DELETE" && session !== null) {
    await fake.deleteSession(decodeURIComponent(session[1]));
    send(response, 200, { message: "OK" });
  } else if (method === "GET" && account !== null) {
    const uid = decodeURIComponent(account[1]);
    if (account[2] === "details") {
      send(response, 200, apiAccount(await fake.getAccountDetails(uid, { psuHeaders })));
    } else if (account[2] === "balances") {
      const balances = await fake.getBalances(uid, { psuHeaders });
      const result: ApiBalances = {
        balances: balances.map((balance) => ({
          name: balance.name,
          balance_amount: balance.amount,
          balance_type: balance.balanceType,
          reference_date: balance.referenceDate,
          last_change_date_time: balance.lastChangeDateTime,
        })),
      };
      send(response, 200, result);
    } else {
      const dateFrom = url.searchParams.get("date_from") ?? undefined;
      const dateTo = url.searchParams.get("date_to") ?? undefined;
      fake.receiveTransactionsPage(uid, { dateFrom, dateTo, psuHeaders });
      const page = fake.transactionsPage(uid, {
        dateFrom,
        dateTo,
        continuationKey: url.searchParams.get("continuation_key") ?? undefined,
      });
      const result: ApiTransactionsPage = {
        transactions: page.transactions.map(apiTransaction),
        continuation_key: page.continuationKey,
      };
      send(response, 200, result);
    }
  } else {
    throw new HttpError(404, "NOT_FOUND");
  }
}

export type FakeBankServer = {
  /** The address of the API, for `ENABLE_BANKING_BASE_URL`. */
  url: string;
  fake: FakeBankProvider;
  close: () => Promise<void>;
};

/**
 * Starts the fake API for `scenario` on 127.0.0.1:`port` (0 for any free
 * port) and gives its address.
 */
export function startFakeBankServer(options: {
  port: number;
  scenario?: FakeBankScenarioName;
}): Promise<FakeBankServer> {
  const scenario = FAKE_BANK_SCENARIOS[options.scenario ?? "default"];
  const fake = new FakeBankProvider(scenario());
  const reset = () => {
    fake.resetTransactions(scenario());
    fake.clearFailures();
  };
  const server = createServer((request, response) => {
    handle(fake, reset, request, response).catch((error: unknown) => {
      if (error instanceof HttpError) {
        send(response, error.status, { error: error.code });
      } else if (error instanceof BankProviderError && error.status !== null) {
        send(response, error.status, { error: error.code.toUpperCase() });
      } else {
        send(response, 500, { error: "INTERNAL_ERROR" });
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      const url = `http://127.0.0.1:${port}`;
      fake.authorizationPageUrl = `${url}${AUTHORIZE_PATH}`;
      resolve({
        url,
        fake,
        close: () =>
          new Promise<void>((done, fail) => {
            server.closeAllConnections();
            server.close((error) => (error ? fail(error) : done()));
          }),
      });
    });
  });
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

/** Started as a script: reads the port and the scenario and serves until stopped. */
function main(): void {
  const port = Number(process.env.FAKE_BANK_PORT ?? "");
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    fail("FAKE_BANK_PORT must be a port number from 1024 to 65535.");
  }
  const scenario = process.env.FAKE_BANK_SCENARIO || "default";
  if (!isFakeBankScenarioName(scenario)) {
    fail(
      `FAKE_BANK_SCENARIO must be one of: ${Object.keys(FAKE_BANK_SCENARIOS).join(", ")}.`,
    );
  }
  startFakeBankServer({ port, scenario }).then(
    (server) => {
      process.stdout.write(`Fake bank intermediary (${scenario}) at ${server.url}\n`);
      const stop = () => {
        server.close().finally(() => process.exit(0));
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    },
    () => fail(`The fake bank intermediary cannot listen on 127.0.0.1:${port}.`),
  );
}

if (/fake-bank-provider\.ts$/.test(process.argv[1] ?? "")) {
  main();
}
