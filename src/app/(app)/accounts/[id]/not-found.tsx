import { NotFoundContent } from "@/components/not-found-content";

// Shown when the edit page of an account calls notFound(): a malformed or
// unknown ID. It is the shared 404 content inside the app shell, named for an
// account and leading back to the list rather than to the home page. Static,
// with no session or data.

export default function AccountNotFoundPage() {
  return (
    <NotFoundContent
      title="Nie znaleziono konta"
      description="Nie ma takiego konta. Link może być niepełny albo konto zostało usunięte."
      back={{ href: "/accounts", label: "Wróć do listy kont" }}
    />
  );
}
