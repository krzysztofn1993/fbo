// The client of the Enable Banking API (accounts of the user, read only), with
// the contract of the old version: a JWT signed with RS256 by the key of the
// application on every attempt, the endpoints `/aspsps`, `/auth`, `/sessions`
// and `/accounts/{uid}/details|balances|transactions`, every response checked
// with Zod and mapped to the types of `provider.ts`.
//
// Nothing of a response is logged or put into an error: a failure is a
// `BankProviderError` with a kind and a code, and a response of the wrong
// shape names up to 16 paths of fields, never their values. The headers about
// the user present are passed as they are given.
//
// Loaded by plain `node` (the scheduler), so it imports only packages and
// relative `.ts` paths and uses erasable syntax only.

import { createPrivateKey, type KeyObject, sign } from "node:crypto";
import { readFileSync } from "node:fs";

import { z } from "zod";

import type { BankProviderConfig } from "./config.ts";
import {
  type BankBalance,
  type BankListing,
  type BankProvider,
  type BankTransaction,
  type CreatedSession,
  MAX_TRANSACTION_PAGES,
  MAX_TRANSACTIONS,
  type ProviderAccount,
  type PsuHeaders,
  type SessionInfo,
} from "./provider.ts";
import {
  BankProviderConfigError,
  BankProviderError,
  MAX_FIELD_PATHS,
  providerErrorOfResponse,
} from "./provider-errors.ts";

/** How long a token of the application is valid, in seconds. */
export const JWT_TTL_SECONDS = 300;
export const REQUEST_TIMEOUT_MS = 30_000;
/** Attempts of a request the intermediary answers with 5xx, or of a GET or DELETE the network fails. */
export const MAX_ATTEMPTS = 3;
/** The longest wait between attempts, also when `Retry-After` asks for more. */
export const MAX_RETRY_DELAY_MS = 10_000;

// The schemas of the responses: only the fields the app reads, so a field the
// app does not use cannot break a download.

const isoDate = z.iso.date();
const isoDateTime = z.iso.datetime({ offset: true });
const currencyCode = z.string().regex(/^[A-Z]{3}$/);
const countryCode = z.string().regex(/^[A-Z]{2}$/);
const psuType = z.enum(["personal", "business"]);

const AspspSchema = z.object({ name: z.string().min(1), country: countryCode });

const AspspListingSchema = AspspSchema.extend({
  /** In seconds (the API reference: "provided in seconds for each ASPSP"). */
  maximum_consent_validity: z.number().int().positive(),
  required_psu_headers: z.array(z.string()).nullish(),
  psu_types: z.array(z.string()).nullish(),
  beta: z.boolean().nullish(),
});

const AmountSchema = z.object({
  currency: currencyCode,
  amount: z.string().regex(/^-?\d+(?:\.\d+)?$/),
});

const AccountResourceSchema = z.object({
  uid: z.string().min(1).nullish(),
  identification_hash: z.string().min(1),
  name: z.string().nullish(),
  account_id: z
    .object({
      iban: z.string().nullish(),
      other: z.object({ identification: z.string() }).nullish(),
    })
    .nullish(),
  currency: currencyCode,
  usage: z.enum(["PRIV", "ORGA"]).nullish(),
});

const SessionStatusSchema = z.enum([
  "INVALID",
  "PENDING_AUTHORIZATION",
  "RETURNED_FROM_BANK",
  "AUTHORIZED",
  "EXPIRED",
  "CLOSED",
  "REVOKED",
  "CANCELLED",
]);

const AccessSchema = z.object({ valid_until: isoDateTime });

const CreatedSessionSchema = z.object({
  session_id: z.string().min(1),
  accounts: z.array(AccountResourceSchema),
  aspsp: AspspSchema,
  psu_type: psuType,
  access: AccessSchema,
});

const SessionSchema = z.object({
  status: SessionStatusSchema,
  accounts_data: z.array(z.object({ uid: z.string().min(1), identification_hash: z.string().min(1) })),
  aspsp: AspspSchema,
  psu_type: psuType,
  access: AccessSchema,
});

const PartySchema = z.object({ name: z.string().nullish() }).nullish();

