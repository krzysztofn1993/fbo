import { notFound } from "next/navigation";
import { Suspense } from "react";

import {
  AccountMergeForm,
  AccountMergeSkeleton,
  NoMergeTargets,
} from "@/components/accounts/account-merge";
import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { verifySession } from "@/lib/auth/dal";
import { previewAccountMerge } from "@/lib/catalog/merge-queries";
import { getAccount, listAccounts } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import { AccountIdSchema } from "@/lib/ids";

// The merge of an account into another of the same currency, reached from the
// edit page of the account. The account to merge into is chosen in the
// address (`?target=<ID>`), so the preview is counted here when the page is
// shown, and the form sends the numbers shown back to the action.
//
// No generateStaticParams: the IDs are known only at request time, and with
// Cache Components an empty list fails the build.

type Params = PageProps<"/accounts/[id]/merge">["params"];
type SearchParams = PageProps<"/accounts/[id]/merge">["searchParams"];

export default function MergeAccountPage({ params, searchParams }: PageProps<"/accounts/[id]/merge">) {
  return (
    <>
      <PageHeader
        title="Scalanie kont"
        description="Wybierz konto, z którym scalisz to konto, sprawdź skutki i potwierdź."
        back={{ href: "/accounts", label: "← Konta" }}
      />
      {/* The session, the ID, the query string and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<AccountMergeSkeleton />}>
        <MergeAccount params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function MergeAccount({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  const { db } = result;

  // A malformed ID and an unknown one end in the same place: not-found.tsx.
  const id = AccountIdSchema.safeParse((await params).id);
  if (!id.success) {
    notFound();
  }
  const [source, accounts] = await Promise.all([getAccount(db, id.data), listAccounts(db)]);
  if (source === null) {
    notFound();
  }
  const targets = accounts.filter(
    (account) => account.id !== source.id && account.currency === source.currency,
  );
  if (targets.length === 0) {
    return <NoMergeTargets source={source} />;
  }

  const target = (await searchParams).target;
  const chosen = typeof target === "string" && target !== "" ? target : null;
  // An ID that is no ID of an account names no account there is.
  const targetId = chosen === null ? null : AccountIdSchema.safeParse(chosen);
  const preview =
    targetId === null
      ? null
      : targetId.success
        ? await previewAccountMerge(db, source.id, targetId.data)
        : ({ ok: false, reason: "not-found" } as const);
  return (
    <AccountMergeForm source={source} targets={targets} chosenId={chosen} preview={preview} />
  );
}
