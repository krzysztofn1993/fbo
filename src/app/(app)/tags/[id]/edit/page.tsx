import { notFound } from "next/navigation";
import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { EditTagForms } from "@/components/tags/tag-forms";
import { EditTagSkeleton } from "@/components/tags/tag-list";
import { tagPageTexts } from "@/i18n/pl";
import { verifySession } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { TagIdSchema } from "@/lib/ids";
import { listTags } from "@/lib/tags/queries";

// No generateStaticParams: the IDs are known only at request time, and with
// Cache Components an empty list fails the build.

type Params = PageProps<"/tags/[id]/edit">["params"];

export default function EditTagPage({ params }: PageProps<"/tags/[id]/edit">) {
  return (
    <>
      <PageHeader title={tagPageTexts.editTitle} back={{ href: "/tags", label: tagPageTexts.back }} />
      {/* The session, the ID and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<EditTagSkeleton />}>
        <EditTag params={params} />
      </Suspense>
    </>
  );
}

async function EditTag({ params }: { params: Params }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }

  // A malformed ID and an unknown one end in the same place: not-found.tsx.
  const id = TagIdSchema.safeParse((await params).id);
  if (!id.success) {
    notFound();
  }
  // All of them: the choice of a colour names the tags that have the others.
  const tags = await listTags(result.db);
  const tag = tags.find((each) => each.id === id.data);
  if (tag === undefined) {
    notFound();
  }
  return <EditTagForms tag={tag} tags={tags} />;
}
