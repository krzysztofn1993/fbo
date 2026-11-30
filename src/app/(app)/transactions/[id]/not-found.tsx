import { PageHeader } from "@/components/app-shell/page-header";
import { TransactionNotFound } from "@/components/transactions/transaction-details";

// Shown when the details page calls notFound(): a malformed or unknown ID. It
// replaces the page inside the app shell, so the menu stays and the way back
// leads to the list rather than to the home page. Static, with no session or
// data.

export default function TransactionNotFoundPage() {
  return (
    <>
      <PageHeader
        title="Nie znaleziono transakcji"
        back={{ href: "/transactions", label: "← Transakcje" }}
      />
      <TransactionNotFound />
    </>
  );
}
