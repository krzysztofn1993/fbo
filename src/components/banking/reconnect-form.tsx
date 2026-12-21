"use client";

// "Połącz ponownie" of a connection whose consent ends soon or ended: the
// button that starts a new sign-in at its bank for the same connection and
// sends the browser there, and why it did not, in a toast. The return from
// the bank renews the connection and keeps the choices of its accounts. The
// view takes the pending state as a prop, so the kitchen sink shows it with a
// form that never submits.

import { RefreshCcw } from "lucide-react";
import { type FormEvent, useActionState } from "react";

import { useAnswerToast } from "@/components/answer-toast";
import { Spinner } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { bankConsentTexts } from "@/i18n/pl";
import { connectAnswer, initialConnectActionState } from "@/lib/banking/action-state";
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
  useAnswerToast(connectAnswer(state), state);
  return <ReconnectFormView bankName={bankName} pending={pending} submit={{ action }} />;
}

/** The button, pending or not; it never submits. */
export function ReconnectFormPreview({
  bankName,
  pending = false,
}: {
  bankName: string;
  pending?: boolean;
}) {
  return <ReconnectFormView bankName={bankName} pending={pending} submit={preventSubmit} />;
}

function ReconnectFormView({
  bankName,
  pending,
  submit,
}: {
  bankName: string;
  pending: boolean;
  submit: Submit;
}) {
  const texts = bankConsentTexts;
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
    </form>
  );
}
