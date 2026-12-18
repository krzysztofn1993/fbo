"use client";

// The form of the page of a connection: for each account of the bank, the
// account of the app its operations go to ("Pobieraj na konto"), "Nie
// pobieraj" or no choice yet, and the first day to take ("Pobieraj od").
// Only the accounts of the app in the currency of the account of the bank are
// offered; the suggested one is chosen at the start, with what it already
// holds from this bank under the field. A business account is shown but
// never downloaded, and so is an account the last session of the connection
// no longer has ("Brak w banku"), which keeps its choice for a later one.
// Each account shows its last balance from the bank ("W banku: …"), read at a
// download started by the user, when there is one. One
// button saves all the choices; its answer at the top of the form (saved,
// unchanged or a refusal not tied to one account) takes the focus, so on a
// phone, where the button is far below, the answer scrolls into view. A
// connection whose bank gave no account shows that instead of an empty form.
// The view takes its state as props, so the kitchen sink shows it with
// made-up rows and a form that never submits, and moves no focus.

import { BriefcaseBusiness, CircleAlert, CircleCheck, Save, Unlink } from "lucide-react";
import { type FormEvent, type Ref, useActionState, useEffect, useRef, useState } from "react";

import { formatDate } from "@/lib/dates/format";
import { Amount } from "@/components/amount";
import { DateText } from "@/components/date-text";
import { Field, keepChoice, Spinner } from "@/components/form-field";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { TermBadge } from "@/components/ui/term";
import {
  bankAccountMappingNames,
  bankAccountMissingTexts,
  bankAccountTitle,
  bankAccountUsageNames,
  BANK_NO_ACCOUNTS,
  bankBalanceTexts,
  bankBalanceTypeName,
  bankOperationsHintText,
  syncFromFieldName,
} from "@/i18n/pl";
import {
  initialMappingActionState,
  type MappingActionState,
} from "@/lib/banking/action-state";
import { saveAccountMapping } from "@/lib/banking/actions";
import type {
  AccountSuggestion,
  BankAccountBalanceItem,
  BankConnectionAccountItem,
  MappingTarget,
} from "@/lib/banking/queries";
import type { BankConnectionId } from "@/lib/ids";

/** An account of the bank with the suggested account of the app, if any. */
export type MappingAccount = BankConnectionAccountItem & { suggestion: AccountSuggestion | null };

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

type FormProps = {
  accounts: readonly MappingAccount[];
  /** Every account of the app; each account of the bank offers those of its currency. */
  targets: readonly MappingTarget[];
};

export function AccountMappingForm({
  connectionId,
  ...props
}: FormProps & { connectionId: BankConnectionId }) {
  const [state, action, pending] = useActionState(
    saveAccountMapping.bind(null, connectionId),
    initialMappingActionState,
  );
  const statusRef = useRef<HTMLDivElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  // The answer that last took the focus: the page is kept hidden after a
  // navigation away and runs its effects again when shown, with the same
  // answer, which must not take the focus, and the scroll, a second time.
  const focusedState = useRef(state);
  // After the render that shows the answer: the status box is hidden while
  // empty, so it cannot take the focus before. Each answer is a new state, so
  // a repeat of the same message takes the focus again. A refusal tied to one
  // account is said at its row and moves nothing.
  useEffect(() => {
    if (state === focusedState.current) {
      return;
    }
    focusedState.current = state;
    if (state.status === "saved") {
      statusRef.current?.focus();
    } else if (state.status === "error" && state.connectionAccountId === undefined) {
      alertRef.current?.focus();
    }
  }, [state]);
  return (
    <AccountMappingFormView
      {...props}
      state={state}
      pending={pending}
      submit={{ action }}
      statusRef={statusRef}
      alertRef={alertRef}
    />
  );
}

/** The form with made-up rows and state; it never submits. */
export function AccountMappingFormPreview({
  state = initialMappingActionState,
  ...props
}: FormProps & { state?: MappingActionState }) {
  return (
    <AccountMappingFormView {...props} state={state} pending={false} submit={preventSubmit} />
  );
}

