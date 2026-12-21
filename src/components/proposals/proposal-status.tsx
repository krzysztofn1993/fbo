// The pieces the list and the page of a proposal of the chat share: the state
// as a badge ("Czeka", "Nieaktualna" on the warning fill, or how it was
// decided), the path of its category with its label, its sums (one per
// currency, never added up) and the note of its approved transactions.

import { Check, CircleX, Clock, RefreshCw, TriangleAlert, type LucideIcon } from "lucide-react";

import { Amount } from "@/components/amount";
import { cn } from "@/lib/utils";
import { TermBadge } from "@/components/ui/term";
import { chatProposalStatusNames, proposalApprovedText } from "@/i18n/pl";
import type { ChatProposalStatus, ProposalTotal } from "@/lib/chat/proposal-queries";

/** The state a proposal shows: its status, or `stale` for a pending one that no longer matches. */
export type ProposalShownState = keyof typeof chatProposalStatusNames;

/** The state a proposal shows, from its status and its derived staleness. */
export function proposalShownState(proposal: {
  status: ChatProposalStatus;
  stale: boolean;
}): ProposalShownState {
  if (proposal.status === "pending") {
    return proposal.stale ? "stale" : "pending";
  }
  // A deleted proposal is never read, so it is never shown.
  return proposal.status === "deleted" ? "rejected" : proposal.status;
}

const stateBadges: Record<
  ProposalShownState,
  { variant: "info" | "warning" | "approved" | "outline" | "secondary"; icon: LucideIcon }
> = {
  pending: { variant: "info", icon: Clock },
  stale: { variant: "warning", icon: TriangleAlert },
  applied: { variant: "approved", icon: Check },
  rejected: { variant: "outline", icon: CircleX },
  superseded: { variant: "secondary", icon: RefreshCw },
};

/** The state of a proposal as a badge: its own fill, an icon and the full name. */
export function ProposalStatusBadge({ state }: { state: ProposalShownState }) {
  const { variant, icon: Icon } = stateBadges[state];
  return (
    <TermBadge term={`chatProposalStatus.${state}`} variant={variant}>
      <Icon aria-hidden="true" />
      {chatProposalStatusNames[state]}
    </TermBadge>
  );
}

/** "Root / Subcategory", or the name of a root. */
export function proposalCategoryPath(category: {
  categoryName: string;
  parentCategoryName: string | null;
}): string {
  return category.parentCategoryName === null
    ? category.categoryName
    : `${category.parentCategoryName} / ${category.categoryName}`;
}

/** The path of the category with the label after it, if there is one. */
export function ProposalTarget({
  proposal,
}: {
  proposal: { categoryName: string; parentCategoryName: string | null; label: string | null };
}) {
  return (
    <>
      {proposalCategoryPath(proposal)}
      {proposal.label !== null && (
        <span className="text-muted-foreground"> · {proposal.label}</span>
      )}
    </>
  );
}

/** One sum per currency, one under the other, at the right unless `start`. */
export function ProposalTotals({
  totals,
  start = false,
}: {
  totals: readonly ProposalTotal[];
  start?: boolean;
}) {
  if (totals.length === 0) {
    return <span className="text-muted-foreground">—</span>;
  }
  return (
    <span className={cn("flex flex-col gap-0.5", start ? "items-start" : "items-end")}>
      {totals.map((total) => (
        <Amount key={total.currency} amountMinor={total.amountMinor} currency={total.currency} />
      ))}
    </span>
  );
}

/** "zawiera 2 zatwierdzone", or nothing when no item was approved when proposed. */
export function ApprovedNote({ count }: { count: number }) {
  if (count === 0) {
    return null;
  }
  return <span className="text-sm text-muted-foreground">{proposalApprovedText(count)}</span>;
}
