// The number of open proposals of the chat (pending, stale ones included) as a
// badge after "Propozycje" in the menu, so a proposal waiting for a decision
// is easy to find. Reads the session and the database, so the layout renders
// it inside <Suspense> without a fallback; there is no badge without a
// database, with no open proposal, or when the count cannot be read (the
// shell must not fail with it).

import { DrizzleQueryError } from "drizzle-orm";
import { unstable_rethrow } from "next/navigation";

import { Badge } from "@/components/ui/badge";
import { proposalTexts } from "@/i18n/pl";
import { verifySession } from "@/lib/auth/dal";
import { countOpenProposals } from "@/lib/chat/proposal-queries";
import { getDb } from "@/lib/db/client";

/** The badge of `count` open proposals; the link it is in names it for a screen reader. */
export function OpenProposalsBadge({ count }: { count: number }) {
  return (
    <Badge className="ml-auto tabular-nums">
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{proposalTexts.openCount(count)}</span>
    </Badge>
  );
}

export async function OpenProposalsCount() {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return null;
  }
  let count: number;
  try {
    count = await countOpenProposals(result.db);
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      "Counting the open chat proposals failed:",
      error instanceof DrizzleQueryError ? error.cause : error,
    );
    return null;
  }
  return count > 0 ? <OpenProposalsBadge count={count} /> : null;
}
