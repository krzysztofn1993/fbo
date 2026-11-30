import { CircleAlert } from "lucide-react";

import { Alert, AlertTitle } from "@/components/ui/alert";

/** Shown by a page when `DATABASE_URL` is missing or invalid. */
export function DatabaseNotConfigured() {
  return (
    <Alert variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertTitle>Baza danych nie jest skonfigurowana.</AlertTitle>
    </Alert>
  );
}
