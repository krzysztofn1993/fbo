import { ArrowLeft } from "lucide-react";
import Link from "next/link";

import { PageHeader } from "@/components/app-shell/page-header";
import { Button } from "@/components/ui/button";

type NotFoundContentProps = {
  /** The page title, the only <h1>. */
  title?: string;
  /** One line on what is missing and why. */
  description?: string;
  /** The one way back. */
  back?: { href: string; label: string };
};

/**
 * The content of a 404: a heading, one line on what is missing and one way
 * back. Without props it is the general 404, for an unknown address or a
 * notFound() that no not-found.tsx of a segment catches. A segment that looks
 * up one record passes its own title, description and way back to its list.
 * Static, with no session or data.
 */
export function NotFoundContent({
  title = "Nie znaleziono",
  description = "Nie ma tu strony ani danych, których szukasz. Adres mógł się zmienić albo zawierać błąd.",
  back = { href: "/", label: "Wróć na pulpit" },
}: NotFoundContentProps) {
  return (
    <>
      <PageHeader title={title} description={description} />
      <div>
        <Button asChild>
          <Link href={back.href}>
            <ArrowLeft aria-hidden="true" data-icon="inline-start" />
            {back.label}
          </Link>
        </Button>
      </div>
    </>
  );
}
