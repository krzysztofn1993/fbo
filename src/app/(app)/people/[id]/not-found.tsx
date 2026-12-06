import { NotFoundContent } from "@/components/not-found-content";

// Shown when the edit page of a person calls notFound(): a malformed or
// unknown ID. It is the shared 404 content inside the app shell, named for a
// person and leading back to the list rather than to the home page. Static,
// with no session or data.

export default function PersonNotFoundPage() {
  return (
    <NotFoundContent
      title="Nie znaleziono osoby"
      description="Nie ma takiej osoby. Link może być niepełny albo osoba została usunięta."
      back={{ href: "/people", label: "Wróć do listy osób" }}
    />
  );
}
