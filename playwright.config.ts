import { randomBytes } from "node:crypto";

import { defineConfig, devices } from "@playwright/test";
import { z } from "zod";

import { passwordHash, username } from "./e2e/fixtures/test-account";
import { e2eDatabaseUrl } from "./e2e/global-setup";

// Another server may already listen on the default port on a shared machine,
// and outside CI an existing server is reused, so the port can be overridden.
const PortSchema = z.coerce.number().int().min(1024).max(65535).default(3100);
const port = PortSchema.safeParse(process.env.E2E_PORT || undefined);
if (!port.success) {
  throw new Error("E2E_PORT must be a port number from 1024 to 65535");
}
const PORT = port.data;
const BASE_URL = `http://localhost:${PORT}`;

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
  webServer: {
    // Serves the production build, so `npm run build` has to run first.
    command: `npm run start -- --port ${PORT}`,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    // Values passed to the process take precedence over a local `.env.local`.
    env: {
      ADMIN_USERNAME: username,
      ADMIN_PASSWORD_HASH: passwordHash,
      SESSION_SECRET: sessionSecret,
      SESSION_COOKIE_SECURE: "true",
      DATABASE_URL: e2eDatabaseUrl(),
    },
  },
});
