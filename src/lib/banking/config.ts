// Reads and checks the configuration of the bank intermediary (Enable
// Banking) from environment variables.
//
// Nothing is read at import time. A missing or invalid configuration is a
// state the page of banks shows (which variables to set), not an exception.
// Problems name the variables only, never their values. The key file is read
// when the client is created (`createEnableBankingClient`), not here.
//
// Loaded by plain `node` (the scheduler), so it imports only packages and
// relative `.ts` paths.

import { z } from "zod";

import type { Env } from "../env.ts";

/** The API of Enable Banking, used when `ENABLE_BANKING_BASE_URL` is not set. */
export const DEFAULT_ENABLE_BANKING_BASE_URL = "https://api.enablebanking.com";

/** The path the bank returns to: the page that bounces to the authorization (`/bank-connections/callback`). */
export const BANK_CALLBACK_PATH = "/bank-connections/callback";

export type BankProviderConfig = {
  /** The ID of the application at the intermediary, the `kid` of its tokens. */
  appId: string;
  /** Path to the private key of the application, in PEM format. */
  keyFile: string;
  redirectUrl: string;
  baseUrl: string;
};

export type BankProviderConfigResult =
  | { ok: true; config: BankProviderConfig }
  | {
      ok: false;
      /** Required variables that are not set or blank. */
      missing: string[];
      /** Variables set to a value that cannot be used. */
      invalid: string[];
    };

const VARIABLES = [
  "ENABLE_BANKING_APP_ID",
  "ENABLE_BANKING_KEY_FILE",
  "ENABLE_BANKING_REDIRECT_URL",
  "ENABLE_BANKING_BASE_URL",
] as const;

type Variable = (typeof VARIABLES)[number];

const OPTIONAL: ReadonlySet<Variable> = new Set(["ENABLE_BANKING_BASE_URL"]);

function parsedUrl(value: string): URL | null {
  return URL.canParse(value) ? new URL(value) : null;
}

/** An absolute URL without credentials, query or fragment. */
function plainUrl(url: URL): boolean {
  return url.username === "" && url.password === "" && url.search === "" && url.hash === "";
}

/** The address the bank returns to: HTTPS, or HTTP on `localhost`, at the callback path. */
function validRedirectUrl(value: string): boolean {
  const url = parsedUrl(value);
  if (url === null || !plainUrl(url) || url.pathname !== BANK_CALLBACK_PATH) {
    return false;
  }
  return url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "localhost");
}

/** The hosts of this machine, the only ones the signed token may reach without TLS. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The API address: HTTPS, or HTTP on this machine (a fake), without credentials, query or fragment. */
function validBaseUrl(value: string): boolean {
  const url = parsedUrl(value);
  return (
    url !== null &&
    plainUrl(url) &&
    (url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname)))
  );
}

/** The schema of each variable, applied to a value that is set and not blank. */
const SCHEMAS: Record<Variable, z.ZodType<string>> = {
  ENABLE_BANKING_APP_ID: z.guid(),
  ENABLE_BANKING_KEY_FILE: z.string(),
  ENABLE_BANKING_REDIRECT_URL: z.string().refine(validRedirectUrl),
  ENABLE_BANKING_BASE_URL: z.string().refine(validBaseUrl),
};

/**
 * The configuration of the intermediary from `env`, or the names of the
 * variables that are missing and of those that are invalid, each in a fixed
 * order. A blank value counts as not set.
 */
export function readBankProviderConfig(env: Env = process.env): BankProviderConfigResult {
  const missing: string[] = [];
  const invalid: string[] = [];
  const values = new Map<Variable, string>();
  for (const name of VARIABLES) {
    const value = env[name]?.trim() ?? "";
    if (value === "") {
      if (!OPTIONAL.has(name)) {
        missing.push(name);
      }
    } else {
      const parsed = SCHEMAS[name].safeParse(value);
      if (parsed.success) {
        values.set(name, parsed.data);
      } else {
        invalid.push(name);
      }
    }
  }
  if (missing.length > 0 || invalid.length > 0) {
    return { ok: false, missing, invalid };
  }
  return {
    ok: true,
    config: {
      appId: values.get("ENABLE_BANKING_APP_ID") ?? "",
      keyFile: values.get("ENABLE_BANKING_KEY_FILE") ?? "",
      redirectUrl: values.get("ENABLE_BANKING_REDIRECT_URL") ?? "",
      baseUrl: values.get("ENABLE_BANKING_BASE_URL") ?? DEFAULT_ENABLE_BANKING_BASE_URL,
    },
  };
}
