import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { NoTags, TagList, TagListSkeleton } from "@/components/tags/tag-list";
import { tagPageTexts, tagTexts } from "@/i18n/pl";
import { verifySession } from "@/lib/auth/dal";
import { getDb } from "@/lib/db/client";
import { listTags } from "@/lib/tags/queries";

export default function TagsPage() {
  return (
    <>
      <PageHeader
        title={tagTexts.cardTitle}
        titleTerm="tag"
        description={tagPageTexts.description}
      />
      {/* The session and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<TagListSkeleton />}>
        <Tags />
      </Suspense>
    </>
  );
}

async function Tags() {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }

  const tags = await listTags(result.db);
  return tags.length === 0 ? <NoTags /> : <TagList tags={tags} />;
}
