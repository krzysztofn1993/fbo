import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { verifySession } from "@/lib/auth/dal";
import { listAccounts } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import { accountTypeNames, reportingScopeNames } from "@/i18n/pl";

export default function AccountsPage() {
  return (
    <>
      <PageHeader title="Konta" />
      {/* The session and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <AccountList />
      </Suspense>
    </>
  );
}

async function AccountList() {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <p className="text-zinc-700 dark:text-zinc-300">Baza danych nie jest skonfigurowana.</p>;
  }

  const accounts = await listAccounts(result.db);
  if (accounts.length === 0) {
    return (
      <p className="text-zinc-700 dark:text-zinc-300">
        Nie ma jeszcze żadnych kont. Przenieś je ze starej wersji poleceniem{" "}
        <code className="font-mono text-sm">npm run legacy:migrate</code>.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-black/[.08] dark:bg-zinc-950 dark:ring-white/[.145]">
      <table className="w-full text-left text-sm">
        <thead className="text-zinc-600 dark:text-zinc-400">
          <tr className="border-b border-black/[.08] dark:border-white/[.145]">
            <th scope="col" className="px-1.5 py-2 font-medium sm:px-4">Nazwa</th>
            <th scope="col" className="px-1.5 py-2 font-medium sm:px-4">Typ</th>
            <th scope="col" className="px-1.5 py-2 font-medium sm:px-4">Waluta</th>
            <th scope="col" className="px-1.5 py-2 font-medium sm:px-4">Zakres</th>
          </tr>
        </thead>
        <tbody className="text-zinc-900 dark:text-zinc-100">
          {accounts.map((account) => (
            <tr
              key={account.id}
              className="border-b border-black/[.08] last:border-b-0 dark:border-white/[.145]"
            >
              <td className="px-1.5 py-2 font-medium sm:px-4">{account.name}</td>
              <td className="px-1.5 py-2 sm:px-4">{accountTypeNames[account.type]}</td>
              <td className="px-1.5 py-2 font-mono sm:px-4">{account.currency}</td>
              <td className="px-1.5 py-2 sm:px-4">{reportingScopeNames[account.reportingScope]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
