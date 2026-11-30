import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import {
  CategoryTree,
  CategoryTreeSkeleton,
  NoCategories,
} from "@/components/categories/category-tree";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { verifySession } from "@/lib/auth/dal";
import { listCategoryTree } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";

export default function CategoriesPage() {
  return (
    <>
      <PageHeader
        title="Kategorie"
        description="Kategorie główne z podkategoriami, w kolejności klasyfikacji, z rodzajem każdej."
      />
      {/* The session and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<CategoryTreeSkeleton />}>
        <Categories />
      </Suspense>
    </>
  );
}

async function Categories() {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }

  // Kept in the order of the database: roots, then the subcategories of each.
  const tree = await listCategoryTree(result.db);
  if (tree.length === 0) {
    return <NoCategories />;
  }
  return <CategoryTree tree={tree} />;
}
