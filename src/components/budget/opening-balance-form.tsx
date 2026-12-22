"use client";

// The forms of the opening balances in the card "Pula" of the budget page,
// one row per account: entering the balance of an account on the first day of
// the month (its field always open while the account has none), correcting it
// behind "Popraw" or "Wpisz saldo", with the deletion of one entered by hand
// asked first in the same place; and the decision about a difference between
// a stored and a computed balance ("Przyjmij wyliczone" / "Zostaw wpisane").
// Every answer is said in a toast, and a refused amount also stays under its
// field. Each has a view that takes its state as props, so the kitchen sink
// shows the refusals of fields with made-up data and a form that never
// submits. Every form carries `data-keeps-draft`: a save stays on the page
// and keeps an open draft of the plan.
//
// Amounts come from the server as text: the field's starting value and the
// computed balance the decision was shown with, which the action compares
// with the one it computes again.
//
// Focus never falls to the page: a save or a deletion that closes the form
// gives it to the button that opens it again (also when the save gave an
// account its first balance, and its always open field went away), a
// deletion that leaves the account without a balance gives it to the field
// open again, the question before a deletion takes it to its "Anuluj" and
// gives it back to "Usuń saldo" when "Anuluj" or Escape takes it back
// (`useDeleteQuestion` in `src/components/delete-question.ts`), and a
// decision that takes its buttons away gives it to the name of the account of
// its row (`BalanceRowStatus`, `balanceRowNameId`).

