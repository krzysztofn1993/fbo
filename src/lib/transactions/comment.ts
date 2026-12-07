// The comment of a transaction: a free note of the user, kept as typed with
// the spaces at its ends trimmed, at most `COMMENT_MAX_LENGTH` characters
// (code points, as PostgreSQL's `char_length` counts them, so the check here
// and `transactions_comment_check` agree). An empty or blank comment is no
// comment and is stored as null. The history records only that a comment was
// added, changed or removed, never its text.
//
// Loaded by the database tests, the migration from the old version and the
// browser, so it imports nothing.

export const COMMENT_MAX_LENGTH = 1000;

export type CommentResult =
  | { ok: true; comment: string | null }
  | { ok: false; reason: "comment-too-long" };

/** The comment to store for `text`: trimmed, null when blank, refused when too long. */
export function normalizeComment(text: string | null): CommentResult {
  const trimmed = (text ?? "").trim();
  if (trimmed === "") {
    return { ok: true, comment: null };
  }
  if ([...trimmed].length > COMMENT_MAX_LENGTH) {
    return { ok: false, reason: "comment-too-long" };
  }
  return { ok: true, comment: trimmed };
}
