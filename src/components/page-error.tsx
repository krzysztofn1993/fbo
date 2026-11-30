import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

/**
 * The error state of a signed-in page: the data could not be loaded. The
 * `action` slot takes the retry button, which only the error boundary
 * (`src/app/(app)/error.tsx`) can wire up.
 */
export function PageError({ action }: { action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3">
      <Alert variant="destructive">
        <CircleAlert aria-hidden="true" />
        <AlertTitle>Nie udało się wczytać danych.</AlertTitle>
        <AlertDescription>
          Spróbuj ponownie. Jeśli błąd się powtarza, sprawdź, czy baza danych działa.
        </AlertDescription>
      </Alert>
      {action}
    </div>
  );
}
