import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { NoPeople, PeopleList, PeopleListSkeleton } from "@/components/people/people-list";
import { AddPersonForm } from "@/components/people/person-forms";
import { Skeleton } from "@/components/ui/skeleton";
import { verifySession } from "@/lib/auth/dal";
import { listPeople } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";

export default function PeoplePage() {
  return (
    <>
      <PageHeader
        title="Osoby"
        description="Każde konto należy do jednej osoby, a transakcje konta idą za nim."
      />
      {/* The session and the data are read at request time, inside this boundary. */}
      <Suspense fallback={<PeopleSkeleton />}>
        <People />
      </Suspense>
    </>
  );
}

/** The form and the list while they load. */
function PeopleSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <Skeleton className="h-44 w-full rounded-xl sm:h-36" />
      <PeopleListSkeleton />
    </div>
  );
}

async function People() {
  await verifySession();

  const result = getDb();
  if (!result.ok) {
    return <DatabaseNotConfigured />;
  }

  const people = await listPeople(result.db);
  return (
    <div className="flex flex-col gap-6">
      <AddPersonForm />
      {people.length === 0 ? <NoPeople /> : <PeopleList people={people} />}
    </div>
  );
}
