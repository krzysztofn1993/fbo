import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import {
  AuthorizationErrorAlert,
  BankConnectionList,
  BankConnectionsSkeleton,
  BankListError,
  DeletedBankConnections,
  NoBankConnections,
  ProviderNotConfigured,
} from "@/components/banking/bank-connection-list";
import { ConnectBankForm } from "@/components/banking/connect-bank-form";
import { ReconnectForm } from "@/components/banking/reconnect-form";
import { SyncNowForm } from "@/components/banking/sync-now-form";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { verifySession } from "@/lib/auth/dal";
import { AuthorizationErrorSchema } from "@/lib/banking/action-state";
import { BANK_LIST_COUNTRY } from "@/lib/banking/authorization";
import { configuredBankProvider } from "@/lib/banking/configured-provider";
import type { BankProvider } from "@/lib/banking/provider";
import { BankProviderError } from "@/lib/banking/provider-errors";
import { listBankConnections, listDeletedBankConnections } from "@/lib/banking/queries";
import { getDb } from "@/lib/db/client";

type SearchParams = PageProps<"/bank-connections">["searchParams"];

export default function BankConnectionsPage({ searchParams }: PageProps<"/bank-connections">) {
  return (
    <>
      <PageHeader
        title="Banki"
        description="Połączone banki i konta, z których pobieramy operacje."
      />
      {/* The session, the address and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<BankConnectionsSkeleton />}>
        <BankConnections searchParams={searchParams} />
      </Suspense>
    </>
  );
}

/** The names of the banks the intermediary lists, or null when it could not be asked. */
async function bankNames(provider: BankProvider): Promise<string[] | null> {
  try {
    const banks = await provider.listBanks(BANK_LIST_COUNTRY);
    return banks.map((bank) => bank.name);
  } catch (error) {
    if (error instanceof BankProviderError) {
      console.error("Reading the list of banks failed:", error.kind, error.code);
      return null;
    }
    throw error;
  }
}

async function BankConnections({ searchParams }: { searchParams: SearchParams }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  const error = AuthorizationErrorSchema.parse((await searchParams).error ?? null);
  const now = new Date();
  const configured = configuredBankProvider();
  const [connections, deleted, banks] = await Promise.all([
    listBankConnections(result.db, now),
    listDeletedBankConnections(result.db),
    configured.ok ? bankNames(configured.provider) : Promise.resolve(null),
  ]);
  const connected = new Set(connections.map((connection) => connection.aspspName));
  const polish = new Intl.Collator("pl");

  return (
    <div className="flex flex-col gap-6">
      {error !== null && <AuthorizationErrorAlert error={error} />}
      {!configured.ok ? (
        <ProviderNotConfigured missing={configured.missing} invalid={configured.invalid} />
      ) : banks === null ? (
        <BankListError />
      ) : (
        <ConnectBankForm
          banks={banks.filter((name) => !connected.has(name)).sort(polish.compare)}
        />
      )}
      {connections.length === 0 ? (
        <NoBankConnections />
      ) : (
        <BankConnectionList
          connections={connections}
          now={now}
          syncForm={(connection) => (
            <SyncNowForm connectionId={connection.id} bankName={connection.aspspName} />
          )}
          reconnectForm={(connection) => (
            <ReconnectForm connectionId={connection.id} bankName={connection.aspspName} />
          )}
        />
      )}
      {deleted.length > 0 && <DeletedBankConnections connections={deleted} />}
    </div>
  );
}
