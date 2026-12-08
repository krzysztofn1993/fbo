import { NotFoundContent } from "@/components/not-found-content";

// Shown when the page of a connection calls notFound(): a malformed or
// unknown ID, or a connection that was deleted. The shared 404 content inside
// the app shell, named for a connection and leading back to the page of
// banks. Static, with no session or data.

export default function BankConnectionNotFoundPage() {
  return (
    <NotFoundContent
      title="Nie znaleziono połączenia"
      description="Nie ma takiego połączenia z bankiem. Link może być niepełny albo połączenie zostało usunięte."
      back={{ href: "/bank-connections", label: "Wróć do banków" }}
    />
  );
}
