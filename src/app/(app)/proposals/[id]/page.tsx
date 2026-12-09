import { notFound } from "next/navigation";
import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { ProposalDecision } from "@/components/proposals/proposal-decision";
import {
  ProposalDetailsSkeleton,
  ProposalDetailsView,
} from "@/components/proposals/proposal-details";
import { proposalTexts } from "@/i18n/pl";
import { verifySession } from "@/lib/auth/dal";
import { getProposal, type ProposalDetails } from "@/lib/chat/proposal-queries";
import { getDb } from "@/lib/db/client";
import { ChatProposalIdSchema } from "@/lib/ids";

// No generateStaticParams: the IDs are known only at request time, and with
// Cache Components an empty list fails the build.

type Params = PageProps<"/proposals/[id]">["params"];

export default function ProposalPage({ params }: PageProps<"/proposals/[id]">) {
  return (
    <>
      <PageHeader
        title={proposalTexts.itemTitle}
        back={{ href: "/proposals", label: proposalTexts.backToList }}
      />
      {/* The session, the ID and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<ProposalDetailsSkeleton />}>
        <Proposal params={params} />
      </Suspense>
    </>
  );
}

/** The decision a pending proposal offers, by why it is stale if it is; none once decided. */
function Decision({ proposal }: { proposal: ProposalDetails }) {
  if (proposal.status !== "pending") {
    return null;
  }
  return (
    <ProposalDecision
      proposalId={proposal.id}
      mode={
        !proposal.stale
          ? "current"
          : proposal.staleReason === "category"
            ? "stale-category"
            : "stale-items"
      }
      approvedCount={proposal.approvedCount}
      itemCount={proposal.itemCount}
    />
  );
}

async function Proposal({ params }: { params: Params }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  // A malformed ID, an unknown one and a deleted proposal end in the same place: not-found.tsx.
  const id = ChatProposalIdSchema.safeParse((await params).id);
  if (!id.success) {
    notFound();
  }
  const proposal = await getProposal(result.db, id.data);
  if (proposal === null) {
    notFound();
  }
  return <ProposalDetailsView proposal={proposal} decision={<Decision proposal={proposal} />} />;
}
