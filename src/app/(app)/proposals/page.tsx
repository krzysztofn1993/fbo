import { Suspense } from "react";
import { z } from "zod";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { ProposalListSkeleton, ProposalListView } from "@/components/proposals/proposal-list";
import { proposalTexts } from "@/i18n/pl";
import { verifySession } from "@/lib/auth/dal";
import { FINISHED_PROPOSALS_SHOWN, listProposals } from "@/lib/chat/proposal-queries";
import { getDb } from "@/lib/db/client";

// The proposals of the chat: the open ones (waiting, stale ones included) by
// default, the finished ones with `?status=finished`, the newest
// `FINISHED_PROPOSALS_SHOWN` of them with a note when older ones are left out.
// Any other value, a repeated key or none shows the open ones.
const StatusParamSchema = z.literal("finished").optional().catch(undefined);

type SearchParams = PageProps<"/proposals">["searchParams"];

export default function ProposalsPage({ searchParams }: PageProps<"/proposals">) {
  return (
    <>
      <PageHeader
        title={proposalTexts.title}
        titleTerm="chatProposals"
        description={proposalTexts.description}
      />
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
  if (!finished) {
    return <ProposalListView items={await listProposals(result.db, { finished })} finished={false} />;
  }
  // One more than shown tells whether older finished proposals are left out.
  const items = await listProposals(result.db, { finished, limit: FINISHED_PROPOSALS_SHOWN + 1 });
  return (
    <ProposalListView
      items={items.slice(0, FINISHED_PROPOSALS_SHOWN)}
      finished
      olderHidden={items.length > FINISHED_PROPOSALS_SHOWN}
    />
  );
}
