import { NotFoundContent } from "@/components/not-found-content";

// Shown when the page of a connection calls notFound(): a malformed or
// unknown ID (a deleted connection keeps its page). The shared 404 content inside
// the app shell, named for a connection and leading back to the page of
// banks. Static, with no session or data.

export default function BankConnectionNotFoundPage() {
  return (
    <NotFoundContent
      title="Nie znaleziono połączenia"
      description="Nie ma takiego połączenia z bankiem. Link może być niepełny."
      back={{ href: "/bank-connections", label: "Wróć do banków" }}
    />
  );
}
