import { notFound } from "next/navigation";
import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { AccountMappingForm } from "@/components/banking/account-mapping-form";
import { BankConnectionSkeleton, ConnectionSummary } from "@/components/banking/bank-connection";
import { DisconnectCard } from "@/components/banking/disconnect-card";
import { HeldRecords } from "@/components/banking/held-records";
import { SyncNowForm } from "@/components/banking/sync-now-form";
import { SyncRunList } from "@/components/banking/sync-run-list";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { verifySession } from "@/lib/auth/dal";
import {
  getBankConnection,
  listHeldRecords,
  listSyncRuns,
  mappingTargets,
  suggestAccounts,
} from "@/lib/banking/queries";
import { getDb } from "@/lib/db/client";
import { BankConnectionIdSchema } from "@/lib/ids";

// No generateStaticParams: the IDs are known only at request time, and with
// Cache Components an empty list fails the build.

type Params = PageProps<"/bank-connections/[id]">["params"];

/** The heading of the connection, which takes the focus after the last decision of "Do decyzji". */
const CONNECTION_HEADING_ID = "connection-heading";

export default function BankConnectionPage({ params }: PageProps<"/bank-connections/[id]">) {
  return (
    <>
      <PageHeader
        title="Połączenie z bankiem"
        description="Wybierz, na które konta pobierać operacje z kont tego banku."
        back={{ href: "/bank-connections", label: "← Banki" }}
      />
      {/* The session, the ID and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<BankConnectionSkeleton />}>
        <BankConnection params={params} />
      </Suspense>
    </>
  );
}

async function BankConnection({ params }: { params: Params }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  // A malformed ID and an unknown one end in the same place: not-found.tsx.
  const id = BankConnectionIdSchema.safeParse((await params).id);
  if (!id.success) {
    notFound();
  }
  const connection = await getBankConnection(result.db, id.data);
  if (connection === null) {
    notFound();
  }
  const [suggestions, targets, runs, held] = await Promise.all([
    suggestAccounts(result.db, id.data),
    mappingTargets(result.db, { name: connection.aspspName, country: connection.aspspCountry }),
    listSyncRuns(result.db, id.data),
    listHeldRecords(result.db, id.data),
  ]);
  // A deleted connection keeps its page for the transactions of its bank
  // that still wait for a decision and its last downloads; nothing else of
  // it can change.
  const deleted = connection.status === "deleted";
  return (
    <div className="flex flex-col gap-6">
      <ConnectionSummary connection={connection} now={new Date()} headingId={CONNECTION_HEADING_ID}>
        {connection.status === "active" && (
          <SyncNowForm connectionId={connection.id} bankName={connection.aspspName} />
        )}
      </ConnectionSummary>
      <HeldRecords records={held} returnFocusTo={CONNECTION_HEADING_ID} />
      {!deleted && (
        <AccountMappingForm
          connectionId={connection.id}
          accounts={connection.accounts.map((account) => ({
            ...account,
            suggestion: suggestions.get(account.id) ?? null,
          }))}
          targets={targets}
        />
      )}
      <SyncRunList runs={runs} />
      {connection.status !== "deleted" && (
        <DisconnectCard
          connectionId={connection.id}
          bankName={connection.aspspName}
          status={connection.status}
        />
      )}
    </div>
  );
}
