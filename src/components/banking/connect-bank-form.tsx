"use client";

// The form "Połącz bank": a bank chosen from the list of the intermediary,
// searched by a fragment of its name, and a button that sends the browser to
// the bank's own page, where the connection is confirmed. A bank that is
// already connected is not on the list. The view takes its state as props,
// so the kitchen sink shows it with made-up banks and a form that never
// submits.

import { CircleAlert, Landmark } from "lucide-react";
import { type FormEvent, useActionState } from "react";

import { Spinner } from "@/components/form-field";
import { SearchCombobox } from "@/components/search-combobox";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  type ConnectActionState,
  initialConnectActionState,
} from "@/lib/banking/action-state";
import { startBankConnection } from "@/lib/banking/actions";
import type { SearchGroup } from "@/lib/search-options";

/** How a view submits: through its action, or not at all in the kitchen sink. */
type Submit = {
  action?: (formData: FormData) => void;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
};

const preventSubmit: Submit = {
  onSubmit: (event) => {
    event.preventDefault();
  },
};

/** The form with the names of the banks that can be connected. */
export function ConnectBankForm({ banks }: { banks: readonly string[] }) {
  const [state, action, pending] = useActionState(startBankConnection, initialConnectActionState);
  return <ConnectBankFormView banks={banks} state={state} pending={pending} submit={{ action }} />;
}

/** The form with made-up banks and state; it never submits. */
export function ConnectBankFormPreview({
  banks,
  state = initialConnectActionState,
  pending = false,
}: {
  banks: readonly string[];
  state?: ConnectActionState;
  pending?: boolean;
}) {
  return (
    <ConnectBankFormView banks={banks} state={state} pending={pending} submit={preventSubmit} />
  );
}

function ConnectBankFormView({
  banks,
  state,
  pending,
  submit,
}: {
  banks: readonly string[];
  state: ConnectActionState;
  pending: boolean;
  submit: Submit;
}) {
  const groups: SearchGroup[] = [{ options: banks.map((name) => ({ value: name, label: name })) }];
  // A message from before a new submit would be stale while it runs.
  const shown = pending ? initialConnectActionState : state;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-heading text-base">Połącz bank</CardTitle>
        <CardDescription>
          Połączenie potwierdzisz na stronie banku. Aplikacja tylko czyta operacje i salda, nie
          zleca przelewów.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          action={submit.action}
          onSubmit={submit.onSubmit}
          aria-busy={pending}
          className="flex flex-col gap-4"
        >
          {shown.status === "error" && (
            <Alert variant="destructive">
              <CircleAlert aria-hidden="true" />
              <AlertTitle>{shown.message}</AlertTitle>
            </Alert>
          )}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1">
              <SearchCombobox
                name="bank"
                label="Bank"
                groups={groups}
                emptyLabel="Wybierz bank"
                emptyChoosable={false}
                searchLabel="Szukaj banku"
                searchPlaceholder="Fragment nazwy"
                listLabel="Banki"
                noResult={banks.length === 0 ? "Wszystkie banki są już połączone." : "Nie ma takiego banku."}
              />
            </div>
            <Button type="submit" disabled={pending} className="w-full sm:w-auto">
              {pending ? <Spinner /> : <Landmark aria-hidden="true" data-icon="inline-start" />}
              {pending ? "Łączenie…" : "Połącz bank"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
