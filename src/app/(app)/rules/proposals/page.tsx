import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { RuleProposalsSkeleton } from "@/components/rules/rule-proposals";
import { ruleProposalTexts } from "@/i18n/pl";

import { Proposals } from "./proposals";

export default function RuleProposalsPage() {
  return (
    <>
      <PageHeader
        title={ruleProposalTexts.title}
        titleTerm="ruleProposals"
        description={ruleProposalTexts.description}
        back={{ href: "/rules", label: ruleProposalTexts.back }}
      />
      {/* The proposals read the session and the data at request time. */}
      <Suspense fallback={<RuleProposalsSkeleton />}>
        <Proposals />
      </Suspense>
    </>
  );
}
