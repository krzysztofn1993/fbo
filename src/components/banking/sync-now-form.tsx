"use client";

// "Pobierz teraz" of a connection: the button that downloads the transactions
// of its accounts now, and the result under it in numbers, each name of a
// number a term that explains it, with the skipped
// transactions by reason in details that open and a line for each balance of
// an account of the bank it did not keep, or why nothing was downloaded;
// under a download that went through, the number of new suggestions of
// categories, or that they could not be counted, and how many new
// transactions went to the local model just now. Each result is also said in
// a one-line toast (`syncAnswer`), which is the one a screen reader
// announces, so the detail under the button has no live region (its boxes
// are notes, not the alerts `Alert` draws by default). The view
// takes its state as props, so the kitchen sink shows each result with a
// form that never submits, and fires no toast.

import { CircleAlert, CircleCheck, Download, Info, TriangleAlert } from "lucide-react";
import { type FormEvent, useActionState } from "react";

import { useAnswerToast } from "@/components/answer-toast";
import { Spinner } from "@/components/form-field";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Term, TermSentence } from "@/components/ui/term";
import {
  BANK_SYNC_CONSENT_EXPIRED,
  BANK_SYNC_NOT_ACTIVE,
  BANK_SYNC_PSU_HEADERS_MISSING,
  BANK_SYNC_RUNNING,
  BANK_SYNC_SKIPPED_DETAILS,
  BANK_SYNC_SUGGESTIONS_FAILED,
  bankBalanceWarningText,
  bankSkipReasonNames,
  bankSyncConflictText,
  bankSyncFailedText,
  bankSyncModelText,
  bankSyncRateLimitedText,
  bankSyncResultParts,
  bankSyncSuggestionsText,
} from "@/i18n/pl";
import {
  initialSyncActionState,
  syncAnswer,
  type SyncActionState,
} from "@/lib/banking/action-state";
import { syncBankConnectionNow } from "@/lib/banking/actions";
import type { SkipReason } from "@/lib/banking/entries";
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

/** "Pobierz teraz" of the connection `connectionId` of the bank `bankName`. */
export function SyncNowForm({
  connectionId,
  bankName,
}: {
  connectionId: BankConnectionId;
  bankName: string;
}) {
  const [state, action, pending] = useActionState(
    syncBankConnectionNow.bind(null, connectionId),
    initialSyncActionState,
  );
  useAnswerToast(syncAnswer(state), state);
  return <SyncNowFormView bankName={bankName} state={state} pending={pending} submit={{ action }} />;
}

/** The button with a made-up result; it never submits. */
export function SyncNowFormPreview({
  bankName,
  state = initialSyncActionState,
  pending = false,
}: {
  bankName: string;
  state?: SyncActionState;
  pending?: boolean;
}) {
  return (
    <SyncNowFormView bankName={bankName} state={state} pending={pending} submit={preventSubmit} />
  );
}

function SyncNowFormView({
  bankName,
  state,
  pending,
  submit,
}: {
  bankName: string;
  state: SyncActionState;
  pending: boolean;
  submit: Submit;
}) {
  // A result from before a new download would be stale while it runs.
  const shown = pending ? initialSyncActionState : state;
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
        aria-label={`Pobierz teraz: ${bankName}`}
      >
        {pending ? <Spinner /> : <Download aria-hidden="true" data-icon="inline-start" />}
        {pending ? "Pobieranie…" : "Pobierz teraz"}
      </Button>
      <div>
        <SyncResult state={shown} />
      </div>
    </form>
  );
}

/** What the last download said, or nothing before one. */
function SyncResult({ state }: { state: SyncActionState }) {
  switch (state.status) {
    case "idle":
      return null;
    case "succeeded": {
      // The names in the order of the reasons; `entries.ts` itself is for the server.
      const reasons = (Object.keys(bankSkipReasonNames) as SkipReason[]).filter(
        (reason) => state.counts.skipped[reason] > 0,
      );
      const balanceWarnings = state.balanceWarnings ?? [];
      const { newSuggestions, modelQueued = 0, modelMore = false } = state.counts;
      return (
        <div className="flex flex-col gap-2">
          <Alert role="note" data-testid="sync-result">
            <CircleCheck aria-hidden="true" />
            <AlertTitle>
              <TermSentence parts={bankSyncResultParts(state.counts)} />
            </AlertTitle>
            {(reasons.length > 0 || state.psuHeadersMissing || balanceWarnings.length > 0) && (
              <AlertDescription>
                {reasons.length > 0 && (
                  <details>
                    <summary className="cursor-pointer">{BANK_SYNC_SKIPPED_DETAILS}</summary>
                    <ul className="mt-1 flex flex-col gap-0.5">
                      {reasons.map((reason) => (
                        <li key={reason}>
                          <Term term={`bankSkipReason.${reason}`}>
                            {bankSkipReasonNames[reason]}
                          </Term>
                          : {state.counts.skipped[reason]}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {state.psuHeadersMissing && <p>{BANK_SYNC_PSU_HEADERS_MISSING}</p>}
                {balanceWarnings.map((warning, index) => (
                  <p key={index} data-testid="balance-warning">
                    {bankBalanceWarningText(warning)}
                  </p>
                ))}
              </AlertDescription>
            )}
          </Alert>
          {newSuggestions !== undefined && (
            <p data-testid="sync-suggestions" className="text-sm text-muted-foreground">
              {newSuggestions === null
                ? BANK_SYNC_SUGGESTIONS_FAILED
                : bankSyncSuggestionsText(newSuggestions)}
            </p>
          )}
          {modelQueued > 0 && (
            <p data-testid="sync-model" className="text-sm text-muted-foreground">
              {bankSyncModelText(modelQueued, modelMore)}
            </p>
          )}
        </div>
      );
    }
    case "rate_limited":
      return (
        <Alert role="note" data-testid="sync-result">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>{bankSyncRateLimitedText(new Date(state.nextAttemptAt), state.nextAttemptTomorrow)}</AlertTitle>
        </Alert>
      );
    case "running":
      return (
        <Alert role="note" data-testid="sync-result">
          <Info aria-hidden="true" />
          <AlertTitle>{BANK_SYNC_RUNNING}</AlertTitle>
        </Alert>
      );
    case "reconnect_required":
      return <SyncProblem>{BANK_SYNC_CONSENT_EXPIRED}</SyncProblem>;
    case "not_active":
      return <SyncProblem>{BANK_SYNC_NOT_ACTIVE}</SyncProblem>;
    case "conflict":
      return <SyncProblem>{bankSyncConflictText(state.accountName)}</SyncProblem>;
    case "failed":
      return <SyncProblem>{bankSyncFailedText(state.errorCode)}</SyncProblem>;
    case "error":
      return <SyncProblem>{state.message}</SyncProblem>;
  }
}

function SyncProblem({ children }: { children: string }) {
  return (
    <Alert role="note" variant="destructive" data-testid="sync-result">
      <CircleAlert aria-hidden="true" />
      <AlertTitle>{children}</AlertTitle>
    </Alert>
  );
}