import { Pencil, Plus, Save, Trash2 } from "lucide-react";
import {
  createContext,
  type FormEvent,
  type ReactNode,
  use,
  useActionState,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import { showAnswerToast, useAnswerToast } from "@/components/answer-toast";
import { useDeleteQuestion, useDeleteQuestionKeyboard } from "@/components/delete-question";
import { Field, Spinner } from "@/components/form-field";
import { balanceRowNameId } from "@/components/month-overview/balance-row";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { openingBalanceFormTexts as texts } from "@/i18n/pl";
import { messageAnswer } from "@/lib/answer-toast";
import {
  acceptComputedOpeningBalance,
  deleteOpeningBalanceAction,
  keepStoredOpeningBalance,
  saveOpeningBalance,
} from "@/lib/balances/actions";
import {
  type BalanceActionState,
  initialBalanceActionState,
} from "@/lib/balances/balance-action-state";
import type { AccountId } from "@/lib/ids";
import { AMOUNT_INPUT_MAX_LENGTH } from "@/lib/money/parse";
import type { Month } from "@/lib/reporting/month";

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

type FormBinding = {
  state: BalanceActionState;
  pending: boolean;
  submit: Submit;
};

/**
 * The made-up states of the forms in the kitchen sink, by account. With them
 * every form of the pool is a preview that never submits.
 */
export type OpeningBalancePreviews = {
  editors?: Partial<Record<AccountId, OpeningBalanceEditorPreviewState>>;
};

/** The account and the month a form writes, sent in hidden fields. */
function HiddenTarget({ accountId, month }: { accountId: AccountId; month: Month }) {
  return (
    <>
      <input type="hidden" name="accountId" value={accountId} />
      <input type="hidden" name="month" value={month} />
    </>
  );
}

/** The name of a button with the account it is for, as every row has the same button. */
const forAccount = texts.forAccount;

/** What the editor of one account's balance needs to know. */
export type OpeningBalanceEditorProps = {
  accountId: AccountId;
  accountName: string;
  month: Month;
  currency: string;
  /** The stored balance as the field starts with it ("-1234,56"), or null when none is stored. */
  storedAmount: string | null;
  /** Whether the stored balance was entered by hand, so it can be deleted. */
  deletable: boolean;
  /**
   * The month the balance is computed from once the one entered by hand is
   * deleted ("z marca 2026"), or null when there is none.
   */
  computedFrom: string | null;
  /**
   * Whether the field is open without a button that opens it, and without
   * "Anuluj": the account has no balance yet.
   */
  alwaysOpen: boolean;
};

/** The made-up state of an editor in the kitchen sink: open, asking before a deletion, or with a refused amount. */
export type OpeningBalanceEditorPreviewState = {
  open?: boolean;
  confirmingDelete?: boolean;
  saveState?: BalanceActionState;
};

/**
 * The balance of one account: "Wpisz saldo" or "Popraw" opens the form in
 * place, or the field is always open while the account has none; a save or a
 * deletion that changed something closes it. Each answer is a toast, one base
 * ID for both forms.
 */
export function OpeningBalanceEditor(props: OpeningBalanceEditorProps) {
  const [open, setOpen] = useState(false);
  const [saveState, saveAction, saving] = useActionState(
    async (previous: BalanceActionState, formData: FormData) => {
      const next = await saveOpeningBalance(previous, formData);
      if (next.status === "saved") {
        setOpen(false);
      }
      return next;
    },
    initialBalanceActionState,
  );
  const [deleteState, deleteAction, deleting] = useActionState(
    async (previous: BalanceActionState, formData: FormData) => {
      const next = await deleteOpeningBalanceAction(previous, formData);
      if (next.status === "saved") {
        setOpen(false);
      }
      return next;
    },
    initialBalanceActionState,
  );
  const toastId = useId();
  useAnswerToast(messageAnswer(saveState), saveState, toastId);
  useAnswerToast(messageAnswer(deleteState), deleteState, toastId);
  return (
    <OpeningBalanceEditorView
      {...props}
      open={open}
      onOpenChange={setOpen}
      initiallyConfirming={false}
      save={{ state: saveState, pending: saving, submit: { action: saveAction } }}
      remove={{ state: deleteState, pending: deleting, submit: { action: deleteAction } }}
    />
  );
}

/** The editor with a made-up state; it never submits. */
export function OpeningBalanceEditorPreview({
  preview = {},
  ...props
}: OpeningBalanceEditorProps & { preview?: OpeningBalanceEditorPreviewState }) {
  const [open, setOpen] = useState(preview.open ?? false);
  return (
    <OpeningBalanceEditorView
      {...props}
      open={open}
      onOpenChange={setOpen}
      initiallyConfirming={preview.confirmingDelete ?? false}
      save={{
        state: preview.saveState ?? initialBalanceActionState,
        pending: false,
        submit: preventSubmit,
      }}
      remove={{ state: initialBalanceActionState, pending: false, submit: preventSubmit }}
    />
  );
}

function OpeningBalanceEditorView({
  accountId,
  accountName,
  month,
  currency,
  storedAmount,
  deletable,
  computedFrom,
  alwaysOpen,
  open,
  onOpenChange,
  initiallyConfirming,
  save,
  remove,
}: OpeningBalanceEditorProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initiallyConfirming: boolean;
  save: FormBinding;
  remove: FormBinding;
}) {
  const toggleRef = useRef<HTMLButtonElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  // The state a closing or an opening of the form left behind: a refusal from
  // before is not shown in a form opened again.
  const [dismissed, setDismissed] = useState<readonly BalanceActionState[]>([]);
  const busy = save.pending || remove.pending;
  const current = (binding: FormBinding) =>
    busy || dismissed.includes(binding.state) ? initialBalanceActionState : binding.state;
  const saveShown = current(save);
  const amountError =
    saveShown.status === "error" && saveShown.field === "amount" ? saveShown.message : null;
  const typedAmount = saveShown.status === "error" ? saveShown.amount : undefined;

  function openForm() {
    flushSync(() => {
      setDismissed([save.state, remove.state]);
      onOpenChange(true);
    });
    amountRef.current?.focus();
  }

  function closeForm() {
    flushSync(() => {
      setDismissed([save.state, remove.state]);
      onOpenChange(false);
    });
    toggleRef.current?.focus();
  }

  // The form shows when it is opened, or always while the account has no
  // balance.
  const shownOpen = open || alwaysOpen;

  // A save or a deletion closes the form under its focused button, and the
  // first balance of an account takes its always open field away: the focus
  // goes to the button that opens the form again, not to the page.
  const wasOpen = useRef(shownOpen);
  useEffect(() => {
    if (wasOpen.current && !shownOpen && document.activeElement === document.body) {
      toggleRef.current?.focus();
    }
    wasOpen.current = shownOpen;
  }, [shownOpen]);

  // A deletion that leaves the account without a balance opens its field for
  // good under the focused "Usuń": the focus goes to the field.
  const wasAlwaysOpen = useRef(alwaysOpen);
  useEffect(() => {
    if (!wasAlwaysOpen.current && alwaysOpen && document.activeElement === document.body) {
      amountRef.current?.focus();
    }
    wasAlwaysOpen.current = alwaysOpen;
  }, [alwaysOpen]);

  return (
    <div className="flex flex-col gap-3">
      {shownOpen ? (
        <div
          // A field always open is a new one, empty, once a deletion leaves
          // the account without a balance.
          key={alwaysOpen ? "always-open" : "opened"}
          className="flex flex-col gap-4 border-l-2 pl-3"
        >
          <form
            action={save.submit.action}
            onSubmit={save.submit.onSubmit}
            aria-busy={save.pending}
            aria-label={texts.formName(accountName)}
            data-keeps-draft=""
            className="flex flex-col gap-4"
          >
            <HiddenTarget accountId={accountId} month={month} />
            <Field label={texts.amountLabel(currency)} error={amountError} note={texts.amountNote}>
              {({ id, describedBy, invalid }) => (
                <Input
                  ref={amountRef}
                  id={id}
                  name="amount"
                  type="text"
                  autoComplete="off"
                  placeholder="0,00"
                  maxLength={AMOUNT_INPUT_MAX_LENGTH}
                  defaultValue={typedAmount ?? storedAmount ?? ""}
                  // Every row has the same field: its name also says the account.
                  aria-label={forAccount(texts.amountLabel(currency), accountName)}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  className="tabular-nums sm:max-w-64"
                />
              )}
            </Field>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <Button type="submit" disabled={busy} className="w-full sm:w-auto">
                {save.pending ? <Spinner /> : <Save aria-hidden="true" data-icon="inline-start" />}
                {save.pending ? texts.saving : texts.save}
              </Button>
              {!alwaysOpen && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={closeForm}
                  className="w-full sm:w-auto"
                >
                  {texts.cancel}
                </Button>
              )}
            </div>
          </form>
          {deletable && !alwaysOpen && (
            <DeleteBalanceForm
              accountId={accountId}
              month={month}
              computedFrom={computedFrom}
              binding={remove}
              busy={busy}
              initiallyConfirming={initiallyConfirming}
            />
          )}
        </div>
      ) : (
        <Button
          ref={toggleRef}
          type="button"
          variant="outline"
          onClick={openForm}
          aria-label={forAccount(storedAmount === null ? texts.enter : texts.correct, accountName)}
          className="w-full sm:w-fit"
        >
          {storedAmount === null ? (
            <Plus aria-hidden="true" data-icon="inline-start" />
          ) : (
            <Pencil aria-hidden="true" data-icon="inline-start" />
          )}
          {storedAmount === null ? texts.enter : texts.correct}
        </Button>
      )}
    </div>
  );
}

