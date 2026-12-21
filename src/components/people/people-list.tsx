// The people: a table on wide screens and cards on a phone, each with the
// number of its accounts (and of the transactions it was set on by hand, when
// there are any) and a link to its edit page. Takes the data as props
// and reads nothing, so the kitchen sink can show it with made-up rows.

import { Pencil, UserRound, Users } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Term } from "@/components/ui/term";
import { accountCountName, personOverrideCountName } from "@/i18n/pl";
import type { PersonListItem } from "@/lib/catalog/queries";

/** The address of the edit page of a person. */
export function personEditHref(id: PersonListItem["id"]): string {
  return `/people/${id}/edit`;
}

function PersonName({ name }: { name: string }) {
  return (
    <span className="flex items-center gap-2.5">
      <UserRound aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="fbo-label font-medium text-foreground">{name}</span>
    </span>
  );
}

/** The number of accounts, and below it the transactions set to the person by hand, if any. */
function Usage({ person }: { person: PersonListItem }) {
  return (
    <span className="flex flex-col gap-0.5">
      <span>{accountCountName(person.accountCount)}</span>
      {person.overrideCount > 0 && (
        <span>
          <Term term="personOverridden">{personOverrideCountName(person.overrideCount)}</Term>
        </span>
      )}
    </span>
  );
}

/** The link to the edit page, named after the person for a screen reader. */
function EditLink({ person, className }: { person: PersonListItem; className?: string }) {
  return (
    <Button asChild variant="outline" className={className}>
      <Link href={personEditHref(person.id)} aria-label={`Edytuj: ${person.name}`}>
        <Pencil aria-hidden="true" data-icon="inline-start" />
        Edytuj
      </Link>
    </Button>
  );
}

function PeopleTable({ people }: { people: readonly PersonListItem[] }) {
  return (
    <Table className="hidden md:table">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col">Nazwa</TableHead>
          <TableHead scope="col">Konta</TableHead>
          <TableHead scope="col">
            <span className="sr-only">Działania</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {people.map((person) => (
          <TableRow key={person.id}>
            <TableCell className="min-w-48">
              <PersonName name={person.name} />
            </TableCell>
            <TableCell className="text-muted-foreground">
              <Usage person={person} />
            </TableCell>
            <TableCell className="text-right">
              <EditLink person={person} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function PeopleCards({ people }: { people: readonly PersonListItem[] }) {
  return (
    <ul aria-label="Osoby" className="divide-y md:hidden">
      {people.map((person) => (
        <li key={person.id} className="flex flex-col gap-3 px-4 py-4">
          <PersonName name={person.name} />
          <p className="text-sm text-muted-foreground">
            <Usage person={person} />
          </p>
          <EditLink person={person} className="w-full" />
        </li>
      ))}
    </ul>
  );
}

export function PeopleList({ people }: { people: readonly PersonListItem[] }) {
  return (
    <Card className="gap-0 py-0">
      <PeopleTable people={people} />
      <PeopleCards people={people} />
    </Card>
  );
}

/** Shown when there is no person: possible once the starter person, without accounts, is deleted. */
export function NoPeople() {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Users aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>Nie ma jeszcze żadnych osób</EmptyTitle>
        <EmptyDescription>Dodaj osobę formularzem powyżej.</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/**
 * The shape of the list while it loads, so nothing jumps when it arrives:
 * table rows from `md`, the cards of a phone below it.
 */
export function PeopleListSkeleton() {
  return (
    <Card className="gap-0 py-0" aria-busy="true" aria-label="Ładowanie osób">
      <div className="hidden flex-col divide-y md:flex">
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="flex items-center gap-4 px-4 py-3">
            <Skeleton className="h-5 flex-1" />
            <Skeleton className="h-5 w-20" />
            <Skeleton className="h-10 w-24" />
          </div>
        ))}
      </div>
      <div className="flex flex-col divide-y md:hidden">
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="flex flex-col gap-3 px-4 py-4">
            <div className="flex items-center gap-2.5">
              <Skeleton className="size-4 shrink-0" />
              <Skeleton className="h-5 w-40" />
            </div>
            <Skeleton className="h-5 w-16" />
            <Skeleton className="h-11 w-full" />
          </div>
        ))}
      </div>
    </Card>
  );
}
