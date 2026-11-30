// The kitchen sink: the shared components and the views built from them in
// every state side by side, with made-up data only. It reads no session and
// no database (Proxy still requires a session) and is not in the menu. The
// visual gate in e2e/visual.spec.ts screenshots it; hover and keyboard focus
// are shown there by interacting with it.

import { RotateCw, Search } from "lucide-react";
import type { Metadata } from "next";
import type { ReactNode } from "react";

import { LoginFormPreview } from "@/app/login/login-form";
import { Amount } from "@/components/amount";
import { PageHeader } from "@/components/app-shell/page-header";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { PageError } from "@/components/page-error";
import { PossibleDuplicateBadge, StateBadge } from "@/components/transactions/badges";
import {
  TransactionDetailsSkeleton,
  TransactionDetailsView,
  TransactionNotFound,
} from "@/components/transactions/transaction-details";
import {
  NoTransactions,
  TransactionList,
  TransactionListSkeleton,
} from "@/components/transactions/transaction-list";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { TransactionIdSchema } from "@/lib/ids";
import type { TransactionListItem } from "@/lib/transactions/queries";

import {
  sampleApprovedTransactionDetails,
  sampleBareTransactionDetails,
  sampleTransactionDetails,
} from "./transaction-details-samples";

export const metadata: Metadata = { title: "Stany komponentów — FBO" };

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <h2 className="font-heading text-lg font-medium">{title}</h2>
      {children}
    </section>
  );
}

const id = (n: number) => TransactionIdSchema.parse(`01900000-0000-7000-8000-00000000000${n}`);

// Made-up rows covering every state, a possible duplicate, a split, a missing
// category and description, income, expense and another currency.
const sampleItems: TransactionListItem[] = [
  {
    id: id(1),
    bookingDate: "2026-03-14",
    description: "Przychód firmowy",
    amountMinor: 100000n,
    accountName: "bank 1",
    currency: "PLN",
    state: "approved",
    parts: [{ categoryName: "Podkategoria 3", parentCategoryName: "Kategoria C" }],
    hasPossibleDuplicate: false,
  },
  {
    id: id(2),
    bookingDate: "2026-03-06",
    description: "Do sprawdzenia, z bardzo długim opisem, który musi się zawinąć w wąskiej kolumnie",
    amountMinor: -250000n,
    accountName: "Oszczędności i inwestycje osoby A",
    currency: "PLN",
    state: "needs_review",
    parts: [
      { categoryName: "Podkategoria 1", parentCategoryName: "Kategoria B" },
      { categoryName: "Kategoria A", parentCategoryName: null },
    ],
    hasPossibleDuplicate: true,
  },
  {
    id: id(3),
    bookingDate: "2026-03-05",
    description: null,
    amountMinor: -4200n,
    accountName: "Ćwiczebne konto",
    currency: "EUR",
    state: "unclassified",
    parts: [],
    hasPossibleDuplicate: false,
  },
  {
    id: id(4),
    bookingDate: "2026-03-01",
    description: "Przelew bez zmiany salda",
    amountMinor: 0n,
    accountName: "bank 1",
    currency: "PLN",
    state: "approved",
    parts: [{ categoryName: "Kategoria A", parentCategoryName: null }],
    hasPossibleDuplicate: false,
  },
];

export default function KitchenSinkPage() {
  return (
    <>
      <PageHeader
        title="Stany komponentów"
        description="Wspólne komponenty i lista transakcji we wszystkich stanach, na wymyślonych danych."
        actions={
          <>
            <Button variant="outline">Działanie drugorzędne</Button>
            <Button>
              <Search aria-hidden="true" data-icon="inline-start" />
              Działanie główne
            </Button>
          </>
        }
      />

      <Section title="Przyciski">
        <div className="flex flex-wrap gap-3">
          <Button>Główny</Button>
          <Button variant="outline">Obrys</Button>
          <Button variant="secondary">Drugorzędny</Button>
          <Button variant="ghost">Bez tła</Button>
          <Button variant="destructive">Usuń</Button>
          <Button variant="link">Odnośnik</Button>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button disabled>Główny</Button>
          <Button variant="outline" disabled>
            Obrys
          </Button>
          <Button variant="secondary" disabled>
            Drugorzędny
          </Button>
          <Button variant="ghost" disabled>
            Bez tła
          </Button>
          <Button variant="destructive" disabled>
            Usuń
          </Button>
        </div>
      </Section>

      <Section title="Plakietki i kwoty">
        <div className="flex flex-wrap items-center gap-3">
          <StateBadge state="unclassified" />
          <StateBadge state="needs_review" />
          <StateBadge state="approved" />
          <PossibleDuplicateBadge />
        </div>
        <div className="flex flex-wrap gap-6">
          <Amount amountMinor={123456n} currency="PLN" />
          <Amount amountMinor={-123456n} currency="PLN" />
          <Amount amountMinor={0n} currency="EUR" />
        </div>
      </Section>

      <Section title="Lista transakcji">
        <TransactionList items={sampleItems} total={54} page={1} pageCount={2} />
      </Section>

      <Section title="Lista transakcji — ostatnia strona">
        <TransactionList items={sampleItems.slice(0, 1)} total={51} page={2} pageCount={2} />
      </Section>

      <Section title="Pusta lista">
        <NoTransactions />
      </Section>

      <Section title="Błąd konfiguracji">
        <DatabaseNotConfigured />
      </Section>

      <Section title="Błąd wczytywania">
        <PageError
          action={
            <Button variant="outline">
              <RotateCw aria-hidden="true" data-icon="inline-start" />
              Spróbuj ponownie
            </Button>
          }
        />
      </Section>

      <Section title="Ładowanie">
        <TransactionListSkeleton />
      </Section>

      <Section title="Logowanie">
        <div className="grid items-start gap-6 lg:grid-cols-3">
          <Card>
            <CardContent>
              <LoginFormPreview state={{}} pending={false} />
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <LoginFormPreview
                state={{ error: "Nieprawidłowa nazwa użytkownika lub hasło.", username: "osoba-a" }}
                pending={false}
              />
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <LoginFormPreview state={{ username: "osoba-a" }} pending />
            </CardContent>
          </Card>
        </div>
      </Section>

      <Section title="Szczegóły transakcji">
        <TransactionDetailsView transaction={sampleTransactionDetails} />
      </Section>

      <Section title="Szczegóły transakcji — zatwierdzona">
        <TransactionDetailsView transaction={sampleApprovedTransactionDetails} />
      </Section>

      <Section title="Szczegóły transakcji — bez części">
        <TransactionDetailsView transaction={sampleBareTransactionDetails} />
      </Section>

      <Section title="Nie znaleziono transakcji">
        <TransactionNotFound />
      </Section>

      <Section title="Ładowanie szczegółów">
        <TransactionDetailsSkeleton />
      </Section>
    </>
  );
}
