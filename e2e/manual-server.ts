// The environment of the manual checks, in one command (`npm run e2e:manual`,
// after `npm run build`): recreates the `_e2e` database with the made-up data
// of the browser tests (`e2e/global-setup.ts`, which also writes the made-up
// key of the application to `test-results/`), starts the fake bank
// intermediary on 127.0.0.1 (`FAKE_BANK_SCENARIO`, `default` when not set) and
// the production build on `E2E_PORT` with the same variables as Playwright,
// and stops both on Ctrl+C. Sign in with the test account of
// `e2e/fixtures/test-account.ts`. For manual checks only, never a real
// instance.
//
// Run with plain `node`, so it imports only packages and relative `.ts`
// paths, uses erasable syntax only and never `import.meta`.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";

import { bankProviderEnv, e2ePort, fakeBankPort } from "./e2e-env.ts";
import { isFakeBankScenarioName } from "../src/lib/banking/fake-provider.ts";
import { startFakeBankServer } from "./fake-bank-provider.ts";
import { passwordHash, username } from "./fixtures/test-account.ts";
import globalSetup, { e2eChatDatabaseUrl, e2eDatabaseUrl } from "./global-setup.ts";

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

async function main(): Promise<void> {
  const port = e2ePort();
  const fakePort = fakeBankPort(port);
  const scenario = process.env.FAKE_BANK_SCENARIO || "default";
  if (!isFakeBankScenarioName(scenario)) {
    fail(`FAKE_BANK_SCENARIO names no scenario of the fake: ${scenario}`);
  }

  await globalSetup();
  const fake = await startFakeBankServer({ port: fakePort, scenario }).catch(() =>
    fail(`The fake bank intermediary cannot listen on 127.0.0.1:${fakePort}.`),
  );
  process.stdout.write(`Fake bank intermediary (${scenario}) at ${fake.url}\n`);

  const app = spawn("npm", ["run", "start", "--", "--port", String(port)], {
    stdio: "inherit",
    env: {
      ...process.env,
      ADMIN_USERNAME: username,
      ADMIN_PASSWORD_HASH: passwordHash,
      SESSION_SECRET: randomBytes(32).toString("base64url"),
      SESSION_COOKIE_SECURE: "true",
      DATABASE_URL: e2eDatabaseUrl(),
      // Set here, or `next start` would take them from `.env.local`: the chat
      // would then answer about the real data behind the public test account.
      // The model is off unless the shell of this command names one.
      CHAT_DATABASE_URL: e2eChatDatabaseUrl(),
      MODEL_BASE_URL: process.env.MODEL_BASE_URL ?? "",
      MODEL_NAME: process.env.MODEL_NAME ?? "",
      MODEL_API_KEY: process.env.MODEL_API_KEY ?? "",
      ...bankProviderEnv(port, fakePort),
    },
  });
  process.stdout.write(
    `App at http://localhost:${port} (sign in as ${username}); Ctrl+C stops both.\n`,
  );

  let stopping = false;
  const stop = () => {
    if (stopping) {
      return;
    }
    stopping = true;
    if (app.exitCode === null) {
      app.kill("SIGTERM");
    }
    fake.close().finally(() => process.exit(0));
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  app.once("exit", (code) => {
    if (!stopping) {
      process.stderr.write(`The app stopped (exit code ${code ?? "none"}).\n`);
      stop();
    }
  });
}

main().catch((error: unknown) => {
  fail(`The manual environment did not start: ${error instanceof Error ? error.message : String(error)}`);
});
