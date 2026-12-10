// The page "Nowa reguła": the form of a rule with the categories a part can be
// approved in (with the labels their parts use) and the accounts. This part
// reads the data; the form itself is in src/components/rules/.
//
// Render it inside a <Suspense> boundary: it reads the session and the
// database at request time.

import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { RuleForm } from "@/components/rules/rule-form";
import { verifySession } from "@/lib/auth/dal";
import { categoryApprovalOptions } from "@/lib/catalog/category-options";
import { listAccounts, listCategoryTree, listLabeledCategoryLabels } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";

export function NewRule() {
  return (
    <section aria-label="Nowa reguła">
      <NewRuleContent />
    </section>
  );
}

async function NewRuleContent() {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  const { db } = result;

  const [tree, labels, accounts] = await Promise.all([
    listCategoryTree(db),
    listLabeledCategoryLabels(db),
    listAccounts(db),
  ]);
  return (
    <RuleForm
      options={categoryApprovalOptions(tree, labels)}
      accounts={accounts.map(({ id, name }) => ({ id, name }))}
    />
  );
}
