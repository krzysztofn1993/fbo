import { Suspense } from "react";

import { NewAccountForm } from "@/components/accounts/account-form";
import { AccountFormSkeleton } from "@/components/accounts/account-form-skeleton";
import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { verifySession } from "@/lib/auth/dal";
import { listPeople } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";

export default function NewAccountPage() {
  return (
    <>
      <PageHeader
        title="Nowe konto"
        description="Walutę konta można zmienić tylko, dopóki nie ma ono transakcji."
        back={{ href: "/accounts", label: "← Konta" }}
      />
      {/* The session and the people are read at request time, inside this boundary. */}
      <Suspense fallback={<AccountFormSkeleton />}>
        <NewAccount />
      </Suspense>
    </>
  );
}

async function NewAccount() {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }

  const people = await listPeople(result.db);
  return <NewAccountForm people={people} />;
}
