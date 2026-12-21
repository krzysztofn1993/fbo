import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { RuleProposalsSkeleton } from "@/components/rules/rule-proposals";
import { ruleProposalTexts } from "@/i18n/pl";

import { Proposals } from "./proposals";

export default function RuleProposalsPage({ searchParams }: PageProps<"/rules/proposals">) {
  return (
    <>
      <PageHeader
        title={ruleProposalTexts.title}
        titleTerm="ruleProposals"
        description={ruleProposalTexts.description}
        back={{ href: "/rules", label: ruleProposalTexts.back }}
      />
      {/* The proposals read the session, the query string and the data at request time. */}
      <Suspense fallback={<RuleProposalsSkeleton />}>
        <Proposals searchParams={searchParams} />
      </Suspense>
    </>
  );
}
