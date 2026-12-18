import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { AddRuleLink, RulesSkeleton } from "@/components/rules/rule-list";
import { rulesPageTexts } from "@/i18n/pl";

import { Rules } from "./rules";

export default function RulesPage({ searchParams }: PageProps<"/rules">) {
  return (
    <>
      <PageHeader
        title={rulesPageTexts.title}
        titleTerm="classificationRules"
        description={rulesPageTexts.description}
        actions={<AddRuleLink />}
      />
      {/* The rules read the session, the query string and the data at request time. */}
      <Suspense fallback={<RulesSkeleton />}>
        <Rules searchParams={searchParams} />
      </Suspense>
    </>
  );
}
