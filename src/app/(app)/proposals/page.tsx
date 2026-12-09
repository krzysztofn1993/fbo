import { Suspense } from "react";
import { z } from "zod";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { ProposalListSkeleton, ProposalListView } from "@/components/proposals/proposal-list";
import { proposalTexts } from "@/i18n/pl";
import { verifySession } from "@/lib/auth/dal";
import { listProposals } from "@/lib/chat/proposal-queries";
import { getDb } from "@/lib/db/client";

// The proposals of the chat: the open ones (waiting, stale ones included) by
// default, the finished ones with `?status=finished`. Any other value, a
// repeated key or none shows the open ones.
const StatusParamSchema = z.literal("finished").optional().catch(undefined);

type SearchParams = PageProps<"/proposals">["searchParams"];

export default function ProposalsPage({ searchParams }: PageProps<"/proposals">) {
  return (
    <>
      <PageHeader title={proposalTexts.title} description={proposalTexts.description} />
      {/* The session, the query string and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<ProposalListSkeleton />}>
        <Proposals searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Proposals({ searchParams }: { searchParams: SearchParams }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  const finished = StatusParamSchema.parse((await searchParams).status) === "finished";
  const items = await listProposals(result.db, { finished });
  return <ProposalListView items={items} finished={finished} />;
}
