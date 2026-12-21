"use client";

// The decision about a pending proposal of the chat, on its page, always as a
// whole (no item can be left out):
// - a current one: "Zatwierdź" and "Odrzuć". When the proposal changes
//   transactions that are approved already, "Zatwierdź" stays disabled until
//   the box "Tak, zmień także N zatwierdzonych transakcji" is ticked;
// - one stale because its transactions changed: "Odśwież" (a new proposal at
//   the current data, which the page then opens) and "Usuń";
// - one whose category no longer accepts it: "Usuń" and "Odrzuć".
// Each button is a form of its own action, and each answer is said in a toast,
// fired from the action itself: an apply or a reject that went through, and a
// refusal after which the proposal is decided, leave the page without this
// card. The view takes its mode as props, so the kitchen sink shows each mode
// with forms that never submit.

import { Check, RefreshCw, Trash2, X } from "lucide-react";
import { type FormEvent, type ReactNode, useActionState, useId, useState } from "react";

import { showAnswerToast } from "@/components/answer-toast";
import { Spinner } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { proposalTexts } from "@/i18n/pl";
import { messageAnswer } from "@/lib/answer-toast";
import {
  initialProposalActionState,
  type ProposalAction,
  type ProposalActionState,
} from "@/lib/chat/proposal-action-state";
import {
  applyProposalAction,
  deleteProposalAction,
  refreshProposalAction,
  rejectProposalAction,
} from "@/lib/chat/proposal-actions";
import type { ChatProposalId } from "@/lib/ids";

/** What can be decided about a pending proposal. */
export type ProposalDecisionMode = "current" | "stale-items" | "stale-category";

/** How a view submits: through its action, or not at all in the kitchen sink. */
type Submit = {
  action?: (formData: FormData) => void;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
};

type Forms = Record<ProposalAction, { submit: Submit; pending: boolean }>;

function ActionForm({
  submit,
  pending,
  children,
}: {
  submit: Submit;
  pending: boolean;
  children: ReactNode;
}) {
  return (
    <form
      action={submit.action}
      onSubmit={submit.onSubmit}
      aria-busy={pending}
      className="contents"
    >
      {children}
    </form>
  );
}

