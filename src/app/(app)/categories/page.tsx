import { Plus } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { newCategoryHref } from "@/components/categories/category-hrefs";
import { CategorySuggestionsNoticeView } from "@/components/categories/category-suggestions-notice";
import {
  CategoryTree,
  CategoryTreeSkeleton,
  NoCategories,
} from "@/components/categories/category-tree";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { Button } from "@/components/ui/button";
import { verifySession } from "@/lib/auth/dal";
import { readCategoriesNotice } from "@/lib/catalog/category-notice";
import { listCategoryTree } from "@/lib/catalog/queries";
import { pendingModelSuggestions } from "@/lib/category-suggestions/model-in-flight";
import { readModelPassStatus } from "@/lib/category-suggestions/model-queries";
import { getDb } from "@/lib/db/client";
import { readModelConfig } from "@/lib/model/config";

type SearchParams = PageProps<"/categories">["searchParams"];

export default function CategoriesPage({ searchParams }: PageProps<"/categories">) {
  return (
    <>
      <PageHeader
        title="Kategorie"
        description="Kategorie główne z podkategoriami, w kolejności klasyfikacji, z rodzajem każdej."
        actions={
          <Button asChild>
            <Link href={newCategoryHref()}>
              <Plus aria-hidden="true" data-icon="inline-start" />
              Dodaj kategorię główną
            </Link>
          </Button>
        }
      />
      {/* The session and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<CategoryTreeSkeleton />}>
        <Categories searchParams={searchParams} />
      </Suspense>
    </>
  );
}

/** The transactions the app is asking the local model about right now, read at request time. */
function pendingNow() {
  return pendingModelSuggestions(Date.now());
}

async function Categories({ searchParams }: { searchParams: SearchParams }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }

  const notice = readCategoriesNotice(await searchParams);
  const model = readModelConfig();
  // Kept in the order of the database: roots, then the subcategories of each.
  const [tree, modelPass] = await Promise.all([
    listCategoryTree(result.db),
    // Those sent to the model just now are not counted as waiting.
    notice?.status === "counted" && model.ok
      ? readModelPassStatus(result.db, { exclude: pendingNow() })
      : null,
  ]);
  const noticeView =
    notice === null ? null : (
      <CategorySuggestionsNoticeView notice={notice} modelWaiting={modelPass?.waiting ?? null} />
    );
  if (tree.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        {noticeView}
        <NoCategories />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {noticeView}
      <CategoryTree tree={tree} />
    </div>
  );
}
