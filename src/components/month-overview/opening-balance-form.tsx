"use client";

// The forms of the opening balances on the month overview: entering or
// correcting the balance of an account on the first day of the month, with
// the deletion of one entered by hand asked first in the same place; and the
// decision about a difference between a stored and a computed balance
// ("Przyjmij wyliczone" / "Zostaw wpisane") in "Wymaga uwagi". Each has a view
// that takes its state as props, so the kitchen sink shows the states with
// made-up data and a form that never submits.
//
// Amounts come from the server as text: the field's starting value and the
// computed balance the decision was shown with, which the action compares
// with the one it computes again.
//
// Focus never falls to the page: a save or a deletion that closes the form
// gives it to the button that opens it again, the question before a deletion
// takes it to its "Anuluj" and gives it back to "Usuń saldo", and a decision
// that takes its item away gives it to the message of "Wymaga uwagi" saying
// what was decided (`BalanceDecisionStatus`).

import { CircleAlert, CircleCheck, Pencil, Plus, Save, Trash2 } from "lucide-react";
import {
  createContext,
  type FormEvent,
  type ReactNode,
  type Ref,
  use,
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import { Field, Spinner } from "@/components/form-field";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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

/** The account and the month a form writes, sent in hidden fields. */
function HiddenTarget({ accountId, month }: { accountId: AccountId; month: Month }) {
  return (
    <>
      <input type="hidden" name="accountId" value={accountId} />
      <input type="hidden" name="month" value={month} />
    </>
  );
}

/** A refusal that names no field, above the form. */
function GeneralError({ state }: { state: BalanceActionState }) {
  if (state.status !== "error" || state.field !== undefined) {
    return null;
  }
  return (
    <Alert variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertTitle>{state.message}</AlertTitle>
    </Alert>
  );
}

/**
 * The message of a saved form; its region is always there, so a screen reader
 * announces the message put into it. `ref` and `tabIndex` let the region take
 * the focus.
 */
function SavedMessage({
  state,
  ref,
  tabIndex,
}: {
  state: BalanceActionState;
  ref?: Ref<HTMLDivElement>;
  tabIndex?: number;
}) {
  return (
    <div ref={ref} tabIndex={tabIndex} role="status" className="empty:hidden">
      {state.status === "saved" && (
        <p className="flex items-start gap-2 rounded-lg bg-success px-4 py-3 text-sm font-medium text-success-foreground">
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {state.message}
        </p>
      )}
    </div>
  );
}

/** The name of a button with the account it is for, as every row has the same button. */
function forAccount(name: string, accountName: string): string {
  return `${name}: ${accountName}`;
}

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
};

/** The made-up state of an editor in the kitchen sink. */
export type OpeningBalanceEditorPreviewState = {
  open?: boolean;
  confirmingDelete?: boolean;
  saveState?: BalanceActionState;
  deleteState?: BalanceActionState;
};

/**
 * The balance of one account: "Wpisz saldo" or "Popraw" opens the form in
 * place; a save or a deletion that changed something closes it and says so.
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
      remove={{
        state: preview.deleteState ?? initialBalanceActionState,
        pending: false,
        submit: preventSubmit,
      }}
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
  // The state a closing or an opening of the form left behind: a message from
  // before is not shown in a form opened again.
  const [dismissed, setDismissed] = useState<readonly BalanceActionState[]>([]);
  const busy = save.pending || remove.pending;
  const current = (binding: FormBinding) =>
    busy || dismissed.includes(binding.state) ? initialBalanceActionState : binding.state;
  const saveShown = current(save);
  const removeShown = current(remove);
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

  // A save or a deletion closes the form under its focused button: the focus
  // goes to the button that opens the form again, not to the page.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open && document.activeElement === document.body) {
      toggleRef.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  // A save or a deletion closed the form; its message stays until it opens
  // again. The region of the message is there open or closed, so a screen
  // reader announces the message put into it.
  const saved = open
    ? undefined
    : [saveShown, removeShown].find((state) => state.status === "saved");
  return (
    <div className="flex flex-col gap-3">
      <SavedMessage state={saved ?? initialBalanceActionState} />
      {open ? (
        <div className="flex flex-col gap-4 rounded-md border bg-muted p-3">
          <form
            action={save.submit.action}
            onSubmit={save.submit.onSubmit}
            aria-busy={save.pending}
            aria-label={`Saldo otwarcia: ${accountName}`}
            className="flex flex-col gap-4"
          >
            <HiddenTarget accountId={accountId} month={month} />
            <GeneralError state={saveShown} />
            <Field
              label={`Saldo na 1. dzień miesiąca (${currency})`}
              error={amountError}
              note="Salda wyliczone kolejnych miesięcy liczą się od tego salda."
            >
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
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  className="tabular-nums sm:max-w-64"
                />
              )}
            </Field>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <Button type="submit" disabled={busy} className="w-full sm:w-auto">
                {save.pending ? <Spinner /> : <Save aria-hidden="true" data-icon="inline-start" />}
                {save.pending ? "Zapisywanie…" : "Zapisz"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={closeForm}
                className="w-full sm:w-auto"
              >
                Anuluj
              </Button>
            </div>
          </form>
          {deletable && (
            <DeleteBalanceForm
              accountId={accountId}
              month={month}
              computedFrom={computedFrom}
              binding={remove}
              shown={removeShown}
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
          aria-label={forAccount(storedAmount === null ? "Wpisz saldo" : "Popraw", accountName)}
          className="w-full sm:w-fit"
        >
          {storedAmount === null ? (
            <Plus aria-hidden="true" data-icon="inline-start" />
          ) : (
            <Pencil aria-hidden="true" data-icon="inline-start" />
          )}
          {storedAmount === null ? "Wpisz saldo" : "Popraw"}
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
  shown,
  busy,
  initiallyConfirming,
}: {
  accountId: AccountId;
  month: Month;
  computedFrom: string | null;
  binding: FormBinding;
  shown: BalanceActionState;
  busy: boolean;
  initiallyConfirming: boolean;
}) {
  const [confirming, setConfirming] = useState(initiallyConfirming);
  const questionId = useId();
  const askRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  // The question takes the focus to its "Anuluj", the least harmful answer,
  // and gives it back to "Usuń saldo" when it goes away unanswered.
  function ask(next: boolean) {
    flushSync(() => setConfirming(next));
    (next ? cancelRef : askRef).current?.focus();
  }
  return (
    <form
      action={binding.submit.action}
      onSubmit={binding.submit.onSubmit}
      aria-busy={binding.pending}
      className="flex flex-col gap-3 border-t pt-4"
    >
      <HiddenTarget accountId={accountId} month={month} />
      <GeneralError state={shown} />
      {confirming ? (
        <div role="group" aria-labelledby={questionId} className="flex flex-col gap-3">
          <p id={questionId} className="fbo-label text-sm font-medium">
            Usunąć wpisane saldo?{" "}
            {computedFrom === null
              ? "Konto będzie bez salda."
              : `Saldo będzie wyliczane ${computedFrom}.`}
          </p>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button type="submit" variant="destructive" disabled={busy} className="w-full sm:w-auto">
              {binding.pending ? (
                <Spinner />
              ) : (
                <Trash2 aria-hidden="true" data-icon="inline-start" />
              )}
              {binding.pending ? "Usuwanie…" : "Usuń"}
            </Button>
            <Button
              ref={cancelRef}
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => ask(false)}
              className="w-full sm:w-auto"
            >
              Anuluj
            </Button>
          </div>
        </div>
      ) : (
        <Button
          ref={askRef}
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => ask(true)}
          className="w-full sm:w-fit"
        >
          <Trash2 aria-hidden="true" data-icon="inline-start" />
          Usuń saldo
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

/** Says in "Wymaga uwagi" what a decision about a difference decided. */
const DecisionReport = createContext<((message: string) => void) | null>(null);

