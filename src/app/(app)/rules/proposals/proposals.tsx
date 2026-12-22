// The page "Propozycje z historii": the proposals of rules worked out from the
// approved history now; the result of a proposal just accepted is a toast. This
// part reads the data; the view itself is in src/components/rules/.
//
// Render it inside a <Suspense> boundary: it reads the session and the
// database at request time.

import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { RuleProposalList } from "@/components/rules/rule-proposals";
import { verifySession } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { listRuleProposals } from "@/lib/rules/proposals";

export function Proposals() {
  return (
    <section aria-label="Propozycje reguł z historii">
      <ProposalsContent />
    </section>
  );
}

async function ProposalsContent() {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  const proposals = await listRuleProposals(result.db);
  return <RuleProposalList proposals={proposals} />;
}