function ProposalDecisionView({
  mode,
  approvedCount,
  itemCount,
  forms,
  initialConfirmed,
}: {
  mode: ProposalDecisionMode;
  approvedCount: number;
  itemCount: number;
  forms: Forms;
  initialConfirmed: boolean;
}) {
  const texts = proposalTexts;
  const [confirmed, setConfirmed] = useState(initialConfirmed);
  const confirmId = useId();
  const noteId = useId();
  const anyPending = Object.values(forms).some((form) => form.pending);
  const needsConfirmation = approvedCount > 0;

  const description =
    mode === "current"
      ? texts.decisionDescription(itemCount)
      : mode === "stale-items"
        ? texts.staleDecisionDescription
        : texts.staleCategoryDecisionDescription;

  function button(
    action: ProposalAction,
    content: {
      label: string;
      pendingLabel: string;
      icon: ReactNode;
      variant: "default" | "outline" | "destructive";
      disabled?: boolean;
    },
  ) {
    const form = forms[action];
    return (
      <ActionForm submit={form.submit} pending={form.pending}>
        {action === "apply" && needsConfirmation && confirmed && (
          <input type="hidden" name="confirmApproved" value="on" />
        )}
        <Button
          type="submit"
          variant={content.variant}
          disabled={anyPending || content.disabled === true}
          className="w-full sm:w-auto"
        >
          {form.pending ? <Spinner /> : content.icon}
          {form.pending ? content.pendingLabel : content.label}
        </Button>
      </ActionForm>
    );
  }

  const apply = button("apply", {
    label: texts.apply,
    pendingLabel: texts.applying,
    icon: <Check aria-hidden="true" data-icon="inline-start" />,
    variant: "default",
    disabled: needsConfirmation && !confirmed,
  });
  const reject = button("reject", {
    label: texts.reject,
    pendingLabel: texts.rejecting,
    icon: <X aria-hidden="true" data-icon="inline-start" />,
    variant: "outline",
  });
  const refresh = button("refresh", {
    label: texts.refresh,
    pendingLabel: texts.refreshing,
    icon: <RefreshCw aria-hidden="true" data-icon="inline-start" />,
    variant: "default",
  });
  const remove = button("delete", {
    label: texts.remove,
    pendingLabel: texts.removing,
    icon: <Trash2 aria-hidden="true" data-icon="inline-start" />,
    variant: "destructive",
  });

  return (
    <Card role="region" aria-label={texts.decisionTitle}>
      <CardHeader>
        <CardTitle>
          <h2>{texts.decisionTitle}</h2>
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {mode === "current" && needsConfirmation && (
          <div className="flex flex-col gap-2">
            {/* A label of the touch-target height around the box. */}
            <Label htmlFor={confirmId} className="flex min-h-11 w-fit items-center gap-3 md:min-h-10">
              <Checkbox
                id={confirmId}
                checked={confirmed}
                onCheckedChange={(checked) => setConfirmed(checked === true)}
                disabled={anyPending}
                aria-describedby={noteId}
              />
              {texts.confirmApproved(approvedCount)}
            </Label>
            <p id={noteId} className="text-sm text-muted-foreground">
              {texts.confirmApprovedNote}
            </p>
          </div>
        )}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          {mode === "current" && (
            <>
              {apply}
              {reject}
            </>
          )}
          {mode === "stale-items" && (
            <>
              {refresh}
              {remove}
            </>
          )}
          {mode === "stale-category" && (
            <>
              {remove}
              {reject}
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/** The decision about the pending proposal `proposalId` in the mode its state gives. */
export function ProposalDecision({
  proposalId,
  mode,
  approvedCount,
  itemCount,
}: {
  proposalId: ChatProposalId;
  mode: ProposalDecisionMode;
  approvedCount: number;
  itemCount: number;
}) {
  // The four decisions answer in one toast. Each fires it from its action,
  // since the card may be gone when the answer arrives.
  const toastId = useId();
  const answered =
    (
      action: (previous: ProposalActionState, formData: FormData) => Promise<ProposalActionState>,
    ) =>
    async (previous: ProposalActionState, formData: FormData) => {
      const next = await action(previous, formData);
      const answer = messageAnswer(next);
      if (answer !== null) {
        showAnswerToast(answer, toastId);
      }
      return next;
    };
  const [, apply, applyPending] = useActionState(
    answered(applyProposalAction.bind(null, proposalId)),
    initialProposalActionState,
  );
  const [, reject, rejectPending] = useActionState(
    answered(rejectProposalAction.bind(null, proposalId)),
    initialProposalActionState,
  );
  const [, refresh, refreshPending] = useActionState(
    answered(refreshProposalAction.bind(null, proposalId)),
    initialProposalActionState,
  );
  const [, remove, deletePending] = useActionState(
    answered(deleteProposalAction.bind(null, proposalId)),
    initialProposalActionState,
  );
  return (
    <ProposalDecisionView
      mode={mode}
      approvedCount={approvedCount}
      itemCount={itemCount}
      forms={{
        apply: { submit: { action: apply }, pending: applyPending },
        reject: { submit: { action: reject }, pending: rejectPending },
        refresh: { submit: { action: refresh }, pending: refreshPending },
        delete: { submit: { action: remove }, pending: deletePending },
      }}
      initialConfirmed={false}
    />
  );
}

const preventSubmit: Submit = {
  onSubmit: (event) => {
    event.preventDefault();
  },
};

/**
 * The decision with made-up data, for the kitchen sink; it never submits.
 * `confirmed` ticks the box.
 */
export function ProposalDecisionPreview({
  mode,
  approvedCount,
  itemCount,
  confirmed = false,
}: {
  mode: ProposalDecisionMode;
  approvedCount: number;
  itemCount: number;
  confirmed?: boolean;
}) {
  const form = () => ({ submit: preventSubmit, pending: false });
  return (
    <ProposalDecisionView
      mode={mode}
      approvedCount={approvedCount}
      itemCount={itemCount}
      forms={{
        apply: form(),
        reject: form(),
        refresh: form(),
        delete: form(),
      }}
      initialConfirmed={confirmed}
    />
  );
}
