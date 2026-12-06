import { NotFoundContent } from "@/components/not-found-content";

// Shown when the edit or merge page of an account calls notFound(): a
// malformed or unknown ID, or an account deleted or merged into another. It is the shared 404 content inside the app shell, named for an
// account and leading back to the list rather than to the home page. Static,
// with no session or data.

export default function AccountNotFoundPage() {
  return (
    <NotFoundContent
      title="Nie znaleziono konta"
      description="Nie ma takiego konta. Link może być niepełny albo konto zostało usunięte lub scalone z innym."
      back={{ href: "/accounts", label: "Wróć do listy kont" }}
    />
  );
}
