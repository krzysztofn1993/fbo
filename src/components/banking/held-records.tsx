"use client";

// "Do decyzji" of the page of a connection: the transactions of its bank that
// wait for a decision, each with what the bank gives next to the transaction
// it is compared with (the known one the bank changed, or the one added by
// hand it looks like; one under the other on a phone), and the buttons its
// reason allows. A decision takes the transaction off the list, so its message
// is said in a region above the list that stays when the list changes, and
// takes the focus the pressed button had; a refusal stays with its
// transaction. Without transactions waiting, only that region is there, empty
// and hidden, so the page looks as before and a message of the last decision
// still has its place. The view takes its states as props, so the kitchen sink
// shows them with made-up transactions and forms that never submit.

import { CircleAlert, CircleCheck, Scale, TriangleAlert } from "lucide-react";
import Link from "next/link";
import {
  createContext,
  type FormEvent,
  type ReactNode,
  type Ref,
  use,
  useActionState,
  useEffect,
  useRef,
  useState,
} from "react";
import { useFormStatus } from "react-dom";

import { Amount } from "@/components/amount";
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

/** Says above the list what a decision decided. */
const DecisionReport = createContext<((message: string) => void) | null>(null);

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

/** The message of the last decision; its region is always there, so a reader announces it. */
function DecisionMessage({
  message,
  ref,
}: {
  message: string | null;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div ref={ref} tabIndex={-1} role="status" className="empty:hidden" data-testid="held-status">
      {message !== null && (
        <p className="flex items-start gap-2 rounded-lg bg-success px-4 py-3 text-sm font-medium text-success-foreground">
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {message}
        </p>
      )}
    </div>
  );
}

/** "Do decyzji" of a connection, with the actions that decide. */
export function HeldRecords({ records }: { records: readonly HeldRecordItem[] }) {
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
      <HeldRecordsView
        records={records}
        message={report?.message ?? null}
        statusRef={statusRef}
        item={(record) => <HeldRecordForm key={record.id} record={record} />}
      />
    </DecisionReport>
  );
}

/**
 * "Do decyzji" with a made-up message of a decision and made-up states of the
 * transactions, by ID; it never submits.
 */
export function HeldRecordsPreview({
  records,
  message = null,
  states = {},
}: {
  records: readonly HeldRecordItem[];
  message?: string | null;
  states?: Partial<Record<string, HeldDecisionActionState>>;
}) {
  return (
    <HeldRecordsView
      records={records}
      message={message}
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
  message,
  statusRef,
  item,
}: {
  records: readonly HeldRecordItem[];
  message: string | null;
  statusRef?: Ref<HTMLDivElement>;
  item: (record: HeldRecordItem) => ReactNode;
}) {
  return (
    // Its children take their place in the page as if they were its own.
    <div className="contents">
      <DecisionMessage ref={statusRef} message={message} />
      {records.length > 0 && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center gap-3">
            <Scale aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
            <CardTitle className="font-heading text-base">
              <h2>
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
      )}
    </div>
  );
}

/** One transaction with the action that decides about it. */
function HeldRecordForm({ record }: { record: HeldRecordItem }) {
  const report = use(DecisionReport);
  const [state, action, pending] = useActionState(
    async (previous: HeldDecisionActionState, formData: FormData) => {
      const next = await decideBankHeldRecord(record.id, previous, formData);
      if (next.status === "decided" && report !== null) {
        report(next.message);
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
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>{shown.message}</AlertTitle>
        </Alert>
      )}
    </li>
  );
}
