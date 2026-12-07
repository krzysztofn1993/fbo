import { notFound } from "next/navigation";
import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import {
  CategoryMergeForm,
  CategoryNotMergeable,
  CategoryPlaceSkeleton,
} from "@/components/categories/category-merge";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { verifySession } from "@/lib/auth/dal";
import { categoryMergeTargetOptions } from "@/lib/catalog/category-options";
import { type CategoryMergePreview, previewCategoryMerge } from "@/lib/catalog/merge-queries";
import { getCategory, listCategoryTree } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import { CategoryIdSchema } from "@/lib/ids";

// The merge of a category into another, reached from the menu of the
// category. The category to merge into is chosen in the address
// (`?target=<ID>`), so the preview is counted here when the page is shown,
// and the form sends the numbers shown back to the action.
//
// No generateStaticParams: the IDs are known only at request time, and with
// Cache Components an empty list fails the build.

type Params = PageProps<"/categories/[id]/merge">["params"];
type SearchParams = PageProps<"/categories/[id]/merge">["searchParams"];

export default function MergeCategoryPage({
  params,
  searchParams,
}: PageProps<"/categories/[id]/merge">) {
  return (
    <>
      <PageHeader
        title="Scalanie kategorii"
        description="Wybierz kategorię, z którą scalisz tę kategorię, sprawdź skutki i potwierdź."
        back={{ href: "/categories", label: "← Kategorie" }}
      />
      {/* The session, the ID, the query string and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<CategoryPlaceSkeleton label="Ładowanie scalania" />}>
        <MergeCategory params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function MergeCategory({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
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
  const [source, tree] = await Promise.all([getCategory(db, id.data), listCategoryTree(db)]);
  if (source === null) {
    notFound();
  }
  if (source.builtinRole !== null) {
    return <CategoryNotMergeable reason="builtin" />;
  }
  if ((tree.find((root) => root.id === source.id)?.children.length ?? 0) > 0) {
    return <CategoryNotMergeable reason="has-children" />;
  }
  const targets = categoryMergeTargetOptions(tree, source);
  if (targets.length === 0) {
    return <CategoryNotMergeable reason="no-targets" />;
  }

  const target = (await searchParams).target;
  const chosen = typeof target === "string" && target !== "" ? target : null;
  // An ID that is no ID of a category names no category there is.
  const targetId = chosen === null ? null : CategoryIdSchema.safeParse(chosen);
  const preview: CategoryMergePreview | null =
    targetId === null
      ? null
      : targetId.success
        ? await previewCategoryMerge(db, source.id, targetId.data)
        : { ok: false, reason: "not-found" };
  const path = source.parent === null ? source.name : `${source.parent.name} / ${source.name}`;
  return (
    // Keyed by the category: a page kept after navigation must not keep the choice of another one.
    <CategoryMergeForm
      key={source.id}
      source={{ id: source.id, name: source.name, type: source.type, path }}
      targets={targets}
      chosenId={chosen}
      preview={preview}
    />
  );
}
