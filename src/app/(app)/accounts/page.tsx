import { Plus } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { AccountList, AccountListSkeleton } from "@/components/accounts/account-list";
import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { NoAccounts } from "@/components/no-accounts";
import { Button } from "@/components/ui/button";
import { verifySession } from "@/lib/auth/dal";
import { listAccounts } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";

export default function AccountsPage() {
  return (
    <>
      <PageHeader
        title="Konta"
        description="Każde konto ma własną walutę i zakres raportowania."
        actions={
          <Button asChild>
            <Link href="/accounts/new">
              <Plus aria-hidden="true" data-icon="inline-start" />
              Dodaj konto
            </Link>
          </Button>
        }
      />
      {/* The session and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<AccountListSkeleton />}>
        <Accounts />
      </Suspense>
    </>
  );
}

async function Accounts() {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }

  const accounts = await listAccounts(result.db);
  if (accounts.length === 0) {
    return <NoAccounts />;
  }
  return <AccountList accounts={accounts} />;
}
