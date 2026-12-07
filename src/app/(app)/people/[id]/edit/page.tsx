import { notFound } from "next/navigation";
import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { EditPersonForms } from "@/components/people/person-forms";
import { Skeleton } from "@/components/ui/skeleton";
import { verifySession } from "@/lib/auth/dal";
import { getPerson } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import { PersonIdSchema } from "@/lib/ids";

// No generateStaticParams: the IDs are known only at request time, and with
// Cache Components an empty list fails the build.

type Params = PageProps<"/people/[id]/edit">["params"];

export default function EditPersonPage({ params }: PageProps<"/people/[id]/edit">) {
  return (
    <>
      <PageHeader title="Osoba" back={{ href: "/people", label: "← Osoby" }} />
      {/* The session, the ID and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<EditPersonSkeleton />}>
        <EditPerson params={params} />
      </Suspense>
    </>
  );
}

/** The two cards of the page while they load. */
function EditPersonSkeleton() {
  return (
    <div aria-busy="true" aria-label="Ładowanie osoby" className="flex flex-col gap-6">
      <Skeleton className="h-60 w-full rounded-xl sm:h-48" />
      <Skeleton className="h-44 w-full rounded-xl" />
    </div>
  );
}

async function EditPerson({ params }: { params: Params }) {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }

  // A malformed ID and an unknown one end in the same place: not-found.tsx.
  const id = PersonIdSchema.safeParse((await params).id);
  if (!id.success) {
    notFound();
  }
  const person = await getPerson(result.db, id.data);
  if (person === null) {
    notFound();
  }
  return <EditPersonForms person={person} />;
}
