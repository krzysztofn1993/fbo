"use client";

// "Spróbuj ponownie" of a part of a page read from another system: renders
// the page again on the server, so the part asks once more, while the rest of
// the page stays.

import { RotateCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { Spinner } from "@/components/form-field";
import { Button } from "@/components/ui/button";

export function RefreshButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      variant="outline"
      disabled={pending}
      onClick={() => {
        startTransition(() => {
          router.refresh();
        });
      }}
    >
      {pending ? <Spinner /> : <RotateCw aria-hidden="true" data-icon="inline-start" />}
      Spróbuj ponownie
    </Button>
  );
}
