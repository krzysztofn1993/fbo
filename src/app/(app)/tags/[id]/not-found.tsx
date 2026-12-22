import { NotFoundContent } from "@/components/not-found-content";
import { tagPageTexts } from "@/i18n/pl";

// Shown when the edit page of a tag calls notFound(): a malformed or unknown
// ID. It is the shared 404 content inside the app shell, named for a tag and
// leading back to the list rather than to the home page. Static, with no
// session or data.

export default function TagNotFoundPage() {
  return (
    <NotFoundContent
      title={tagPageTexts.notFoundTitle}
      description={tagPageTexts.notFoundDescription}
      back={{ href: "/tags", label: tagPageTexts.notFoundBack }}
    />
  );
}
