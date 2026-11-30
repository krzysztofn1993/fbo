import { NotFoundContent } from "@/components/not-found-content";

// Shown when the details page calls notFound(): a malformed or unknown ID. It
// is the shared 404 content inside the app shell, named for a transaction and
// leading back to the list rather than to the home page. Static, with no
// session or data.

export default function TransactionNotFoundPage() {
  return (
    <NotFoundContent
      title="Nie znaleziono transakcji"
      description="Nie ma takiej transakcji. Link może być niepełny albo transakcja już nie istnieje."
      back={{ href: "/transactions", label: "Wróć do listy transakcji" }}
    />
  );
}
