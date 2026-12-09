import { notFound } from "next/navigation";
import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import {
  CategoryFormSkeleton,
  type NewCategoryParent,
  NewCategoryForm,
} from "@/components/categories/category-form";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { parentHasPlanItemsText } from "@/i18n/pl";
import { verifySession } from "@/lib/auth/dal";
import { hasPlanItems } from "@/lib/budget/catalog-queries";
import {
  CATEGORY_PARENT_HAS_PARTS_MESSAGE,
  CATEGORY_PARENT_LABELED_MESSAGE,
  CATEGORY_PARENT_NOT_ROOT_MESSAGE,
} from "@/lib/catalog/category-action-state";
import { categoryEditImpact, getCategory } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import { CategoryIdSchema } from "@/lib/ids";

// A new category: a root, or with `?parent=<ID>` a subcategory under that
// root, reached from the menu of the root in the tree. A root that cannot take
// a subcategory (a labeled one, one with transactions or items of the plan,
// a subcategory) shows why above a form that cannot be sent; the write checks
// it again.

type SearchParams = PageProps<"/categories/new">["searchParams"];

export default function NewCategoryPage({ searchParams }: PageProps<"/categories/new">) {
  return (
    <>
      <PageHeader
        title="Nowa kategoria"
        description="Nazwa musi być inna niż nazwy pozostałych kategorii na tym samym poziomie."
        back={{ href: "/categories", label: "← Kategorie" }}
      />
      {/* The session, the query string and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<CategoryFormSkeleton />}>
        <NewCategory searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function NewCategory({ searchParams }: { searchParams: SearchParams }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }

  const requested = (await searchParams).parent;
  if (requested === undefined || requested === "") {
    return <NewCategoryForm key="" parent={null} />;
  }
  // A malformed ID and an unknown one name no root there is.
  const parentId = CategoryIdSchema.safeParse(requested);
  if (!parentId.success) {
    notFound();
  }
  const [parent, impact] = await Promise.all([
    getCategory(result.db, parentId.data),
    categoryEditImpact(result.db, parentId.data),
  ]);
  if (parent === null) {
    notFound();
  }
  const problem =
    parent.parentId !== null
      ? CATEGORY_PARENT_NOT_ROOT_MESSAGE
      : parent.type === "labeled"
        ? CATEGORY_PARENT_LABELED_MESSAGE
        : impact.parts > 0
          ? CATEGORY_PARENT_HAS_PARTS_MESSAGE
          : hasPlanItems(impact.planItems)
            ? parentHasPlanItemsText(impact.planItems)
            : null;
  const shown: NewCategoryParent = {
    id: parent.id,
    name: parent.name,
    kind: parent.kind,
    problem,
  };
  // Keyed by the root: a page kept after navigation must not keep the fields of another one.
  return <NewCategoryForm key={parent.id} parent={shown} />;
}
