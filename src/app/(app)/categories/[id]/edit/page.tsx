import { notFound } from "next/navigation";
import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { CategoryFormSkeleton, EditCategoryForms } from "@/components/categories/category-form";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { verifySession } from "@/lib/auth/dal";
import { categoryEditImpact, getCategory } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import { CategoryIdSchema } from "@/lib/ids";

// No generateStaticParams: the IDs are known only at request time, and with
// Cache Components an empty list fails the build.

type Params = PageProps<"/categories/[id]/edit">["params"];

export default function EditCategoryPage({ params }: PageProps<"/categories/[id]/edit">) {
  return (
    <>
      <PageHeader title="Kategoria" back={{ href: "/categories", label: "← Kategorie" }} />
      {/* The session, the ID and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<CategoryFormSkeleton withDelete />}>
        <EditCategory params={params} />
      </Suspense>
    </>
  );
}

async function EditCategory({ params }: { params: Params }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }

  // A malformed ID and an unknown one end in the same place: not-found.tsx.
  const id = CategoryIdSchema.safeParse((await params).id);
  if (!id.success) {
    notFound();
  }
  const [category, impact] = await Promise.all([
    getCategory(result.db, id.data),
    categoryEditImpact(result.db, id.data),
  ]);
  if (category === null) {
    notFound();
  }
  // Keyed by the category: a page kept after navigation must not keep the fields of another one.
  return <EditCategoryForms key={category.id} category={category} impact={impact} />;
}
