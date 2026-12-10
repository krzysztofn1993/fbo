// What the browser tests (`playwright.config.ts`) and the manual checks
// (`e2e/manual-server.ts`) start the app and the fake bank intermediary with:
// the port of the app, the port of the fake, the key of the application at
// the intermediary and the environment of the app; and the port and the
// model setting of the fake model (`e2e/fake-model-server.ts`).
//
// The key pair is made up for each run by the global setup, which runs after
// Playwright has emptied `test-results/`, and written there (ignored by git).
// The fake checks the shape of the token, not its signature, so any key
// works; it is never a key of a real application.
//
// Loaded by Playwright as CommonJS and by plain `node`, so it imports only
// packages and relative `.ts` paths and never uses `import.meta`.

import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { z } from "zod";

import type { Env } from "../src/lib/env.ts";

const PortSchema = z.coerce.number().int().min(1024).max(65535);

/** The port of the app: `E2E_PORT`, 3100 by default. */
export function e2ePort(env: Env = process.env): number {
  const port = PortSchema.default(3100).safeParse(env.E2E_PORT || undefined);
  if (!port.success) {
    throw new Error("E2E_PORT must be a port number from 1024 to 65535");
  }
  return port.data;
}

/** The port of the fake intermediary: `FAKE_BANK_PORT`, or 100 above the port of the app. */
export function fakeBankPort(appPort: number, env: Env = process.env): number {
  const port = PortSchema.optional().safeParse(env.FAKE_BANK_PORT || undefined);
  if (!port.success) {
    throw new Error("FAKE_BANK_PORT must be a port number from 1024 to 65535");
  }
  return port.data ?? appPort + 100;
}

/** The port of the fake model: `E2E_MODEL_PORT`, or 1 above the port of the app. */
export function fakeModelPort(appPort: number, env: Env = process.env): number {
  const port = PortSchema.optional().safeParse(env.E2E_MODEL_PORT || undefined);
  if (!port.success) {
    throw new Error("E2E_MODEL_PORT must be a port number from 1024 to 65535");
  }
  return port.data ?? appPort + 1;
}

/** The variables of the model setting that point the app at the fake model. */
export function fakeModelEnv(modelPort: number): Record<string, string> {
  return { MODEL_BASE_URL: `http://127.0.0.1:${modelPort}`, MODEL_NAME: "fake" };
}

/** The private key of the made-up application, one per port of the app. */
export function bankKeyFile(appPort: number): string {
  return resolve("test-results", `enable-banking-key-${appPort}.pem`);
}

/** Writes a new made-up RSA key pair's private key to `file`, readable by its owner only. */
export function writeBankKey(file: string): void {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
}

/** A made-up ID of the application at the intermediary; the fake accepts any. */
const FAKE_APP_ID = "00000000-0000-4000-8000-0000000000e2";

/** The variables of the intermediary that point the app at the fake. */
export function bankProviderEnv(appPort: number, fakePort: number): Record<string, string> {
  return {
    ENABLE_BANKING_APP_ID: FAKE_APP_ID,
    ENABLE_BANKING_KEY_FILE: bankKeyFile(appPort),
    ENABLE_BANKING_REDIRECT_URL: `http://localhost:${appPort}/bank-connections/callback`,
    ENABLE_BANKING_BASE_URL: `http://127.0.0.1:${fakePort}`,
  };
}
