import { NotFoundContent } from "@/components/not-found-content";
import { proposalNotFoundTexts } from "@/i18n/pl";

// Shown when the page of a proposal calls notFound(): a malformed or unknown
// ID, or a proposal deleted since. The shared 404 content inside the app
// shell, named for a proposal and leading back to the list. Static, with no
// session or data.

export default function ProposalNotFoundPage() {
  return (
    <NotFoundContent
      title={proposalNotFoundTexts.title}
      description={proposalNotFoundTexts.description}
      back={{ href: "/proposals", label: proposalNotFoundTexts.back }}
    />
  );
}
