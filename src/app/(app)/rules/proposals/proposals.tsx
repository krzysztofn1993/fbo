// The page "Propozycje z historii": the proposals of rules worked out from the
// approved history now, and the result of a proposal just accepted
// (`?accepted=N&conflicts=M`, or `?accepted=failed` when its suggestions were
// not counted). This part reads the data; the view itself is in
// src/components/rules/.
//
// Render it inside a <Suspense> boundary: it reads the session, the query
// string and the database at request time.

import { z } from "zod";

import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { type RuleProposalNotice, RuleProposalList } from "@/components/rules/rule-proposals";
import { verifySession } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { listRuleProposals } from "@/lib/rules/proposals";

type SearchParams = PageProps<"/rules/proposals">["searchParams"];

// Each parameter is one value; a repeated key (an array) or a malformed value
// is no result.
const CountParamSchema = z
  .string()
  .regex(/^\d{1,7}$/)
  .transform(Number)
  .optional()
  .catch(undefined);

function noticeOf(params: Awaited<SearchParams>): RuleProposalNotice | null {
  if (params.accepted === "failed") {
    return { status: "suggestions-failed" };
  }
  const created = CountParamSchema.parse(params.accepted);
  if (created === undefined) {
    return null;
  }
  return { status: "accepted", created, conflicts: CountParamSchema.parse(params.conflicts) ?? 0 };
}

export function Proposals({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section aria-label="Propozycje reguł z historii">
      <ProposalsContent searchParams={searchParams} />
    </section>
  );
}

async function ProposalsContent({ searchParams }: { searchParams: SearchParams }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  const params = await searchParams;
  const proposals = await listRuleProposals(result.db);
  return <RuleProposalList proposals={proposals} notice={noticeOf(params)} />;
}