/**
 * The message of the last decision about a difference, above the items of
 * "Wymaga uwagi". A decision that changed something takes its item away
 * with the item's own message, so the message is said here instead, in a
 * region that stays when the items change, and takes the focus the vanished
 * button had.
 */
export function BalanceDecisionStatus({ children }: { children: ReactNode }) {
  const [report, setReport] = useState<{ message: string; count: number } | null>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (report !== null) {
      statusRef.current?.focus();
    }
  }, [report]);
  return (
    <DecisionReport
      value={(message) => setReport((last) => ({ message, count: (last?.count ?? 0) + 1 }))}
    >
      <div className="flex flex-col gap-4">
        <SavedMessage
          ref={statusRef}
          tabIndex={-1}
          state={
            report === null
              ? initialBalanceActionState
              : { status: "saved", message: report.message }
          }
        />
        {children}
      </div>
    </DecisionReport>
  );
}

/**
 * "Przyjmij wyliczone" and "Zostaw wpisane" for the difference between the
 * stored and the computed balance of an account. A decision that changed
 * something takes the item away; its message goes to `BalanceDecisionStatus`.
 */
export function BalanceDecision(props: BalanceDecisionProps) {
  const report = use(DecisionReport);
  const decide =
    (action: typeof acceptComputedOpeningBalance) =>
    async (previous: BalanceActionState, formData: FormData) => {
      const next = await action(previous, formData);
      if (next.status === "saved" && report !== null) {
        report(`${props.accountName}: ${next.message}`);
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
      savedHere={report === null}
    />
  );
}

/** The decision with a made-up state of "Przyjmij wyliczone"; it never submits. */
export function BalanceDecisionPreview({
  state = initialBalanceActionState,
  ...props
}: BalanceDecisionProps & { state?: BalanceActionState }) {
  return (
    <BalanceDecisionView
      {...props}
      accept={{ state, pending: false, submit: preventSubmit }}
      keep={{ state: initialBalanceActionState, pending: false, submit: preventSubmit }}
      savedHere
    />
  );
}

function BalanceDecisionView({
  accountId,
  accountName,
  month,
  expectedComputedMinor,
  accept,
  keep,
  savedHere,
}: BalanceDecisionProps & {
  accept: FormBinding;
  keep: FormBinding;
  /** Whether the message of a decision shows under its buttons, not in `BalanceDecisionStatus`. */
  savedHere: boolean;
}) {
  const busy = accept.pending || keep.pending;
  const decisions = [
    { binding: accept, name: "Przyjmij wyliczone" },
    { binding: keep, name: "Zostaw wpisane" },
  ];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        {decisions.map(({ binding, name }) => (
          <form
            key={name}
            action={binding.submit.action}
            onSubmit={binding.submit.onSubmit}
            aria-busy={binding.pending}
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
      {decisions.map(({ binding, name }) => {
        const shown = busy ? initialBalanceActionState : binding.state;
        return (
          <div key={name} className="flex flex-col gap-3 empty:hidden">
            <GeneralError state={shown} />
            {savedHere && shown.status === "saved" && <SavedMessage state={shown} />}
          </div>
        );
      })}
    </div>
  );
}
