import { notFound } from "next/navigation";
import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { CategoryPlaceSkeleton } from "@/components/categories/category-merge";
import { CategoryMoveForm, CategoryNotMovable } from "@/components/categories/category-move";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { verifySession } from "@/lib/auth/dal";
import { categoriesWithPlanItems } from "@/lib/budget/catalog-queries";
import {
  type CategoryMovePreview,
  previewCategoryMove,
  rootsWithParts,
} from "@/lib/catalog/category-move-queries";
import { categoryMoveParentOptions } from "@/lib/catalog/category-options";
import { getCategory, listCategoryTree } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import { CategoryIdSchema } from "@/lib/ids";

// The move of a category to another place in the tree, reached from the menu
// of the category. The place is chosen in the address (`?parent=<ID>`, or
// `?parent=` for the level of the roots), so the preview is checked here when
// the page is shown, and the form sends the place back to the action.
//
// No generateStaticParams: the IDs are known only at request time, and with
// Cache Components an empty list fails the build.

type Params = PageProps<"/categories/[id]/move">["params"];
type SearchParams = PageProps<"/categories/[id]/move">["searchParams"];

export default function MoveCategoryPage({
  params,
  searchParams,
}: PageProps<"/categories/[id]/move">) {
  return (
    <>
      <PageHeader
        title="Przenoszenie kategorii"
        description="Wybierz nowe miejsce kategorii, sprawdź skutki i potwierdź."
        back={{ href: "/categories", label: "← Kategorie" }}
      />
      {/* The session, the ID, the query string and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<CategoryPlaceSkeleton label="Ładowanie przenoszenia" />}>
        <MoveCategory params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function MoveCategory({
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
  const [category, tree] = await Promise.all([getCategory(db, id.data), listCategoryTree(db)]);
  if (category === null) {
    notFound();
  }
  const subcategories = tree.find((root) => root.id === category.id)?.children.length ?? 0;
  if (category.builtinRole !== null) {
    return <CategoryNotMovable reason="builtin" />;
  }
  if (subcategories > 0) {
    return <CategoryNotMovable reason="has-children" />;
  }
  if (category.type === "labeled") {
    return <CategoryNotMovable reason="labeled" />;
  }
  // A root with parts or items of the plan takes no subcategory; the list
  // shows it with its reason, so the two sets stay apart.
  const rootIds = tree.map((root) => root.id);
  const [withParts, withPlanItems] = await Promise.all([
    rootsWithParts(db, rootIds),
    categoriesWithPlanItems(db, rootIds),
  ]);
  const parents = categoryMoveParentOptions(tree, category, { withParts, withPlanItems });
  const subcategory = category.parentId !== null;
  // A root needs a root that takes it; a subcategory can always go to the level of the roots.
  if (!parents.some((parent) => parent.blockedBy.length === 0) && !subcategory) {
    return <CategoryNotMovable reason="no-places" />;
  }

  // "" is the level of the roots, a place for a subcategory only; for a root
  // it is no choice yet.
  const parent = (await searchParams).parent;
  const chosen = typeof parent !== "string" || (parent === "" && !subcategory) ? null : parent;
  // An ID that is no ID of a category names no root there is.
  const parentId = chosen === null || chosen === "" ? null : CategoryIdSchema.safeParse(chosen);
  const preview: CategoryMovePreview | null =
    chosen === null
      ? null
      : parentId === null
        ? await previewCategoryMove(db, category.id, null)
        : parentId.success
          ? await previewCategoryMove(db, category.id, parentId.data)
          : { ok: false, reason: "parent-not-found" };
  const path =
    category.parent === null ? category.name : `${category.parent.name} / ${category.name}`;
  return (
    // Keyed by the category: a page kept after navigation must not keep the choice of another one.
    <CategoryMoveForm
      key={category.id}
      source={{
        id: category.id,
        name: category.name,
        parentId: category.parentId,
        path,
      }}
      parents={parents}
      chosen={chosen}
      preview={preview}
    />
  );
}
