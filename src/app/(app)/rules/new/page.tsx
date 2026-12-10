import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { RuleFormSkeleton } from "@/components/rules/rule-form";
import { ruleFormTexts } from "@/i18n/pl";

import { NewRule } from "./new-rule";

export default function NewRulePage({ searchParams }: PageProps<"/rules/new">) {
  return (
    <>
      <PageHeader
        title={ruleFormTexts.title}
        description={ruleFormTexts.description}
        back={{ href: "/rules", label: ruleFormTexts.back }}
      />
      {/* The form reads the session, the query string and the categories and
          accounts at request time. */}
      <Suspense fallback={<RuleFormSkeleton />}>
        <NewRule searchParams={searchParams} />
      </Suspense>
    </>
  );
}
