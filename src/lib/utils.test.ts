import { describe, expect, it } from "vitest";

import { cn } from "@/lib/utils";

describe("cn", () => {
  it("lets the last of two conflicting utilities win", () => {
    expect(cn("px-2", "px-4")).toBe("px-4");
    expect(cn("bg-background", "bg-card")).toBe("bg-card");
  });

  it("keeps the theme's page title size next to a text colour", () => {
    expect(cn("text-page-title", "text-muted-foreground")).toBe(
      "text-page-title text-muted-foreground",
    );
  });

  it("treats the page title size as a font size", () => {
    expect(cn("text-sm", "text-page-title")).toBe("text-page-title");
  });
});

describe("cn with the lead amount size", () => {
  it("keeps the lead amount size next to a text colour", () => {
    expect(cn("text-amount-lead", "text-income", "text-foreground")).toBe(
      "text-amount-lead text-foreground",
    );
  });

  it("treats the lead amount size as a font size", () => {
    expect(cn("text-lg", "text-amount-lead")).toBe("text-amount-lead");
  });
});
