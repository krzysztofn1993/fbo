"use client";

// "Usuń połączenie" of the page of a connection. The first button only asks:
// the question takes its place in the same card, says that the transactions
// and their categories stay, and only "Tak, usuń połączenie" removes, while
// "Nie usuwaj" takes the question back. The question takes the focus to its
// confirming button and gives it back to "Usuń połączenie" when it goes away
// unanswered, by "Nie usuwaj" or by Escape inside the question. A connection
// whose consent the intermediary did not confirm the end of
// (`revocation_failed`) shows that state instead, with "Spróbuj
// ponownie", which asks the intermediary again without another question, and
// takes the focus when a removal sent from this card failed and took it from
// the page; a page that opens in that state leaves the focus, and the scroll,
// where they are. The view takes its state as props, so the kitchen sink
// shows each state with a form that never submits.

import { CircleAlert, RotateCw, Trash2, TriangleAlert } from "lucide-react";
import { type FormEvent, useActionState, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Spinner } from "@/components/form-field";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { bankConnectionStatusNames, bankDisconnectTexts } from "@/i18n/pl";
import {
  type DisconnectActionState,
  initialDisconnectActionState,
} from "@/lib/banking/action-state";
import { disconnectBankConnection } from "@/lib/banking/actions";
import type { BankConnectionDetails } from "@/lib/banking/queries";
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

/** The states of a connection that can be removed; a deleted one has no card. */
type RemovableStatus = Exclude<BankConnectionDetails["status"], "deleted">;

/** The removal of the connection `connectionId` of the bank `bankName` in the state `status`. */
export function DisconnectCard({
  connectionId,
  bankName,
  status,
}: {
  connectionId: BankConnectionId;
  bankName: string;
  status: RemovableStatus;
}) {
  const [state, action, pending] = useActionState(
    disconnectBankConnection.bind(null, connectionId),
    initialDisconnectActionState,
  );
  // Whether this card has sent a removal since the page opened: only then can
  // the failed state take the focus from the page.
  const [sent, setSent] = useState(false);
  if (pending && !sent) {
    setSent(true);
  }
  return (
    <DisconnectCardView
      bankName={bankName}
      status={status}
      state={state}
      pending={pending}
      submit={{ action }}
      initiallyConfirming={false}
      focusRetry={sent}
    />
  );
}

/** The card with a made-up state, the question open when `confirming`; it never submits. */
export function DisconnectCardPreview({
  bankName,
  status,
  state = initialDisconnectActionState,
  pending = false,
  confirming = false,
}: {
  bankName: string;
  status: RemovableStatus;
  state?: DisconnectActionState;
  pending?: boolean;
  confirming?: boolean;
}) {
  return (
    <DisconnectCardView
      bankName={bankName}
      status={status}
      state={state}
      pending={pending}
      submit={preventSubmit}
      initiallyConfirming={confirming}
      focusRetry={false}
    />
  );
}

function DisconnectCardView({
  bankName,
  status,
  state,
  pending,
  submit,
  initiallyConfirming,
  focusRetry,
}: {
  bankName: string;
  status: RemovableStatus;
  state: DisconnectActionState;
  pending: boolean;
  submit: Submit;
  initiallyConfirming: boolean;
  /** Whether "Spróbuj ponownie" takes the focus the failed removal left on the page. */
  focusRetry: boolean;
}) {
  const texts = bankDisconnectTexts;
  // A message from before a new try would be stale while it runs.
  const shown = pending ? initialDisconnectActionState : state;
  return (
    <Card data-testid="disconnect-card">
      <CardHeader>
        <CardTitle className="font-heading text-base">
          <h2>{texts.title}</h2>
        </CardTitle>
        {status !== "revocation_failed" && <CardDescription>{texts.description}</CardDescription>}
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
          {status === "revocation_failed" ? (
            <RetryRemoval bankName={bankName} pending={pending} takeFocus={focusRetry} />
          ) : (
            <AskRemoval
              bankName={bankName}
              pending={pending}
              initiallyConfirming={initiallyConfirming}
            />
          )}
        </form>
      </CardContent>
    </Card>
  );
}

/** "Usuń połączenie", then the question with "Tak, usuń połączenie" and "Nie usuwaj". */
function AskRemoval({
  bankName,
  pending,
  initiallyConfirming,
}: {
  bankName: string;
  pending: boolean;
  initiallyConfirming: boolean;
}) {
  const texts = bankDisconnectTexts;
  const [confirming, setConfirming] = useState(initiallyConfirming);
  const questionId = useId();
  const noteId = useId();
  const askRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  function ask(next: boolean) {
    flushSync(() => setConfirming(next));
    (next ? confirmRef : askRef).current?.focus();
  }

  if (!confirming) {
    return (
      <Button
        ref={askRef}
        type="button"
        variant="destructive"
        disabled={pending}
        onClick={() => ask(true)}
        className="w-full sm:w-fit"
        aria-label={`${texts.ask}: ${bankName}`}
      >
        <Trash2 aria-hidden="true" data-icon="inline-start" />
        {texts.ask}
      </Button>
    );
  }
  return (
    <div
      role="group"
      aria-labelledby={questionId}
      // Escape takes the question back as "Nie usuwaj" does, but not while a removal runs.
      onKeyDown={(event) => {
        if (event.key === "Escape" && !pending) {
          event.preventDefault();
          ask(false);
        }
      }}
      className="flex flex-col gap-3"
    >
      <p id={questionId} className="fbo-label text-sm font-medium">
        {texts.question(bankName)}
      </p>
      <p id={noteId} className="text-sm text-muted-foreground">
        {texts.dataStays}
      </p>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button
          ref={confirmRef}
          type="submit"
          variant="destructive"
          disabled={pending}
          aria-describedby={noteId}
          className="w-full sm:w-auto"
        >
          {pending ? <Spinner /> : <Trash2 aria-hidden="true" data-icon="inline-start" />}
          {pending ? texts.pending : texts.confirm}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => ask(false)}
          className="w-full sm:w-auto"
        >
          {texts.cancel}
        </Button>
      </div>
    </div>
  );
}

/** The consent was not revoked: the state, and "Spróbuj ponownie". */
function RetryRemoval({
  bankName,
  pending,
  takeFocus,
}: {
  bankName: string;
  pending: boolean;
  takeFocus: boolean;
}) {
  const texts = bankDisconnectTexts;
  // A removal whose revocation failed takes away the focused "Tak, usuń
  // połączenie": the focus goes to "Spróbuj ponownie", not to the page. Only
  // after that removal: on a page that opens in this state the focus is on
  // the page too, and taking it would scroll the page to this card.
  const retryRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (takeFocus && document.activeElement === document.body) {
      retryRef.current?.focus();
    }
  }, [takeFocus]);
  return (
    <>
      <Alert data-testid="revocation-failed">
        <TriangleAlert aria-hidden="true" />
        <AlertTitle>{bankConnectionStatusNames.revocation_failed}</AlertTitle>
        <AlertDescription>{texts.failedDescription}</AlertDescription>
      </Alert>
      <Button
        ref={retryRef}
        type="submit"
        disabled={pending}
        className="w-full sm:w-fit"
        aria-label={`${texts.retry}: ${bankName}`}
      >
        {pending ? <Spinner /> : <RotateCw aria-hidden="true" data-icon="inline-start" />}
        {pending ? texts.retrying : texts.retry}
      </Button>
    </>
  );
}
