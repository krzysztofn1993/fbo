"use client";

// The error boundary of the signed-in pages, for errors at request time (the
// database down, a query failing). It wraps the pages of this group but not
// its shell layout, so the sidebar and the menu stay usable; it replaces the
// whole page, its own header included, so it shows a header of its own. The
// error is logged on the server, and in production the client only gets a
// generic message, so the message is not shown.

import { RotateCw } from "lucide-react";

import { PageHeader } from "@/components/app-shell/page-header";
import { PageError } from "@/components/page-error";
import { Button } from "@/components/ui/button";

export default function SignedInError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <>
      <PageHeader title="Coś poszło nie tak" />
      <PageError
        action={
          <Button variant="outline" onClick={() => retry()}>
            <RotateCw aria-hidden="true" data-icon="inline-start" />
            Spróbuj ponownie
          </Button>
        }
      />
    </>
  );
}
