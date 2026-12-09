import { NotFoundContent } from "@/components/not-found-content";

// Shown when the page of a fixed item calls notFound(): a malformed or
// unknown ID, or an item deleted since. The shared 404 content inside the app
// shell, named for a fixed item and leading back to the list. Static, with no
// session or data.

export default function FixedItemNotFoundPage() {
  return (
    <NotFoundContent
      title="Nie znaleziono stałej pozycji"
      description="Nie ma takiej stałej pozycji. Mogła zostać usunięta albo link jest niepełny."
      back={{ href: "/fixed-items", label: "Wróć do stałych pozycji" }}
    />
  );
}
