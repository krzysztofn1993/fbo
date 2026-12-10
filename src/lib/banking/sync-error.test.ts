import { describe, expect, it } from "vitest";

import { syncErrorKind } from "@/lib/banking/sync-error";
import { sanitizeErrorCode } from "@/lib/banking/provider-errors";

describe("syncErrorKind", () => {
  it("names the codes of the app and of the client of the intermediary", () => {
    expect(syncErrorKind("time_budget")).toBe("time_budget");
    expect(syncErrorKind("lock_lost")).toBe("lock_lost");
    expect(syncErrorKind("assignment_changed")).toBe("assignment_changed");
    expect(syncErrorKind("entry_identity_conflict")).toBe("entry_conflict");
    expect(syncErrorKind("consent_expired")).toBe("reconnect");
    expect(syncErrorKind("timeout")).toBe("unavailable");
    expect(syncErrorKind("network_error")).toBe("unavailable");
    expect(syncErrorKind("invalid_json")).toBe("invalid_response");
    expect(syncErrorKind("pagination_loop")).toBe("invalid_response");
    expect(syncErrorKind("transaction_page_limit_exceeded")).toBe("too_many_transactions");
  });

  it("recognises the codes of the intermediary by their shape, as they are stored", () => {
    expect(syncErrorKind(sanitizeErrorCode("ASPSP_RATE_LIMIT_EXCEEDED"))).toBe("rate_limited");
    expect(syncErrorKind("http_429")).toBe("rate_limited");
    expect(syncErrorKind("session_expired")).toBe("reconnect");
    expect(syncErrorKind(sanitizeErrorCode("EXPIRED_SESSION"))).toBe("reconnect");
    expect(syncErrorKind("http_401")).toBe("reconnect");
    expect(syncErrorKind("service_unavailable")).toBe("unavailable");
    expect(syncErrorKind("http_503")).toBe("unavailable");
  });

  it("gives `other` for anything else", () => {
    expect(syncErrorKind("unexpected_error")).toBe("other");
    expect(syncErrorKind("failed")).toBe("other");
    expect(syncErrorKind("http_400")).toBe("other");
  });
});