function AccountMappingFormView({
  accounts,
  targets,
  state,
  pending,
  submit,
  statusRef,
  alertRef,
}: FormProps & {
  state: MappingActionState;
  pending: boolean;
  submit: Submit;
  /** The status box and the general refusal, which the live form focuses after an answer. */
  statusRef?: Ref<HTMLDivElement>;
  alertRef?: Ref<HTMLDivElement>;
}) {
  // A message from before a new submit would be stale while it runs.
  const shown = pending ? initialMappingActionState : state;
  const general = shown.status === "error" && shown.connectionAccountId === undefined;
  if (accounts.length === 0) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="no-bank-accounts">
        {BANK_NO_ACCOUNTS}
      </p>
    );
  }
  return (
    <form
      action={submit.action}
      onSubmit={submit.onSubmit}
      aria-busy={pending}
      className="flex flex-col gap-4"
    >
      <div ref={statusRef} tabIndex={-1} role="status" className="outline-none empty:hidden">
        {shown.status === "saved" && (
          <p className="flex items-start gap-2 rounded-lg bg-success px-4 py-3 text-sm font-medium text-success-foreground">
            <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {shown.message}
          </p>
        )}
      </div>
      {general && (
        <Alert ref={alertRef} tabIndex={-1} variant="destructive" className="outline-none">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>{shown.message}</AlertTitle>
        </Alert>
      )}
      <ul className="flex flex-col gap-4">
        {accounts.map((account) => (
          <li key={account.id}>
            <AccountRow
              // A refusal remounts the rows with what was sent, and a save with what is stored.
              key={
                shown.status === "error"
                  ? JSON.stringify(shown.values?.[account.id] ?? null)
                  : `${account.mapping}:${account.accountId ?? ""}:${account.fetchFrom ?? ""}`
              }
              account={account}
              targets={targets}
              state={shown}
            />
          </li>
        ))}
      </ul>
      <div>
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">
          {pending ? <Spinner /> : <Save aria-hidden="true" data-icon="inline-start" />}
          {pending ? "Zapisywanie…" : "Zapisz przypisanie"}
        </Button>
      </div>
    </form>
  );
}

/** What the choice field starts with: what was sent, the stored choice, or the suggestion. */
function startingChoice(account: MappingAccount, state: MappingActionState): string {
  const sent = state.status === "error" ? state.values?.[account.id] : undefined;
  if (sent !== undefined) {
    return sent.choice;
  }
  if (account.mapping === "assigned" && account.accountId !== null) {
    return account.accountId;
  }
  if (account.mapping === "unassigned" && account.suggestion !== null) {
    return account.suggestion.accountId;
  }
  return account.mapping;
}

function AccountRow({
  account,
  targets,
  state,
}: {
  account: MappingAccount;
  targets: readonly MappingTarget[];
  state: MappingActionState;
}) {
  const [choice, setChoice] = useState(() => startingChoice(account, state));
  const refusal =
    state.status === "error" && state.connectionAccountId === account.id ? state : null;
  const sent = state.status === "error" ? state.values?.[account.id] : undefined;
  const title = bankAccountTitle(account.name);
  const business = account.usage === "business";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 font-heading text-base">
          <span className="fbo-label">{title}</span>
          {business && (
            <TermBadge term="bankAccountUsage.business" variant="info">
              <BriefcaseBusiness aria-hidden="true" />
              {bankAccountUsageNames.business}
            </TermBadge>
          )}
          {account.missingInBank && (
            // The wrapper keeps the test hook the badge had; it adds no box.
            <span data-testid="account-missing-in-bank" className="contents">
              <TermBadge term="bankAccountMissing" variant="warning">
                <Unlink aria-hidden="true" />
                {bankAccountMissingTexts.badge}
              </TermBadge>
            </span>
          )}
        </CardTitle>
        <CardDescription className="flex flex-wrap gap-x-3">
          {account.maskedNumber !== null && (
            <span className="tabular-nums">{account.maskedNumber}</span>
          )}
          <span>{account.currency}</span>
        </CardDescription>
        {account.balance !== null && <BankBalanceLine balance={account.balance} />}
      </CardHeader>
      <CardContent className={account.missingInBank ? "flex flex-col gap-4" : undefined}>
        {account.missingInBank && (
          <p className="text-sm text-muted-foreground">{bankAccountMissingTexts.note}</p>
        )}
        {business ? (
          <p className="text-sm text-muted-foreground">
            {bankAccountMappingNames.ignored}: operacji z konta firmowego nie pobieramy.
          </p>
        ) : (
          <ChoiceFields
            account={account}
            targets={targets.filter((target) => target.currency === account.currency)}
            choice={choice}
            onChoice={setChoice}
            fetchFrom={sent?.fetchFrom ?? account.fetchFrom ?? ""}
            choiceError={refusal !== null && refusal.field === "choice" ? refusal.message : null}
            fetchFromError={
              refusal !== null && refusal.field === "fetchFrom" ? refusal.message : null
            }
            rowError={refusal !== null && refusal.field === undefined ? refusal.message : null}
          />
        )}
      </CardContent>
    </Card>
  );
}

