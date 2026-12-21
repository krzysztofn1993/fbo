"use client";

// "Do decyzji" of the page of a connection: the transactions of its bank that
// wait for a decision, each with what the bank gives next to the transaction
// it is compared with (the known one the bank changed, or the one added by
// hand it looks like; one under the other on a phone), and the buttons its
// reason allows. Each decision is said in a toast, and a refusal also stays
// with its transaction. A decision takes the transaction off the list, and
// with it the pressed button, so the focus goes to the heading of the card
// ("Do decyzji: N"), or to the heading of the connection (`returnFocusTo`)
// when the last one was decided and the card is gone. Without transactions
// waiting there is no card. The view takes its states as props, so the
// kitchen sink shows them with made-up transactions and forms that never
// submit, and fires no toast.

import { CircleAlert, Scale, TriangleAlert } from "lucide-react";
import Link from "next/link";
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
import { useFormStatus } from "react-dom";

import { Amount } from "@/components/amount";
import { showAnswerToast } from "@/components/answer-toast";
import { DateText } from "@/components/date-text";
import { Spinner } from "@/components/form-field";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Term, TermBadge } from "@/components/ui/term";
import { bankHeldDecisionNames, bankHeldReasonNames, bankHeldRecordsTexts } from "@/i18n/pl";
import {
  type HeldDecisionActionState,
  heldDecisionAnswer,
  initialHeldDecisionActionState,
} from "@/lib/banking/action-state";
import { decideBankHeldRecord } from "@/lib/banking/actions";
import type { HeldRecordItem } from "@/lib/banking/queries";
import type { BankHeldDecision } from "@/lib/history/entries";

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

/** Tells the list that the transaction with this ID was decided. */
const DecisionReport = createContext<((recordId: string) => void) | null>(null);

/**
 * The buttons of a transaction, by its reason. A transaction like one added by
 * hand whose transaction added by hand is gone has the choices of an
 * uncertain one.
 */
function decisionsOf(record: HeldRecordItem): BankHeldDecision[] {
  switch (record.reason) {
    case "changed":
      return ["apply", "keep"];
    case "uncertain":
      return ["add", "skip"];
    case "manual_match":
      return manualOf(record) === null ? ["add", "skip"] : ["add", "skip", "replace"];
    case "unreadable":
      return ["skip"];
  }
}

/** The name of the button of `decision` for `record`: an unreadable one is closed, not skipped. */
function decisionName(record: HeldRecordItem, decision: BankHeldDecision): string {
  return record.reason === "unreadable" ? bankHeldRecordsTexts.unreadableDone : bankHeldDecisionNames[decision];
}

/** The transaction added by hand a transaction looks like, while it is there. */
function manualOf(record: HeldRecordItem): HeldRecordItem["existing"] {
  return record.reason === "manual_match" && record.existing?.origin === "manual"
    ? record.existing
    : null;
}

/**
 * "Do decyzji" of a connection, with the actions that decide. `returnFocusTo`
 * is the ID of the heading of the connection, which takes the focus after
 * the last decision.
 */
export function HeldRecords({
  records,
  returnFocusTo,
}: {
  records: readonly HeldRecordItem[];
  returnFocusTo?: string;
}) {
  // The last decision, a new object for each one.
  const [decided, setDecided] = useState<{ recordId: string } | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // The decision whose focus was moved: the page is kept hidden after a
  // navigation away and runs its effects again when shown, with the same
  // decision, which must not take the focus a second time.
  const focused = useRef(decided);
  // After the render that takes the decided transaction, and its pressed
  // button, off the list: the report comes before the refreshed list.
  useEffect(() => {
    if (
      decided === null ||
      decided === focused.current ||
      records.some((record) => record.id === decided.recordId)
    ) {
      return;
    }
    focused.current = decided;
    // Only a focus the page lost: one the user moved meanwhile stays.
    if (document.activeElement !== null && document.activeElement !== document.body) {
      return;
    }
    if (headingRef.current !== null) {
      headingRef.current.focus();
    } else if (returnFocusTo !== undefined) {
      document.getElementById(returnFocusTo)?.focus();
    }
  }, [decided, records, returnFocusTo]);
  return (
    <DecisionReport value={(recordId) => setDecided({ recordId })}>
      <HeldRecordsView
        records={records}
        headingRef={headingRef}
        item={(record) => <HeldRecordForm key={record.id} record={record} />}
      />
    </DecisionReport>
  );
}