const TransactionSchema = z.object({
  entry_reference: z.string().nullish(),
  transaction_amount: AmountSchema,
  credit_debit_indicator: z.enum(["CRDT", "DBIT"]),
  status: z.string().min(1),
  booking_date: isoDate.nullish(),
  value_date: isoDate.nullish(),
  transaction_date: isoDate.nullish(),
  remittance_information: z.array(z.string()).nullish(),
  creditor: PartySchema,
  debtor: PartySchema,
  reference_number: z.string().nullish(),
  merchant_category_code: z.string().nullish(),
});

const TransactionsPageSchema = z.object({
  transactions: z.array(TransactionSchema),
  continuation_key: z.string().nullish(),
});

const BalancesSchema = z.object({
  balances: z.array(
    z.object({
      name: z.string(),
      balance_amount: AmountSchema,
      balance_type: z.string().min(1),
      reference_date: isoDate.nullish(),
      last_change_date_time: isoDateTime.nullish(),
    }),
  ),
});

/** The address the user is sent to: HTTPS, or HTTP on the own machine (the fake of the tests). */
function authorizationUrl(value: string): boolean {
  if (!URL.canParse(value)) {
    return false;
  }
  const url = new URL(value);
  return (
    url.protocol === "https:" ||
    (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
  );
}

const StartAuthorizationSchema = z.object({ url: z.string().refine(authorizationUrl) });

const ErrorBodySchema = z.object({ error: z.string().nullish() });

// The shapes of the API as this client reads them, for the fake intermediary
// of the browser tests, which answers in the same shapes.
export type ApiAspspListing = z.input<typeof AspspListingSchema>;
export type ApiAccount = z.input<typeof AccountResourceSchema>;
export type ApiCreatedSession = z.input<typeof CreatedSessionSchema>;
export type ApiSession = z.input<typeof SessionSchema>;
export type ApiTransactionsPage = z.input<typeof TransactionsPageSchema>;
export type ApiBalances = z.input<typeof BalancesSchema>;

type ApiTransaction = z.infer<typeof TransactionSchema>;

function toAccount(account: z.infer<typeof AccountResourceSchema>): ProviderAccount {
  return {
    uid: account.uid ?? null,
    identificationHash: account.identification_hash,
    name: account.name ?? null,
    accountNumber: account.account_id?.iban ?? account.account_id?.other?.identification ?? null,
    currency: account.currency,
    usage: account.usage === "PRIV" ? "private" : account.usage === "ORGA" ? "business" : "unknown",
  };
}

function toTransaction(tx: ApiTransaction): BankTransaction {
  return {
    entryReference: tx.entry_reference ?? null,
    amount: tx.transaction_amount,
    creditDebit: tx.credit_debit_indicator,
    status: tx.status,
    bookingDate: tx.booking_date ?? null,
    valueDate: tx.value_date ?? null,
    transactionDate: tx.transaction_date ?? null,
    remittanceInformation: tx.remittance_information ?? [],
    creditorName: tx.creditor?.name ?? null,
    debtorName: tx.debtor?.name ?? null,
    referenceNumber: tx.reference_number ?? null,
    merchantCategoryCode: tx.merchant_category_code ?? null,
  };
}

/**
 * A token of the application: a JWT signed with RS256, `kid` = the ID of the
 * application, issued by "enablebanking.com" for "api.enablebanking.com",
 * valid for 300 seconds from `nowSeconds`.
 */
export function createApplicationJwt(input: {
  appId: string;
  privateKey: KeyObject;
  nowSeconds: number;
}): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ typ: "JWT", alg: "RS256", kid: input.appId });
  const payload = encode({
    iss: "enablebanking.com",
    aud: "api.enablebanking.com",
    iat: input.nowSeconds,
    exp: input.nowSeconds + JWT_TTL_SECONDS,
  });
  const signature = sign("RSA-SHA256", Buffer.from(`${header}.${payload}`), input.privateKey);
  return `${header}.${payload}.${signature.toString("base64url")}`;
}

/** The wait `Retry-After` asks for, in milliseconds, at most 10 seconds; 0 without a usable value. */
function retryAfterMs(value: string | null, now: number): number {
  if (value === null) {
    return 0;
  }
  if (/^\d+$/.test(value)) {
    return Math.min(Number(value) * 1000, MAX_RETRY_DELAY_MS);
  }
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.min(Math.max(0, at - now), MAX_RETRY_DELAY_MS) : 0;
}

