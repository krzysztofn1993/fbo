// The page "Reguły": "Zastosuj reguły", which runs the suggestions of
// categories (with the warning of `?suggestions=failed` after a rule whose
// suggestions were not counted), the link to the proposals of rules out of
// the history with their number, and the rules not deleted in the order they
// are tried, each with what it matches, its target and whether it is to fix,
// narrowed by the address to the rules of one category (`?category=`) or to
// those to fix (`?problem=1`). This part reads the data; the view itself is in
// src/components/rules/.
//
// Render it inside a <Suspense> boundary: it reads the session, the query
// string and the database at request time.

import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { ApplyRulesForm } from "@/components/rules/apply-rules-form";
import { RuleList, type RuleListFilter } from "@/components/rules/rule-list";
import { verifySession } from "@/lib/auth/dal";
import { categoryFilterOptions } from "@/lib/catalog/category-options";
import { listCategoryTree } from "@/lib/catalog/queries";
import { dayInWarsaw } from "@/lib/dates/day";
import { getDb } from "@/lib/db/client";
import { CategoryIdSchema } from "@/lib/ids";
import { listRuleProposals } from "@/lib/rules/proposals";
import { countRuleProblems, listRules } from "@/lib/rules/queries";

// Each parameter is one value; a repeated key (an array), an empty or a
// malformed value is no filter.
const CategoryParamSchema = CategoryIdSchema.optional().catch(undefined);

type SearchParams = PageProps<"/rules">["searchParams"];

export function Rules({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section aria-label="Lista reguł">
      <RulesContent searchParams={searchParams} />
    </section>
  );
}

async function RulesContent({ searchParams }: { searchParams: SearchParams }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  const { db } = result;

  const params = await searchParams;
  const categoryId = CategoryParamSchema.parse(params.category);
  const problemOnly = params.problem === "1";

  const [rules, problems, proposals, tree] = await Promise.all([
    listRules(db, { deleted: false, categoryId, problemOnly }),
    countRuleProblems(db),
    listRuleProposals(db),
    categoryId === undefined ? null : listCategoryTree(db),
  ]);
  const filter: RuleListFilter = { problemOnly };
  if (categoryId !== undefined && tree !== null) {
    filter.category =
      categoryFilterOptions(tree).find((option) => option.id === categoryId)?.label ?? null;
  }

  return (
    <div className="flex flex-col gap-6">
      <ApplyRulesForm failedAfterRule={params.suggestions === "failed"} />
      <RuleList
        rules={rules.map((rule) => ({
          id: rule.id,
          kind: rule.kind,
          match: rule.match,
          categoryId: rule.categoryId,
          categoryPath: rule.categoryPath,
          label: rule.label,
          reportingClass: rule.reportingClass,
          priority: rule.priority,
          direction: rule.direction,
          accountId: rule.accountId,
          accountName: rule.accountName,
          origin: rule.origin,
          usageCount: rule.usageCount,
          problem: rule.problem,
          lastUsedOn: rule.lastUsedAt === null ? null : dayInWarsaw(rule.lastUsedAt),
        }))}
        filter={filter}
        problems={problems}
        proposals={proposals.length}
      />
    </div>
  );
}
