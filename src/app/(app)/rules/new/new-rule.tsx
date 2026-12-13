// The page "Nowa reguła": the form of a rule with the categories a part can be
// approved in (with the labels their parts use) and the accounts. Opened with
// `?from=<transaction ID>` ("Zapamiętaj jako regułę" on the details of an
// approved transaction), the form starts filled from that transaction, with
// its preview counted here; a transaction that is not there or no rule can be
// made from gives the empty form with a note. This part reads the data; the
// form itself is in src/components/rules/.
//
// Render it inside a <Suspense> boundary: it reads the session, the query
// string and the database at request time.

import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { RuleForm, type RuleFormSource } from "@/components/rules/rule-form";
import { verifySession } from "@/lib/auth/dal";
import { categoryApprovalOptions } from "@/lib/catalog/category-options";
import { listAccounts, listCategoryTree, listLabeledCategoryLabels } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import { TransactionIdSchema } from "@/lib/ids";
import { ruleFromTransaction } from "@/lib/rules/preview";
import { ruleFormValuesFrom } from "@/lib/rules/rule-action-state";

type SearchParams = PageProps<"/rules/new">["searchParams"];

// One value; a repeated key (an array) or a malformed value is not a transaction.
const FromParamSchema = TransactionIdSchema.optional().catch(undefined);

export function NewRule({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section aria-label="Nowa reguła">
      <NewRuleContent searchParams={searchParams} />
    </section>
  );
}

async function NewRuleContent({ searchParams }: { searchParams: SearchParams }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  const { db } = result;

  const params = await searchParams;
  const asked = params.from !== undefined;
  const from = FromParamSchema.parse(params.from);

  const [tree, labels, accounts, rule] = await Promise.all([
    listCategoryTree(db),
    listLabeledCategoryLabels(db),
    listAccounts(db),
    from === undefined ? null : ruleFromTransaction(db, from),
  ]);
  const source: RuleFormSource | null =
    rule === null
      ? null
      : {
          transactionId: rule.transactionId,
          values: ruleFormValuesFrom(rule),
          preview: rule.preview,
        };
  return (
    <RuleForm
      // A new source starts a new form, with its own state.
      key={source?.transactionId ?? "empty"}
      options={categoryApprovalOptions(tree, labels)}
      accounts={accounts.map(({ id, name }) => ({ id, name }))}
      source={source}
      sourceUnavailable={asked && source === null}
    />
  );
}