function fieldPaths(error: z.ZodError): string[] {
  return error.issues
    .slice(0, MAX_FIELD_PATHS)
    .map((issue) => (issue.path.length === 0 ? "$" : issue.path.map(String).join(".")));
}

export type EnableBankingClientOptions = {
  /** Replaces `fetch`, for tests. */
  fetch?: typeof fetch;
  /** The current time in milliseconds, for tests. */
  now?: () => number;
  /** Waits between attempts, for tests. */
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
};

type RequestInput = {
  method: "GET" | "POST" | "DELETE";
  path: string;
  query?: Record<string, string | undefined>;
  body?: unknown;
  psuHeaders?: PsuHeaders;
};

/**
 * The client of Enable Banking for `config`. Reads the key file now: a file
 * that cannot be read as a private key throws `BankProviderConfigError`
 * naming `ENABLE_BANKING_KEY_FILE`.
 */
export function createEnableBankingClient(
  config: BankProviderConfig,
  options: EnableBankingClientOptions = {},
): BankProvider {
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey(readFileSync(config.keyFile, "utf8"));
  } catch {
    throw new BankProviderConfigError(
      "ENABLE_BANKING_KEY_FILE",
      "cannot be read as a private key in PEM format.",
    );
  }
  const fetchFn = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const base = new URL(config.baseUrl);
  const basePath = base.pathname.replace(/\/$/, "");

  function urlOf(input: RequestInput): string {
    const url = new URL(`${base.origin}${basePath}${input.path}`);
    for (const [name, value] of Object.entries(input.query ?? {})) {
      if (value !== undefined) {
        url.searchParams.set(name, value);
      }
    }
    return url.toString();
  }

  async function request<T>(input: RequestInput, schema: z.ZodType<T>): Promise<T> {
    // A network failure or a 5xx of a POST may come after the intermediary
    // acted on it (a code exchanged for a session cannot be exchanged again),
    // so only a GET or a DELETE is tried again.
    const retryable = input.method !== "POST";
    for (let attempt = 1; ; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let status: number;
      let bodyText: string;
      let retryAfter: string | null;
      try {
        const token = createApplicationJwt({
          appId: config.appId,
          privateKey,
          nowSeconds: Math.floor(now() / 1000),
        });
        const response = await fetchFn(urlOf(input), {
          method: input.method,
          signal: controller.signal,
          headers: {
            ...input.psuHeaders,
            accept: "application/json",
            ...(input.body === undefined ? {} : { "content-type": "application/json" }),
            authorization: `Bearer ${token}`,
          },
          ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
        });
        status = response.status;
        retryAfter = response.headers.get("retry-after");
        bodyText = await response.text();
      } catch {
        if (retryable && attempt < MAX_ATTEMPTS) {
          await sleep(Math.min(250 * 2 ** (attempt - 1), MAX_RETRY_DELAY_MS));
          continue;
        }
        throw new BankProviderError(
          "transient",
          controller.signal.aborted ? "timeout" : "network_error",
        );
      } finally {
        clearTimeout(timer);
      }

      let body: unknown;
      try {
        body = bodyText === "" ? {} : JSON.parse(bodyText);
      } catch {
        body = undefined;
      }

      if (status < 200 || status >= 300) {
        if (status >= 500 && retryable && attempt < MAX_ATTEMPTS) {
          await sleep(retryAfterMs(retryAfter, now()) || Math.min(250 * 2 ** (attempt - 1), MAX_RETRY_DELAY_MS));
          continue;
        }
        const parsedError = ErrorBodySchema.safeParse(body);
        const code = (parsedError.success ? parsedError.data.error : null) ?? `http_${status}`;
        throw providerErrorOfResponse(status, code);
      }
      if (body === undefined) {
        throw new BankProviderError("invalid_response", "invalid_json", { status });
      }
      const parsed = schema.safeParse(body);
      if (!parsed.success) {
        throw new BankProviderError("invalid_response", "invalid_response", {
          status,
          fieldPaths: fieldPaths(parsed.error),
        });
      }
      return parsed.data;
    }
  }

  const accountPath = (uid: string, resource: string) =>
    `/accounts/${encodeURIComponent(uid)}/${resource}`;

  return {
    async listBanks(country): Promise<BankListing[]> {
      const result = await request(
        { method: "GET", path: "/aspsps", query: { country } },
        z.object({ aspsps: z.array(AspspListingSchema) }),
      );
      return result.aspsps.map((aspsp) => ({
        name: aspsp.name,
        country: aspsp.country,
        maximumConsentValiditySeconds: aspsp.maximum_consent_validity,
        requiredPsuHeaders: aspsp.required_psu_headers ?? [],
        psuTypes: (aspsp.psu_types ?? []).filter(
          (value): value is "personal" | "business" => value === "personal" || value === "business",
        ),
        beta: aspsp.beta ?? false,
      }));
    },

    async startAuthorization(input) {
      const result = await request(
        {
          method: "POST",
          path: "/auth",
          body: {
            access: { valid_until: input.validUntil },
            aspsp: { name: input.bank.name, country: input.bank.country },
            state: input.state,
            redirect_url: input.redirectUrl,
            psu_type: "personal",
          },
        },
        StartAuthorizationSchema,
      );
      return { url: result.url };
    },

    async createSession(code): Promise<CreatedSession> {
      const result = await request({ method: "POST", path: "/sessions", body: { code } }, CreatedSessionSchema);
      return {
        sessionId: result.session_id,
        bank: result.aspsp,
        psuType: result.psu_type,
        validUntil: result.access.valid_until,
        accounts: result.accounts.map(toAccount),
      };
    },

    async getSession(sessionId): Promise<SessionInfo> {
      const result = await request(
        { method: "GET", path: `/sessions/${encodeURIComponent(sessionId)}` },
        SessionSchema,
      );
      return {
        status: result.status,
        bank: result.aspsp,
        psuType: result.psu_type,
        validUntil: result.access.valid_until,
        accounts: result.accounts_data.map((account) => ({
          uid: account.uid,
          identificationHash: account.identification_hash,
        })),
      };
    },

    async deleteSession(sessionId) {
      await request(
        { method: "DELETE", path: `/sessions/${encodeURIComponent(sessionId)}` },
        z.unknown(),
      );
    },

    async listTransactions(accountUid, options = {}): Promise<BankTransaction[]> {
      const transactions: BankTransaction[] = [];
      const seenKeys = new Set<string>();
      let continuationKey: string | undefined;
      for (let page = 0; page < MAX_TRANSACTION_PAGES; page += 1) {
        if (page > 0) {
          options.beforeNextPage?.();
        }
        const result = await request(
          {
            method: "GET",
            path: accountPath(accountUid, "transactions"),
            query: {
              date_from: options.dateFrom,
              date_to: options.dateTo,
              continuation_key: continuationKey,
              transaction_status: "BOOK",
              strategy: "default",
            },
            psuHeaders: options.psuHeaders,
          },
          TransactionsPageSchema,
        );
        transactions.push(...result.transactions.map(toTransaction));
        if (transactions.length > MAX_TRANSACTIONS) {
          throw new BankProviderError("failed", "transaction_limit_exceeded");
        }
        const next = result.continuation_key ?? null;
        if (next === null) {
          return transactions;
        }
        if (seenKeys.has(next)) {
          throw new BankProviderError("invalid_response", "pagination_loop");
        }
        seenKeys.add(next);
        continuationKey = next;
      }
      throw new BankProviderError("failed", "transaction_page_limit_exceeded");
    },

    async getBalances(accountUid, options = {}): Promise<BankBalance[]> {
      const result = await request(
        { method: "GET", path: accountPath(accountUid, "balances"), psuHeaders: options.psuHeaders },
        BalancesSchema,
      );
      return result.balances.map((balance) => ({
        name: balance.name,
        amount: balance.balance_amount,
        balanceType: balance.balance_type,
        referenceDate: balance.reference_date ?? null,
        lastChangeDateTime: balance.last_change_date_time ?? null,
      }));
    },

    async getAccountDetails(accountUid, options = {}): Promise<ProviderAccount> {
      const result = await request(
        { method: "GET", path: accountPath(accountUid, "details"), psuHeaders: options.psuHeaders },
        AccountResourceSchema,
      );
      return toAccount(result);
    },
  };
}
