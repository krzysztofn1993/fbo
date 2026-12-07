import { Plus, TriangleAlert, Wallet } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

/**
 * Shown while there is no account, by every page that needs one: the accounts
 * page and the month overview (no account, so no currency). It leads to adding
 * an account, and warns that the migration from the old version needs empty
 * tables and an empty history, so it has to come first.
 */
export function NoAccounts() {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Wallet aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>Nie ma jeszcze żadnych kont</EmptyTitle>
        <EmptyDescription>
          Dodaj pierwsze konto albo przenieś konta ze starej wersji poleceniem{" "}
          <code>npm run legacy:migrate</code>.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button asChild className="w-full sm:w-auto">
          <Link href="/accounts/new">
            <Plus aria-hidden="true" data-icon="inline-start" />
            Dodaj konto
          </Link>
        </Button>
        <p className="flex items-start gap-2 text-left text-sm text-warning-foreground">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          Migracja ze starej wersji wymaga pustych tabel kont i pustej historii zmian. Konto dodane
          tutaj, a także każda inna zmiana zapisana w historii, np. zmiana nazwy osoby „Wspólne”
          albo dodanie osoby, zablokuje migrację, więc przenieś dane najpierw.
        </p>
      </EmptyContent>
    </Empty>
  );
}
