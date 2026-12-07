import { NotFoundContent } from "@/components/not-found-content";

// Shown when the page of a new subcategory calls notFound(): the root given in
// `?parent=` is malformed, unknown or deleted. Named for the category and
// leading back to the tree, as the pages of one category do. Static, with no
// session or data.

export default function NewCategoryParentNotFoundPage() {
  return (
    <NotFoundContent
      title="Nie znaleziono kategorii"
      description="Nie ma kategorii, pod którą miała trafić nowa podkategoria. Link może być niepełny albo kategoria została usunięta."
      back={{ href: "/categories", label: "Wróć do kategorii" }}
    />
  );
}
