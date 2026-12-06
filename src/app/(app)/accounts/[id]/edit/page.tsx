import { notFound } from "next/navigation";
import { Suspense } from "react";

import { EditAccountForms } from "@/components/accounts/account-form";
import { AccountFormSkeleton } from "@/components/accounts/account-form-skeleton";
import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { verifySession } from "@/lib/auth/dal";
import { accountEditImpact, getAccount, listPeople } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import { AccountIdSchema } from "@/lib/ids";

// No generateStaticParams: the IDs are known only at request time, and with
// Cache Components an empty list fails the build.

type Params = PageProps<"/accounts/[id]/edit">["params"];

export default function EditAccountPage({ params }: PageProps<"/accounts/[id]/edit">) {
  return (
    <>
      <PageHeader title="Konto" back={{ href: "/accounts", label: "← Konta" }} />
      {/* The session, the ID and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<AccountFormSkeleton withDelete />}>
        <EditAccount params={params} />
      </Suspense>
    </>
  );
}

async function EditAccount({ params }: { params: Params }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }

  // A malformed ID and an unknown one end in the same place: not-found.tsx.
  const id = AccountIdSchema.safeParse((await params).id);
  if (!id.success) {
    notFound();
  }
  const account = await getAccount(result.db, id.data);
  if (account === null) {
    notFound();
  }
  const [impact, people] = await Promise.all([
    accountEditImpact(result.db, id.data),
    listPeople(result.db),
  ]);
  return <EditAccountForms account={account} impact={impact} people={people} />;
}
