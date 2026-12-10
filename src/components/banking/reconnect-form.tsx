"use client";

// "Połącz ponownie" of a connection whose consent ends soon or ended: the
// button that starts a new sign-in at its bank for the same connection and
// sends the browser there, and why it did not, under it. The return from the
// bank renews the connection and keeps the choices of its accounts. The view
// takes its state as props, so the kitchen sink shows it with a form that
// never submits.

import { CircleAlert, RefreshCcw } from "lucide-react";
import { type FormEvent, useActionState } from "react";

import { Spinner } from "@/components/form-field";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { bankConsentTexts } from "@/i18n/pl";
import {
  type ConnectActionState,
  initialConnectActionState,
} from "@/lib/banking/action-state";
import { reconnectBank } from "@/lib/banking/actions";
import type { BankConnectionId } from "@/lib/ids";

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

/** "Połącz ponownie" of the connection `connectionId` of the bank `bankName`. */
export function ReconnectForm({
  connectionId,
  bankName,
}: {
  connectionId: BankConnectionId;
  bankName: string;
}) {
  const [state, action, pending] = useActionState(
    reconnectBank.bind(null, connectionId),
    initialConnectActionState,
  );
  return <ReconnectFormView bankName={bankName} state={state} pending={pending} submit={{ action }} />;
}

/** The button with a made-up state; it never submits. */
export function ReconnectFormPreview({
  bankName,
  state = initialConnectActionState,
  pending = false,
}: {
  bankName: string;
  state?: ConnectActionState;
  pending?: boolean;
}) {
  return (
    <ReconnectFormView bankName={bankName} state={state} pending={pending} submit={preventSubmit} />
  );
}

function ReconnectFormView({
  bankName,
  state,
  pending,
  submit,
}: {
  bankName: string;
  state: ConnectActionState;
  pending: boolean;
  submit: Submit;
}) {
  const texts = bankConsentTexts;
  // A message from before a new try would be stale while it runs.
  const shown = pending ? initialConnectActionState : state;
  return (
    <form
      action={submit.action}
      onSubmit={submit.onSubmit}
      aria-busy={pending}
      className="flex flex-col gap-3"
    >
      <Button
        type="submit"
        disabled={pending}
        className="w-full sm:w-auto sm:self-start"
        aria-label={`${texts.reconnect}: ${bankName}`}
      >
        {pending ? <Spinner /> : <RefreshCcw aria-hidden="true" data-icon="inline-start" />}
        {pending ? texts.reconnecting : texts.reconnect}
      </Button>
      {shown.status === "error" && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>{shown.message}</AlertTitle>
        </Alert>
      )}
    </form>
  );
}
