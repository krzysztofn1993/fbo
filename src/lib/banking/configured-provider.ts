// The bank intermediary of the running app: the client of Enable Banking for
// the configuration in the environment, or the names of the variables that
// are missing or cannot be used, which the page of banks shows. A key file
// that cannot be read counts as an invalid `ENABLE_BANKING_KEY_FILE`. Nothing
// is read at import time.
//
// Loaded by the Next server and by plain `node` (the scheduler), so it
// imports only packages and relative `.ts` paths.

import type { Env } from "../env.ts";
import { readBankProviderConfig } from "./config.ts";
import { createEnableBankingClient } from "./enable-banking.ts";
import type { BankProvider } from "./provider.ts";
import { BankProviderConfigError } from "./provider-errors.ts";

export type ConfiguredBankProvider =
  | { ok: true; provider: BankProvider; redirectUrl: string }
  | { ok: false; missing: string[]; invalid: string[] };

/** The intermediary configured by `env`, or the variables to set. */
export function configuredBankProvider(env: Env = process.env): ConfiguredBankProvider {
  const result = readBankProviderConfig(env);
  if (!result.ok) {
    return result;
  }
  try {
    return {
      ok: true,
      provider: createEnableBankingClient(result.config),
      redirectUrl: result.config.redirectUrl,
    };
  } catch (error) {
    if (error instanceof BankProviderConfigError) {
      return { ok: false, missing: [], invalid: [error.variable] };
    }
    throw error;
  }
}