/**
 * The deletion of a balance entered by hand: "Usuń saldo" asks first, and
 * only "Usuń" deletes; the month is then computed again, or has no balance.
 */
function DeleteBalanceForm({
  accountId,
  month,
  computedFrom,
  binding,
  busy,
  initiallyConfirming,
}: {
  accountId: AccountId;
  month: Month;
  computedFrom: string | null;
  binding: FormBinding;
  busy: boolean;
  initiallyConfirming: boolean;
}) {
  const question = useDeleteQuestion(initiallyConfirming);
  const { onKeyDown } = useDeleteQuestionKeyboard(question, { busy, deleting: binding.pending });
  const { open, ask, takeBack, askRef, takeBackRef } = question;
  const questionId = useId();
  return (
    <form
      action={binding.submit.action}
      onSubmit={binding.submit.onSubmit}
      aria-busy={binding.pending}
      data-keeps-draft=""
      className="flex flex-col gap-3 border-t pt-4"
    >
      <HiddenTarget accountId={accountId} month={month} />
      {open ? (
        <div
          role="group"
          aria-labelledby={questionId}
          onKeyDown={onKeyDown}
          className="flex flex-col gap-3"
        >
          <p id={questionId} className="fbo-label text-sm font-medium">
            {texts.deleteQuestion}{" "}
            {computedFrom === null
              ? texts.afterDeleteNone
              : texts.afterDeleteComputed(computedFrom)}
          </p>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button type="submit" variant="destructive" disabled={busy} className="w-full sm:w-auto">
              {binding.pending ? (
                <Spinner />
              ) : (
                <Trash2 aria-hidden="true" data-icon="inline-start" />
              )}
              {binding.pending ? texts.deleting : texts.delete}
            </Button>
            <Button
              ref={takeBackRef}
              type="button"
              variant="outline"
              disabled={busy}
              onClick={takeBack}
              className="w-full sm:w-auto"
            >
              {texts.cancel}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          ref={askRef}
          type="button"
          variant="outline"
          disabled={busy}
          onClick={ask}
          className="w-full sm:w-fit"
        >
          <Trash2 aria-hidden="true" data-icon="inline-start" />
          {texts.askDelete}
        </Button>
      )}
    </form>
  );
}