/** "Do decyzji" with made-up states of the transactions, by ID; it never submits. */
export function HeldRecordsPreview({
  records,
  states = {},
}: {
  records: readonly HeldRecordItem[];
  states?: Partial<Record<string, HeldDecisionActionState>>;
}) {
  return (
    <HeldRecordsView
      records={records}
      item={(record) => (
        <HeldRecordView
          key={record.id}
          record={record}
          state={states[record.id] ?? initialHeldDecisionActionState}
          pending={false}
          submit={preventSubmit}
        />
      )}
    />
  );
}

function HeldRecordsView({
  records,
  headingRef,
  item,
}: {
  records: readonly HeldRecordItem[];
  /** The heading of the card, which takes the focus after a decision. */
  headingRef?: Ref<HTMLHeadingElement>;
  item: (record: HeldRecordItem) => ReactNode;
}) {
  if (records.length === 0) {
    return null;
  }
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center gap-3">
        <Scale aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
        <CardTitle className="font-heading text-base">
          <h2 ref={headingRef} tabIndex={-1} className="outline-none">
            <Term term="heldRecords">
              {bankHeldRecordsTexts.title}: {records.length}
            </Term>
          </h2>
        </CardTitle>
        <CardDescription className="basis-full">{bankHeldRecordsTexts.description}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col divide-y divide-border" aria-label={bankHeldRecordsTexts.title}>
          {records.map(item)}
        </ul>
      </CardContent>
    </Card>
  );
}

/**
 * One transaction with the action that decides about it. The toast is fired
 * when the answer comes, since a decision takes this form off the page in
 * the same render; its base ID is this form's, so the refusals of two
 * transactions never close each other.
 */
function HeldRecordForm({ record }: { record: HeldRecordItem }) {
  const report = use(DecisionReport);
  const toastId = useId();
  const [state, action, pending] = useActionState(
    async (previous: HeldDecisionActionState, formData: FormData) => {
      const next = await decideBankHeldRecord(record.id, previous, formData);
      const answer = heldDecisionAnswer(next);
      if (answer !== null) {
        showAnswerToast(answer, toastId);
      }
      if (next.status === "decided" && report !== null) {
        report(record.id);
      }
      return next;
    },
    initialHeldDecisionActionState,
  );
  return <HeldRecordView record={record} state={state} pending={pending} submit={{ action }} />;
}

/**
 * What one side of the comparison says: the dates, the amount, the
 * description, the other party. An amount the app cannot read is shown as
 * the bank sent it (`amountText`), with the currency of the account.
 */
function SideFields({
  bookingDate,
  amountMinor,
  amountText = null,
  currency,
  description,
  counterpartyName,
}: {
  bookingDate: string;
  amountMinor: bigint | null;
  amountText?: string | null;
  currency: string;
  description: string | null;
  counterpartyName: string | null;
}) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      <dt className="text-muted-foreground">{bankHeldRecordsTexts.bookingDate}</dt>
      <dd>
        <DateText value={bookingDate} />
      </dd>
      {amountMinor !== null ? (
        <>
          <dt className="text-muted-foreground">{bankHeldRecordsTexts.amount}</dt>
          <dd>
            <Amount amountMinor={amountMinor} currency={currency} />
          </dd>
        </>
      ) : (
        <>
          <dt className="text-muted-foreground">
            <Term term="bankAmount">{bankHeldRecordsTexts.amountAsSent}</Term>
          </dt>
          <dd className="fbo-label min-w-0" data-testid="held-amount-text">
            {amountText ?? "—"} {currency}
          </dd>
        </>
      )}
      <dt className="text-muted-foreground">{bankHeldRecordsTexts.descriptionField}</dt>
      <dd className="fbo-label min-w-0">{description ?? "—"}</dd>
      {counterpartyName !== null && (
        <>
          <dt className="text-muted-foreground">{bankHeldRecordsTexts.counterparty}</dt>
          <dd className="fbo-label min-w-0">{counterpartyName}</dd>
        </>
      )}
    </dl>
  );
}

