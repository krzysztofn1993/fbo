// The head of the page of a connection: the bank, the state of the
// connection, the day its consent ends, the last download and, for an active
// connection, "Pobierz teraz" (`children`). Takes the connection and the
// current moment (`now`) as props and reads nothing, so the kitchen sink shows
// it with a made-up connection and a fixed moment.

import { Landmark } from "lucide-react";
import type { ReactNode } from "react";

import { ConnectionDates, ConnectionStatusBadge } from "@/components/banking/bank-connection-list";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { BankConnectionDetails } from "@/lib/banking/queries";

export function ConnectionSummary({
  connection,
  now,
  headingId,
  children,
}: {
  connection: Omit<BankConnectionDetails, "accounts">;
  now: Date;
  /**
   * The ID of the heading with the name of the bank, which then takes the
   * focus a part of the page below hands back (after the last decision of
   * "Do decyzji").
   */
  headingId?: string;
  /** "Pobierz teraz", under the dates. */
  children?: ReactNode;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center gap-3">
        <Landmark aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
        <CardTitle className="fbo-label font-heading text-lg">
          <h2
            id={headingId}
            tabIndex={headingId === undefined ? undefined : -1}
            className="outline-none"
          >
            {connection.aspspName}
          </h2>
        </CardTitle>
        <ConnectionStatusBadge connection={connection} now={now} />
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ConnectionDates connection={connection} />
        {children}
      </CardContent>
    </Card>
  );
}

/** The skeleton of the page of a connection: its head and two accounts. */
export function BankConnectionSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-hidden="true">
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-44 w-full" />
      <Skeleton className="h-44 w-full" />
    </div>
  );
}