/** "W banku: 1 234,56 zł z dnia 31.03.2025 (księgowe)". */
function BankBalanceLine({ balance }: { balance: BankAccountBalanceItem }) {
  return (
    <p className="text-sm text-muted-foreground" data-testid="bank-balance">
      {bankBalanceTexts.label}{" "}
      <Amount
        amountMinor={balance.amountMinor}
        currency={balance.currency}
        className="font-medium"
      />{" "}
      {bankBalanceTexts.dated} <DateText value={balance.date} /> (
      {bankBalanceTypeName(balance.balanceType)})
    </p>
  );
}

function ChoiceFields({
  account,
  targets,
  choice,
  onChoice,
  fetchFrom,
  choiceError,
  fetchFromError,
  rowError,
}: {
  account: MappingAccount;
  targets: readonly MappingTarget[];
  choice: string;
  onChoice: (choice: string) => void;
  fetchFrom: string;
  choiceError: string | null;
  fetchFromError: string | null;
  rowError: string | null;
}) {
  const target = targets.find((candidate) => candidate.id === choice);
  return (
    <div className="flex flex-col gap-4">
      <input type="hidden" name="connectionAccountId" value={account.id} />
      {rowError !== null && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>{rowError}</AlertTitle>
        </Alert>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Pobieraj na konto" error={choiceError} note={targetNote(account, target)}>
          {({ id, describedBy, invalid }) => (
            <NativeSelect
              id={id}
              name={`choice:${account.id}`}
              defaultValue={choice}
              onChange={(event) => {
                keepChoice(event);
                onChoice(event.currentTarget.value);
              }}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              className="w-full"
            >
              <NativeSelectOption value="unassigned">
                {bankAccountMappingNames.unassigned}
              </NativeSelectOption>
              <NativeSelectOption value="ignored">{bankAccountMappingNames.ignored}</NativeSelectOption>
              <NativeSelectOptGroup label={`Konta ${account.currency}`}>
                {targets.map((candidate) => (
                  <NativeSelectOption key={candidate.id} value={candidate.id}>
                    {candidate.name}
                  </NativeSelectOption>
                ))}
              </NativeSelectOptGroup>
            </NativeSelect>
          )}
        </Field>
        {target !== undefined && (
          <Field
            label={syncFromFieldName}
            term="syncFrom"
            error={fetchFromError}
            note={fetchFromNote(target)}
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                type="date"
                name={`fetchFrom:${account.id}`}
                defaultValue={fetchFrom}
                required={target.startDateRequired}
                aria-invalid={invalid || undefined}
                aria-describedby={describedBy}
              />
            )}
          </Field>
        )}
      </div>
    </div>
  );
}

/** What the chosen account of the app already holds from this bank, or why it was suggested. */
function targetNote(account: MappingAccount, target: MappingTarget | undefined): string | undefined {
  if (target === undefined) {
    return undefined;
  }
  if (target.bankOperations > 0) {
    return bankOperationsHintText(
      target.bankOperations,
      target.lastBankOperationDate === null ? null : formatDate(target.lastBankOperationDate),
    );
  }
  if (account.suggestion?.reason === "previous" && account.suggestion.accountId === target.id) {
    return "To konto banku było już przypisane do tego konta.";
  }
  return undefined;
}

/** When "Pobieraj od" is needed and what leaving it empty does. */
function fetchFromNote(target: MappingTarget): string {
  if (target.startDateRequired) {
    const last = target.lastMigratedDate === null ? "" : ` (ostatnia ${formatDate(target.lastMigratedDate)})`;
    const suggested =
      target.suggestedFetchFrom === null ? "" : `, np. ${formatDate(target.suggestedFetchFrom)}`;
    return `Wymagane: konto ma transakcje ze starej wersji${last}, ale żadnej pobranej z tego banku. Podaj pierwszy dzień, którego jeszcze nie ma${suggested}.`;
  }
  if (target.bankOperations > 0) {
    return "Puste: pobierzemy wszystko, co bank udostępnia, i pominiemy operacje już przeniesione.";
  }
  return "Puste: pobierzemy wszystko, co bank udostępnia.";
}
