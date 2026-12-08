import { describe, expect, it } from "vitest";

import { isOpenPath, OPEN_PATHS } from "@/lib/auth/open-paths";

describe("isOpenPath", () => {
  it("opens the bounce of the return from a bank only", () => {
    expect(OPEN_PATHS).toEqual(["/bank-connections/callback"]);
    expect(isOpenPath("/bank-connections/callback")).toBe(true);
  });

  it("keeps the authorization, the pages of banks and similar paths behind the session", () => {
    for (const path of [
      "/bank-connections/authorize",
      "/bank-connections",
      "/bank-connections/",
      "/bank-connections/callback/",
      "/bank-connections/callback/x",
      "/bank-connections/callbacks",
      "/Bank-connections/callback",
      "/bank-connections/CALLBACK",
      "/x/bank-connections/callback",
      "/login",
      "/",
    ]) {
      expect(isOpenPath(path), path).toBe(false);
    }
  });
});
