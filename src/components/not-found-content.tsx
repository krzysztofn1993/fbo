import { ArrowLeft } from "lucide-react";
import Link from "next/link";

import { PageHeader } from "@/components/app-shell/page-header";
import { Button } from "@/components/ui/button";

/**
 * The 404 page: an unknown address, or a page that called notFound(), such
 * as the details of a transaction that does not exist. Static, with no
 * session or data.
 */
export function NotFoundContent() {
  return (
    <>
      <PageHeader
        title="Nie znaleziono"
        description="Nie ma tu strony ani danych, których szukasz. Adres mógł się zmienić albo zawierać błąd."
      />
      <div>
        <Button asChild>
          <Link href="/">
            <ArrowLeft aria-hidden="true" data-icon="inline-start" />
            Wróć na pulpit
          </Link>
        </Button>
      </div>
    </>
  );
}
