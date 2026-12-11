import { Plus } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { z } from "zod";

import { PageHeader } from "@/components/app-shell/page-header";
import {
  type CategorySuggestionsNotice,
  newCategoryHref,
} from "@/components/categories/category-hrefs";
import { CategorySuggestionsNoticeView } from "@/components/categories/category-suggestions-notice";
import {
  CategoryTree,
  CategoryTreeSkeleton,
  NoCategories,
} from "@/components/categories/category-tree";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { Button } from "@/components/ui/button";
import { verifySession } from "@/lib/auth/dal";
import { listCategoryTree } from "@/lib/catalog/queries";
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

// Each parameter is one value; a repeated key (an array) or a malformed value
// is no result.
const CountParamSchema = z
  .string()
  .regex(/^\d{1,7}$/)
  .transform(Number)
  .optional()
  .catch(undefined);

/** What the run of the suggestions after a change of the tree did (`categoriesHref`), if anything. */
function noticeOf(params: Awaited<SearchParams>): CategorySuggestionsNotice | null {
  if (params.suggestions === "failed") {
    return { status: "failed" };
  }
  const created = CountParamSchema.parse(params.suggestions);
  if (created === undefined) {
    return null;
  }
  return { status: "counted", created, conflicts: CountParamSchema.parse(params.conflicts) ?? 0 };
}

async function Categories({ searchParams }: { searchParams: SearchParams }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }

  const notice = noticeOf(await searchParams);
  const model = readModelConfig();
  // Kept in the order of the database: roots, then the subcategories of each.
  const [tree, modelPass] = await Promise.all([
    listCategoryTree(result.db),
    notice?.status === "counted" && model.ok ? readModelPassStatus(result.db) : null,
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