/** What the decision about a difference needs to know. */
export type BalanceDecisionProps = {
  accountId: AccountId;
  accountName: string;
  month: Month;
  /** The computed balance the item shows, in minor units as digits with an optional minus. */
  expectedComputedMinor: string;
};

/**
 * The status of the row of a decision: `report` names the element of the row
 * that takes the focus once a decision took its buttons away.
 */
const DecisionReport = createContext<{ report: (focusId: string) => void } | null>(null);

/**
 * Moves the focus the vanished button of a decision had to the element with
 * the reported ID, after the render that took the button away. Each report is
 * a new object, so a second decision still moves the focus, while the effects
 * run again for a page kept hidden and shown again move it no second time.
 */
function useDecisionStatus() {
  const [report, setReport] = useState<{ focusId: string } | null>(null);
  const focused = useRef(report);
  useEffect(() => {
    if (report === null || report === focused.current) {
      return;
    }
    focused.current = report;
    document.getElementById(report.focusId)?.focus();
  }, [report]);
  return useCallback((focusId: string) => setReport({ focusId }), []);
}

/**
 * The status of one row of the pool, around its content. A decision that
 * changed something takes its buttons away, so its focus goes to the name of
 * the account of the row; its message is a toast.
 */
export function BalanceRowStatus({ children }: { children: ReactNode }) {
  const report = useDecisionStatus();
  const status = useMemo(() => ({ report }), [report]);
  return <DecisionReport value={status}>{children}</DecisionReport>;
}

/**
 * "Przyjmij wyliczone" and "Zostaw wpisane" for the difference between the
 * stored and the computed balance of an account. Each answer is a toast,
 * fired when it comes, since a decision that changed something takes the
 * buttons away in the same render; the focus then goes to the name of the
 * account of its row (`BalanceRowStatus`).
 */
export function BalanceDecision(props: BalanceDecisionProps) {
  const status = use(DecisionReport);
  const toastId = useId();
  const decide =
    (action: typeof acceptComputedOpeningBalance) =>
    async (previous: BalanceActionState, formData: FormData) => {
      const next = await action(previous, formData);
      const answer = messageAnswer(next);
      if (answer !== null) {
        showAnswerToast(answer, toastId);
      }
      if (next.status === "saved") {
        status?.report(balanceRowNameId(props.month, props.accountId));
      }
      return next;
    };
  const [acceptState, acceptAction, accepting] = useActionState(
    decide(acceptComputedOpeningBalance),
    initialBalanceActionState,
  );
  const [keepState, keepAction, keeping] = useActionState(
    decide(keepStoredOpeningBalance),
    initialBalanceActionState,
  );
  return (
    <BalanceDecisionView
      {...props}
      accept={{ state: acceptState, pending: accepting, submit: { action: acceptAction } }}
      keep={{ state: keepState, pending: keeping, submit: { action: keepAction } }}
    />
  );
}

/** The decision for the kitchen sink; it never submits. */
export function BalanceDecisionPreview(props: BalanceDecisionProps) {
  const idle = { state: initialBalanceActionState, pending: false, submit: preventSubmit };
  return <BalanceDecisionView {...props} accept={idle} keep={idle} />;
}

function BalanceDecisionView({
  accountId,
  accountName,
  month,
  expectedComputedMinor,
  accept,
  keep,
}: BalanceDecisionProps & {
  accept: FormBinding;
  keep: FormBinding;
}) {
  const busy = accept.pending || keep.pending;
  const decisions = [
    { binding: accept, name: texts.accept },
    { binding: keep, name: texts.keep },
  ];
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
      {decisions.map(({ binding, name }) => (
        <form
          key={name}
          action={binding.submit.action}
          onSubmit={binding.submit.onSubmit}
          aria-busy={binding.pending}
          data-keeps-draft=""
        >
          <HiddenTarget accountId={accountId} month={month} />
          <input type="hidden" name="expectedComputedMinor" value={expectedComputedMinor} />
          <Button
            type="submit"
            variant="outline"
            disabled={busy}
            aria-label={forAccount(name, accountName)}
            className="w-full sm:w-auto"
          >
            {binding.pending && <Spinner />}
            {name}
          </Button>
        </form>
      ))}
    </div>
  );
}
