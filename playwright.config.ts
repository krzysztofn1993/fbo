import { randomBytes } from "node:crypto";

import { defineConfig, devices } from "@playwright/test";

import {
  bankProviderEnv,
  e2ePort,
  fakeBankPort,
  fakeModelEnv,
  fakeModelPort,
} from "./e2e/e2e-env";
import { passwordHash, username } from "./e2e/fixtures/test-account";
import { e2eChatDatabaseUrl, e2eDatabaseUrl } from "./e2e/global-setup";

// Another server may already listen on the default port on a shared machine,
// and outside CI an existing server is reused, so the port can be overridden.
const PORT = e2ePort();
const BASE_URL = `http://localhost:${PORT}`;
// The fake bank intermediary, on 127.0.0.1: another site than the app on
// localhost, as a real bank is, so the return from it is a cross-site
// navigation that leaves out the `SameSite=Strict` session cookie.
const FAKE_BANK_PORT = fakeBankPort(PORT);
// The fake model of `e2e/fake-model-server.ts`, on `E2E_MODEL_PORT` (1 above
// the port of the app by default), so agents sharing a machine pick a free
// pair of ports.
const FAKE_MODEL_PORT = fakeModelPort(PORT);

// A fresh secret on every run, so no session from an earlier run is valid.
const sessionSecret = randomBytes(32).toString("base64url");

export default defineConfig({
  testDir: "e2e",
  // Recreates the `_e2e` database with made-up data before the tests start.
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // On CI also an HTML report, which the workflow uploads with test-results/
  // when a test fails, so that a screenshot diff from the runner can be seen.
  reporter: process.env.CI ? [["dot"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      // The fake intermediary of `e2e/fake-bank-provider.ts`, with the made-up
      // banks of its default scenario.
      command: "node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON e2e/fake-bank-provider.ts",
      url: `http://127.0.0.1:${FAKE_BANK_PORT}/fake-bank/calls`,
      reuseExistingServer: !process.env.CI,
      env: { FAKE_BANK_PORT: String(FAKE_BANK_PORT), FAKE_BANK_SCENARIO: "default" },
    },
    {
      // The fake model, scripted by keywords of the question.
      command: "node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON e2e/fake-model-server.ts",
      url: `http://127.0.0.1:${FAKE_MODEL_PORT}/calls`,
      reuseExistingServer: !process.env.CI,
      env: { FAKE_MODEL_PORT: String(FAKE_MODEL_PORT) },
    },
    {
      // Serves the production build, so `npm run build` has to run first.
      command: `npm run start -- --port ${PORT}`,
      url: BASE_URL,
      reuseExistingServer: !process.env.CI,
      // Values passed to the process take precedence over a local `.env.local`.
      // The key file of the intermediary is written by the global setup.
      env: {
        ADMIN_USERNAME: username,
        ADMIN_PASSWORD_HASH: passwordHash,
        SESSION_SECRET: sessionSecret,
        SESSION_COOKIE_SECURE: "true",
        DATABASE_URL: e2eDatabaseUrl(),
        // The made-up chat role, which the global setup allows to read the views of `chat`.
        CHAT_DATABASE_URL: e2eChatDatabaseUrl(),
        // The model setting points at the fake model.
        ...fakeModelEnv(FAKE_MODEL_PORT),
        ...bankProviderEnv(PORT, FAKE_BANK_PORT),
      },
    },
  ],
});
