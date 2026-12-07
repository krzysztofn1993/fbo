import { describe, expect, it } from "vitest";

import { COMMENT_MAX_LENGTH, normalizeComment } from "@/lib/transactions/comment";

describe("normalizeComment", () => {
  it("keeps the text with the spaces at its ends trimmed", () => {
    expect(normalizeComment("  zwrot za bilet \n")).toEqual({ ok: true, comment: "zwrot za bilet" });
    expect(normalizeComment("dwie\nlinie")).toEqual({ ok: true, comment: "dwie\nlinie" });
  });

  it("gives no comment for an empty, blank or missing text", () => {
    for (const text of ["", "   ", "\n\t ", null]) {
      expect(normalizeComment(text)).toEqual({ ok: true, comment: null });
    }
  });

  it("accepts the longest comment and refuses one character more, counting characters, not code units", () => {
    expect(normalizeComment("a".repeat(COMMENT_MAX_LENGTH))).toEqual({
      ok: true,
      comment: "a".repeat(COMMENT_MAX_LENGTH),
    });
    expect(normalizeComment("a".repeat(COMMENT_MAX_LENGTH + 1))).toEqual({
      ok: false,
      reason: "comment-too-long",
    });
    // An emoji is two UTF-16 code units, but one character for PostgreSQL.
    expect(normalizeComment("😀".repeat(COMMENT_MAX_LENGTH)).ok).toBe(true);
    expect(normalizeComment("😀".repeat(COMMENT_MAX_LENGTH + 1)).ok).toBe(false);
  });

  it("checks the length after trimming", () => {
    expect(normalizeComment(` ${"a".repeat(COMMENT_MAX_LENGTH)} `).ok).toBe(true);
  });
});