/** One side of the comparison, titled. */
function Side({ title, testId, children }: { title: string; testId: string; children: ReactNode }) {
  return (
    <div
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3"
      data-testid={testId}
    >
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </div>
  );
}

/** A button of a decision, with the spinner while its own decision is sent. */
function DecisionButton({
  decision,
  name,
  label,
  disabled,
}: {
  decision: BankHeldDecision;
  name: string;
  label: string;
  disabled: boolean;
}) {
  const status = useFormStatus();
  const mine = status.pending && status.data?.get("decision") === decision;
  return (
    <Button
      type="submit"
      name="decision"
      value={decision}
      variant={decision === "skip" || decision === "keep" ? "outline" : "default"}
      disabled={disabled || status.pending}
      aria-label={label}
      className="w-full sm:w-auto"
    >
      {mine && <Spinner />}
      {name}
    </Button>
  );
}

function HeldRecordView({
  record,
  state,
  pending,
  submit,
}: {
  record: HeldRecordItem;
  state: HeldDecisionActionState;
  pending: boolean;
  submit: Submit;
}) {
  const { bank, existing, account } = record;
  const manual = manualOf(record);
  const compared = record.reason === "changed" ? existing : manual;
  const shown = pending ? initialHeldDecisionActionState : state;
  const what = bank.description;
  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0" data-testid="held-record">
      <div className="flex flex-wrap items-center gap-2">
        <TermBadge term={`bankHeldReason.${record.reason}`} variant="warning">
          <TriangleAlert aria-hidden="true" />
          {bankHeldReasonNames[record.reason]}
        </TermBadge>
        <span className="fbo-label text-sm text-muted-foreground">
          {bankHeldRecordsTexts.account}: {account.name}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">
        {record.reason === "manual_match" && manual === null
          ? bankHeldRecordsTexts.manualGone
          : bankHeldRecordsTexts.explanations[record.reason]}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Side title={bankHeldRecordsTexts.bank} testId="held-bank">
          <SideFields {...bank} currency={account.currency} />
        </Side>
        {compared !== null && (
          <Side
            title={
              record.reason === "changed" ? bankHeldRecordsTexts.saved : bankHeldRecordsTexts.manual
            }
            testId="held-saved"
          >
            <SideFields {...compared} currency={account.currency} />
            <Link
              href={`/transactions/${compared.id}`}
              className="text-sm text-primary underline-offset-4 hover:underline"
            >
              {bankHeldRecordsTexts.details}
            </Link>
          </Side>
        )}
      </div>
      <form
        action={submit.action}
        onSubmit={submit.onSubmit}
        aria-busy={pending}
        className="flex flex-col gap-3 sm:flex-row sm:flex-wrap"
      >
        {manual !== null && <input type="hidden" name="version" value={manual.version} />}
        {decisionsOf(record).map((decision) => (
          <DecisionButton
            key={decision}
            decision={decision}
            name={decisionName(record, decision)}
            label={`${decisionName(record, decision)}: ${what}`}
            disabled={pending}
          />
        ))}
      </form>
      {shown.status === "error" && (
        // The toast announces the refusal; this copy stays without a live role.
        <Alert role="note" variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>{shown.message}</AlertTitle>
        </Alert>
      )}
    </li>
  );
}
