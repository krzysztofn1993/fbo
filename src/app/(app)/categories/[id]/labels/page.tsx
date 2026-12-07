import { notFound } from "next/navigation";
import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import {
  CategoryLabels,
  CategoryLabelsSkeleton,
  CategoryWithoutLabels,
} from "@/components/categories/category-labels";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { verifySession } from "@/lib/auth/dal";
import { getCategory, listCategoryLabelGroups, previewLabelRename } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import { CategoryIdSchema } from "@/lib/ids";

// The labels of a labeled category and the rename of one, reached from the
// menu of the category in the tree. The label to rename and its new name are
// chosen in the address (`?label=<key>&to=<name>`), so the preview is counted
// here when the page is shown, and the form sends the numbers shown back to
// the action.
//
// No generateStaticParams: the IDs are known only at request time, and with
// Cache Components an empty list fails the build.

type Params = PageProps<"/categories/[id]/labels">["params"];
type SearchParams = PageProps<"/categories/[id]/labels">["searchParams"];

export default function CategoryLabelsPage({
  params,
  searchParams,
}: PageProps<"/categories/[id]/labels">) {
  return (
    <>
      <PageHeader
        title="Etykiety"
        description="Zmień nazwę etykiety albo połącz dwie etykiety jednej kategorii w jedną."
        back={{ href: "/categories", label: "← Kategorie" }}
      />
      {/* The session, the ID, the query string and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<CategoryLabelsSkeleton />}>
        <Labels params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

/** One value of the query string, or null for none or several. */
function single(value: string | string[] | undefined): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

async function Labels({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }
  const { db } = result;

  // A malformed ID and an unknown one end in the same place: not-found.tsx.
  const id = CategoryIdSchema.safeParse((await params).id);
  if (!id.success) {
    notFound();
  }
  const category = await getCategory(db, id.data);
  if (category === null) {
    notFound();
  }
  if (category.type !== "labeled") {
    return <CategoryWithoutLabels category={category} />;
  }

  const query = await searchParams;
  const selectedKey = single(query.label);
  const to = selectedKey === null ? null : typeof query.to === "string" ? query.to : null;
  const [labels, preview] = await Promise.all([
    listCategoryLabelGroups(db, category.id),
    selectedKey === null || to === null
      ? null
      : previewLabelRename(db, { categoryId: category.id, fromKey: selectedKey, to }),
  ]);
  return (
    <CategoryLabels
      // Keyed by the label: the state of a rename belongs to the label it was sent for.
      key={`${category.id}\n${selectedKey ?? ""}`}
      category={{ id: category.id, name: category.name }}
      labels={labels}
      selectedKey={selectedKey}
      to={to}
      preview={preview}
    />
  );
}
