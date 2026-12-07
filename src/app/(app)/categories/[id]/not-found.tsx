import { NotFoundContent } from "@/components/not-found-content";

// Shown when the edit, labels, move or merge page of a category calls
// notFound(): a malformed or unknown ID, or a category deleted. It is the
// shared 404 content inside the app shell, named for a category and leading
// back to the tree rather than to the home page. Static, with no session or
// data.

export default function CategoryNotFoundPage() {
  return (
    <NotFoundContent
      title="Nie znaleziono kategorii"
      description="Nie ma takiej kategorii. Link może być niepełny albo kategoria została usunięta."
      back={{ href: "/categories", label: "Wróć do kategorii" }}
    />
  );
}
