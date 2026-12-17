"use client";

// The forms of fixed items: "Dodaj stałą pozycję" on the page "Stałe
// pozycje", which opens the form of a new item (direction, name, currency,
// amount, category of the kind of the direction, label in a labeled category,
// account of the currency, class, frequency with its interval, first and last
// day, note), and on the page of an item the change "od miesiąca" (the month
// it works from, the current one first, then the same fields but the
// direction and the currency, which never change, and the schedule only while
// it may still change), the end and the delete.
//
// A form is sent without being reset, so a refused one keeps what was typed
// and marks the refused fields. Each form has a view that takes its state as
// props, so the kitchen sink shows the states with made-up data and a form
// that never submits.

import { CircleAlert, CircleCheck, Plus, Save, Trash2, X } from "lucide-react";
import {
  type FormEvent,
  type ReactNode,
  startTransition,
  useActionState,
  useId,
  useState,
} from "react";

import { useDeleteQuestion, useDeleteQuestionKeyboard } from "@/components/delete-question";
import { Field, Spinner } from "@/components/form-field";
import { CategoryCombobox } from "@/components/transactions/category-combobox";
import { LabelInput } from "@/components/transactions/label-input";
import { FieldError, ReportingClassSelect } from "@/components/transactions/split-editor";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  deleteFixedItemQuestion,
  fixedItemTexts,
  fixedPlanDirectionNames,
  fixedPlanFrequencyNames,
} from "@/i18n/pl";
import type { CategoryApprovalOption } from "@/lib/catalog/category-options";
import {
  changeFixedItemAction,
  createFixedItemAction,
  deleteFixedItemAction,
  endFixedItemAction,
} from "@/lib/fixed-plan/actions";
import {
  type FixedItemActionState,
  type FixedItemFormField,
  initialFixedItemActionState,
} from "@/lib/fixed-plan/fixed-item-action-state";
import type { FixedPlanFrequency } from "@/lib/fixed-plan/recurrence";
import {
  FIXED_ITEM_NAME_MAX_LENGTH,
  FIXED_ITEM_NOTE_MAX_LENGTH,
  type FixedPlanDirection,
} from "@/lib/fixed-plan/rules";
import type { AccountId, CategoryId } from "@/lib/ids";
import { AMOUNT_INPUT_MAX_LENGTH } from "@/lib/money/parse";
import { LABEL_MAX_LENGTH } from "@/lib/transactions/classification-approval";
import type { ReportingClass } from "@/lib/transactions/filters";

const DIRECTIONS: readonly FixedPlanDirection[] = ["expense", "income"];
const FREQUENCIES: readonly FixedPlanFrequency[] = ["monthly", "weekly", "yearly", "once"];

/** An account a fixed item can plan its money on. */
export type FixedItemAccountOption = { id: AccountId; name: string; currency: string };

/** How a view sends its form: through its action, or not at all in the kitchen sink. */
type Send = ((formData: FormData) => void) | null;

/** Sends the form without the reset React gives a form action, so a refused form keeps its fields. */
function submitWith(send: Send) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (send === null) {
      return;
    }
    const formData = new FormData(event.currentTarget);
    startTransition(() => {
      send(formData);
    });
  };
}

/** The refusal of a field, when the state names it. */
function fieldError(state: FixedItemActionState, field: FixedItemFormField): string | null {
  return state.status === "error" ? (state.fields[field] ?? null) : null;
}

/** The answer above a form: a refusal, or a write that went through. */
function FormMessage({ state }: { state: FixedItemActionState }) {
  return (
    <div role="status" className="empty:hidden">
      {state.status === "error" && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>{state.message}</AlertTitle>
        </Alert>
      )}
      {state.status === "saved" && (
        <p className="flex items-start gap-2 rounded-lg bg-success px-4 py-3 text-sm font-medium text-success-foreground">
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {state.message}
        </p>
      )}
    </div>
  );
}

/** The terms and fields a form starts with. */
export type FixedItemFieldValues = {
  name: string;
  amount: string;
  categoryId: CategoryId | null;
  label: string;
  reportingClass: ReportingClass;
  accountId: AccountId | null;
  note: string;
};

/** The schedule a form starts with, as its fields hold it. */
export type FixedItemScheduleValues = {
  frequency: FixedPlanFrequency;
  interval: string;
  startDate: string;
  endDate: string;
};

/** The frequency with its interval, first and last day. */
function ScheduleFields({
  values,
  error,
}: {
  values: FixedItemScheduleValues;
  error: (field: FixedItemFormField) => string | null;
}) {
  const [frequency, setFrequency] = useState(values.frequency);
  const once = frequency === "once";
  return (
    <>
      <Field label={fixedItemTexts.frequency} error={error("frequency")}>
        {({ id, describedBy, invalid }) => (
          <NativeSelect
            id={id}
            name="frequency"
            value={frequency}
            onChange={(event) => {
              const chosen = FREQUENCIES.find((option) => option === event.target.value);
              if (chosen !== undefined) {
                setFrequency(chosen);
              }
            }}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            className="w-full"
          >
            {FREQUENCIES.map((option) => (
              <NativeSelectOption key={option} value={option}>
                {fixedPlanFrequencyNames[option]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
      </Field>
      {!once && (
        <Field
          label={fixedItemTexts.interval}
          error={error("interval")}
          note={fixedItemTexts.intervalNote}
        >
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              name="interval"
              type="number"
              inputMode="numeric"
              min={1}
              max={120}
              defaultValue={values.interval}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
            />
          )}
        </Field>
      )}
      <Field label={fixedItemTexts.startDate} error={error("startDate")}>
        {({ id, describedBy, invalid }) => (
          <Input
            id={id}
            name="startDate"
            type="date"
            min="1900-01-01"
            max="2999-12-31"
            required
            defaultValue={values.startDate}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
          />
        )}
      </Field>
      {!once && (
        <Field
          label={fixedItemTexts.endDate}
          error={error("endDate")}
          note={fixedItemTexts.endDateNote}
        >
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              name="endDate"
              type="date"
              min="1900-01-01"
              max="2999-12-31"
              defaultValue={values.endDate}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
            />
          )}
        </Field>
      )}
    </>
  );
}

/**
 * The name, the amount, the category of the kind of `direction` with its
 * label, the class, the account of `currency` and the note.
 */
function TermsFields({
  values,
  direction,
  currency,
  options,
  accounts,
  error,
}: {
  values: FixedItemFieldValues;
  direction: FixedPlanDirection;
  currency: string;
  options: readonly CategoryApprovalOption[];
  accounts: readonly FixedItemAccountOption[];
  error: (field: FixedItemFormField) => string | null;
}) {
  const id = useId();
  const kindOptions = options.filter((option) => option.kind === direction);
  const [chosen, setChosen] = useState<CategoryApprovalOption | undefined>(() =>
    kindOptions.find((option) => option.id === values.categoryId),
  );
  const [reportingClass, setReportingClass] = useState(values.reportingClass);
  const categoryError = error("categoryId");
  const labelError = error("label");
  const currencyAccounts = accounts.filter((account) => account.currency === currency);
  return (
    <>
      <Field
        label={fixedItemTexts.name}
        error={error("name")}
        className="flex min-w-0 flex-col gap-2 md:col-span-2"
      >
        {({ id: fieldId, describedBy, invalid }) => (
          <Input
            id={fieldId}
            name="name"
            type="text"
            autoComplete="off"
            required
            // One past the limit, so a name that is too long gets its message.
            maxLength={FIXED_ITEM_NAME_MAX_LENGTH + 1}
            defaultValue={values.name}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
          />
        )}
      </Field>
      <Field label={fixedItemTexts.amount} error={error("amount")} note={fixedItemTexts.amountNote}>
        {({ id: fieldId, describedBy, invalid }) => (
          <div className="flex items-center gap-3">
            <Input
              id={fieldId}
              name="amount"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0,00"
              maxLength={AMOUNT_INPUT_MAX_LENGTH}
              required
              defaultValue={values.amount}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              className="tabular-nums"
            />
            <span className="text-sm font-medium text-muted-foreground">{currency}</span>
          </div>
        )}
      </Field>
      <div className="flex min-w-0 flex-col gap-2">
        {/* Keyed by the direction: a category of the other kind is no choice any more. */}
        <CategoryCombobox
          key={direction}
          name="categoryId"
          label={fixedItemTexts.category}
          options={kindOptions}
          defaultValue={chosen?.kind === direction ? chosen.id : undefined}
          emptyLabel={fixedItemTexts.chooseCategory}
          emptyChoosable={false}
          invalid={categoryError !== null}
          describedBy={categoryError !== null ? `${id}-category-error` : undefined}
          onValueChange={setChosen}
        />
        {categoryError !== null && (
          <FieldError id={`${id}-category-error`}>{categoryError}</FieldError>
        )}
      </div>
      {chosen?.type === "labeled" && chosen.kind === direction && (
        <div className="flex min-w-0 flex-col gap-2">
          <Label htmlFor={`${id}-label`}>{fixedItemTexts.label}</Label>
          <LabelInput
            id={`${id}-label`}
            name="label"
            maxLength={LABEL_MAX_LENGTH}
            labels={chosen.labels}
            defaultValue={values.label}
            onValueChange={() => undefined}
            aria-invalid={labelError !== null || undefined}
            aria-describedby={labelError !== null ? `${id}-label-error` : undefined}
          />
          {labelError !== null && <FieldError id={`${id}-label-error`}>{labelError}</FieldError>}
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-2">
        <Label htmlFor={`${id}-class`}>{fixedItemTexts.reportingClass}</Label>
        <ReportingClassSelect
          id={`${id}-class`}
          name="reportingClass"
          value={reportingClass}
          onValueChange={setReportingClass}
        />
      </div>
      <Field label={fixedItemTexts.account} error={error("accountId")}>
        {({ id: fieldId, describedBy, invalid }) => (
          <NativeSelect
            // Keyed by the currency: an account of another one is no choice any more.
            key={currency}
            id={fieldId}
            name="accountId"
            defaultValue={
              currencyAccounts.some((account) => account.id === values.accountId)
                ? (values.accountId ?? "")
                : ""
            }
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            className="w-full"
          >
            <NativeSelectOption value="">{fixedItemTexts.noAccount}</NativeSelectOption>
            {currencyAccounts.map((account) => (
              <NativeSelectOption key={account.id} value={account.id}>
                {account.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
      </Field>
    </>
  );
}

function NoteField({ value, error }: { value: string; error: string | null }) {
  return (
    <Field
      label={fixedItemTexts.note}
      error={error}
      className="flex min-w-0 flex-col gap-2 md:col-span-2"
    >
      {({ id, describedBy, invalid }) => (
        <Textarea
          id={id}
          name="note"
          rows={2}
          // One past the limit, so a note that is too long gets its message.
          maxLength={FIXED_ITEM_NOTE_MAX_LENGTH + 1}
          defaultValue={value}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
        />
      )}
    </Field>
  );
}

/** What the form of a new item needs. */
export type NewFixedItemFormProps = {
  options: readonly CategoryApprovalOption[];
  accounts: readonly FixedItemAccountOption[];
  /** The currencies of the accounts; the first one chosen is `defaultCurrency`. */
  currencies: readonly string[];
  defaultCurrency: string;
  /** `YYYY-MM-DD`, today in Poland: the first day the form offers. */
  today: string;
};

/** A made-up state of the form of a new item, for the kitchen sink. */
export type NewFixedItemPreview = {
  open?: boolean;
  state?: FixedItemActionState;
  values?: Partial<FixedItemFieldValues & FixedItemScheduleValues & { direction: FixedPlanDirection }>;
};

function NewFixedItemFormView({
  options,
  accounts,
  currencies,
  defaultCurrency,
  today,
  state,
  pending,
  send,
  preview,
}: NewFixedItemFormProps & {
  state: FixedItemActionState;
  pending: boolean;
  send: Send;
  preview?: NewFixedItemPreview;
}) {
  const id = useId();
  const [open, setOpen] = useState(preview?.open ?? false);
  const initial = preview?.values ?? {};
  const [direction, setDirection] = useState<FixedPlanDirection>(initial.direction ?? "expense");
  const [currency, setCurrency] = useState(defaultCurrency);
  const shown = pending ? initialFixedItemActionState : state;
  const error = (field: FixedItemFormField) => fieldError(shown, field);
  if (!open) {
    return (
      <div>
        <Button className="w-full sm:w-auto" onClick={() => setOpen(true)}>
          <Plus aria-hidden="true" data-icon="inline-start" />
          {fixedItemTexts.add}
        </Button>
      </div>
    );
  }
  const titleId = `${id}-title`;
  return (
    <Card role="region" aria-labelledby={titleId}>
      <CardHeader>
        <CardTitle>
          <h2 id={titleId} className="font-heading text-base">
            {fixedItemTexts.addTitle}
          </h2>
        </CardTitle>
        <CardDescription>{fixedItemTexts.addDescription}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={submitWith(send)}
          aria-labelledby={titleId}
          aria-busy={pending}
          className="flex flex-col gap-6"
        >
          <FormMessage state={shown} />
          <div className="grid items-start gap-5 md:grid-cols-2">
            <Field label={fixedItemTexts.direction} error={error("direction")}>
              {({ id: fieldId, describedBy }) => (
                <NativeSelect
                  id={fieldId}
                  name="direction"
                  value={direction}
                  onChange={(event) => {
                    const chosen = DIRECTIONS.find((option) => option === event.target.value);
                    if (chosen !== undefined) {
                      setDirection(chosen);
                    }
                  }}
                  aria-describedby={describedBy}
                  className="w-full"
                >
                  {DIRECTIONS.map((option) => (
                    <NativeSelectOption key={option} value={option}>
                      {fixedPlanDirectionNames[option]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
            </Field>
            <Field label={fixedItemTexts.currency} error={error("currency")}>
              {({ id: fieldId, describedBy }) => (
                <NativeSelect
                  id={fieldId}
                  name="currency"
                  value={currency}
                  onChange={(event) => setCurrency(event.target.value)}
                  aria-describedby={describedBy}
                  className="w-full"
                >
                  {currencies.map((code) => (
                    <NativeSelectOption key={code} value={code}>
                      {code}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
            </Field>
            <TermsFields
              values={{
                name: initial.name ?? "",
                amount: initial.amount ?? "",
                categoryId: initial.categoryId ?? null,
                label: initial.label ?? "",
                reportingClass: initial.reportingClass ?? "standard",
                accountId: initial.accountId ?? null,
                note: "",
              }}
              direction={direction}
              currency={currency}
              options={options}
              accounts={accounts}
              error={error}
            />
            <ScheduleFields
              values={{
                frequency: initial.frequency ?? "monthly",
                interval: initial.interval ?? "1",
                startDate: initial.startDate ?? today,
                endDate: initial.endDate ?? "",
              }}
              error={error}
            />
            <NoteField value={initial.note ?? ""} error={error("note")} />
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button type="submit" disabled={pending} className="w-full sm:w-auto">
              {pending ? <Spinner /> : <Plus aria-hidden="true" data-icon="inline-start" />}
              {pending ? fixedItemTexts.adding : fixedItemTexts.add}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setOpen(false)}
              className="w-full sm:w-auto"
            >
              <X aria-hidden="true" data-icon="inline-start" />
              {fixedItemTexts.cancel}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/** "Dodaj stałą pozycję" and the form it opens. */
export function NewFixedItemForm(props: NewFixedItemFormProps) {
  const [state, send, pending] = useActionState(createFixedItemAction, initialFixedItemActionState);
  return <NewFixedItemFormView {...props} state={state} pending={pending} send={send} />;
}

/** The form of a new item with a made-up state; it never submits. */
export function NewFixedItemFormPreview({
  preview,
  ...props
}: NewFixedItemFormProps & { preview: NewFixedItemPreview }) {
  return (
    <NewFixedItemFormView
      {...props}
      state={preview.state ?? initialFixedItemActionState}
      pending={false}
      send={null}
      preview={preview}
    />
  );
}

/** What the change of an item needs. */
export type ChangeFixedItemFormProps = {
  itemId: string;
  version: string;
  direction: FixedPlanDirection;
  currency: string;
  /** The month the change works from at first: the current one, or the month of a later start. */
  fromMonth: string;
  /** The earliest month a change may work from: the current one. */
  minMonth: string;
  /** The fields as the terms of `fromMonth` give them. */
  values: FixedItemFieldValues;
  /** The schedule, when it may still change; null when it is locked. */
  schedule: FixedItemScheduleValues | null;
  options: readonly CategoryApprovalOption[];
  accounts: readonly FixedItemAccountOption[];
};

function ChangeFixedItemFormView({
  version,
  direction,
  currency,
  fromMonth,
  minMonth,
  values,
  schedule,
  options,
  accounts,
  state,
  pending,
  send,
}: ChangeFixedItemFormProps & { state: FixedItemActionState; pending: boolean; send: Send }) {
  const id = useId();
  const shown = pending ? initialFixedItemActionState : state;
  const error = (field: FixedItemFormField) => fieldError(shown, field);
  const titleId = `${id}-title`;
  return (
    <Card role="region" aria-labelledby={titleId}>
      <CardHeader>
        <CardTitle>
          <h2 id={titleId} className="font-heading text-base">
            {fixedItemTexts.changeTitle}
          </h2>
        </CardTitle>
        <CardDescription>{fixedItemTexts.changeDescription}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={submitWith(send)}
          aria-labelledby={titleId}
          aria-busy={pending}
          className="flex flex-col gap-6"
        >
          <FormMessage state={shown} />
          <input type="hidden" name="version" value={version} />
          <input type="hidden" name="currency" value={currency} />
          <div className="grid items-start gap-5 md:grid-cols-2">
            <Field
              label={fixedItemTexts.fromMonth}
              error={error("fromMonth")}
              note={fixedItemTexts.fromMonthNote}
              className="flex min-w-0 flex-col gap-2 md:col-span-2"
            >
              {({ id: fieldId, describedBy, invalid }) => (
                <Input
                  id={fieldId}
                  name="fromMonth"
                  type="month"
                  min={minMonth}
                  required
                  defaultValue={fromMonth}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  className="md:w-1/2"
                />
              )}
            </Field>
            <TermsFields
              values={values}
              direction={direction}
              currency={currency}
              options={options}
              accounts={accounts}
              error={error}
            />
            {schedule !== null && (
              <fieldset className="grid min-w-0 items-start gap-5 md:col-span-2 md:grid-cols-2">
                <legend className="mb-3 font-heading text-base font-medium">
                  {fixedItemTexts.schedule}
                </legend>
                <input type="hidden" name="schedule" value="1" />
                <ScheduleFields values={schedule} error={error} />
              </fieldset>
            )}
            <NoteField value={values.note} error={error("note")} />
          </div>
          {schedule === null && (
            <p className="text-sm text-muted-foreground">{fixedItemTexts.scheduleLocked}</p>
          )}
          <div>
            <Button type="submit" disabled={pending} className="w-full sm:w-auto">
              {pending ? <Spinner /> : <Save aria-hidden="true" data-icon="inline-start" />}
              {pending ? fixedItemTexts.saving : fixedItemTexts.save}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/** The change of an item from a month on. */
export function ChangeFixedItemForm(props: ChangeFixedItemFormProps) {
  const [state, send, pending] = useActionState(
    changeFixedItemAction.bind(null, props.itemId),
    initialFixedItemActionState,
  );
  return <ChangeFixedItemFormView {...props} state={state} pending={pending} send={send} />;
}

/** The change with a made-up state; it never submits. */
export function ChangeFixedItemFormPreview({
  state = initialFixedItemActionState,
  ...props
}: ChangeFixedItemFormProps & { state?: FixedItemActionState }) {
  return <ChangeFixedItemFormView {...props} state={state} pending={false} send={null} />;
}

/** What the end of an item needs. */
export type EndFixedItemCardProps = {
  itemId: string;
  version: string;
  /** Null for an item that comes once, which has no end. */
  endDate: string | null;
  /** The earliest end: the last day of the previous month. */
  minDate: string;
  once: boolean;
};

function CardShell({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <Card role="region" aria-labelledby={id}>
      <CardHeader>
        <CardTitle>
          <h2 id={id} className="font-heading text-base">
            {title}
          </h2>
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function EndFixedItemCardView({
  version,
  endDate,
  minDate,
  once,
  state,
  pending,
  send,
}: EndFixedItemCardProps & { state: FixedItemActionState; pending: boolean; send: Send }) {
  const shown = pending ? initialFixedItemActionState : state;
  if (once) {
    return (
      <CardShell title={fixedItemTexts.endTitle} description={fixedItemTexts.onceNoEnd}>
        {null}
      </CardShell>
    );
  }
  return (
    <CardShell title={fixedItemTexts.endTitle} description={fixedItemTexts.endDescription}>
      <form
        onSubmit={submitWith(send)}
        aria-label={fixedItemTexts.endTitle}
        aria-busy={pending}
        className="flex flex-col gap-4"
      >
        <FormMessage state={shown} />
        <input type="hidden" name="version" value={version} />
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <Field label={fixedItemTexts.endField} error={fieldError(shown, "endDate")}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                name="endDate"
                type="date"
                min={minDate}
                max="2999-12-31"
                required
                defaultValue={endDate ?? ""}
                aria-invalid={invalid || undefined}
                aria-describedby={describedBy}
              />
            )}
          </Field>
          <Button type="submit" variant="outline" disabled={pending} className="w-full sm:w-auto">
            {pending && <Spinner />}
            {pending ? fixedItemTexts.saving : fixedItemTexts.end}
          </Button>
        </div>
      </form>
    </CardShell>
  );
}

/** The end of an item: the last day an occurrence may fall on. */
export function EndFixedItemCard(props: EndFixedItemCardProps) {
  const [state, send, pending] = useActionState(
    endFixedItemAction.bind(null, props.itemId),
    initialFixedItemActionState,
  );
  return <EndFixedItemCardView {...props} state={state} pending={pending} send={send} />;
}

/** The end with a made-up state; it never submits. */
export function EndFixedItemCardPreview({
  state = initialFixedItemActionState,
  ...props
}: EndFixedItemCardProps & { state?: FixedItemActionState }) {
  return <EndFixedItemCardView {...props} state={state} pending={false} send={null} />;
}

/** What the delete of an item needs. */
export type DeleteFixedItemCardProps = {
  itemId: string;
  version: string;
  name: string;
  /** Whether the item may be deleted: it had no occurrence before the current month. */
  allowed: boolean;
};

function DeleteFixedItemCardView({
  version,
  name,
  allowed,
  state,
  pending,
  send,
  initiallyConfirming,
}: DeleteFixedItemCardProps & {
  state: FixedItemActionState;
  pending: boolean;
  send: Send;
  initiallyConfirming: boolean;
}) {
  const question = useDeleteQuestion(initiallyConfirming);
  const { onKeyDown } = useDeleteQuestionKeyboard(question, { busy: pending, deleting: pending });
  const { open, ask, takeBack, askRef, takeBackRef } = question;
  const questionId = useId();
  const shown = pending ? initialFixedItemActionState : state;
  if (!allowed) {
    return (
      <CardShell title={fixedItemTexts.deleteTitle} description={fixedItemTexts.deleteNotAllowed}>
        {null}
      </CardShell>
    );
  }
  return (
    <CardShell title={fixedItemTexts.deleteTitle} description={fixedItemTexts.deleteDescription}>
      <form
        onSubmit={submitWith(send)}
        aria-label={fixedItemTexts.deleteTitle}
        aria-busy={pending}
        className="flex flex-col gap-4"
      >
        <input type="hidden" name="version" value={version} />
        <FormMessage state={shown} />
        {open ? (
          <div
            role="group"
            aria-labelledby={questionId}
            onKeyDown={onKeyDown}
            className="flex flex-col gap-3"
          >
            <p id={questionId} className="fbo-label text-sm font-medium">
              {deleteFixedItemQuestion(name)}
            </p>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <Button
                type="submit"
                variant="destructive"
                disabled={pending}
                className="w-full sm:w-auto"
              >
                {pending ? <Spinner /> : <Trash2 aria-hidden="true" data-icon="inline-start" />}
                {pending ? fixedItemTexts.deleting : fixedItemTexts.confirmDelete}
              </Button>
              <Button
                ref={takeBackRef}
                type="button"
                variant="outline"
                disabled={pending}
                onClick={takeBack}
                className="w-full sm:w-auto"
              >
                {fixedItemTexts.keep}
              </Button>
            </div>
          </div>
        ) : (
          <Button
            ref={askRef}
            type="button"
            variant="destructive"
            onClick={ask}
            className="w-full sm:w-fit"
          >
            <Trash2 aria-hidden="true" data-icon="inline-start" />
            {fixedItemTexts.delete}
          </Button>
        )}
      </form>
    </CardShell>
  );
}

/** The delete of an item; "Usuń pozycję" asks first. */
export function DeleteFixedItemCard(props: DeleteFixedItemCardProps) {
  const [state, send, pending] = useActionState(
    deleteFixedItemAction.bind(null, props.itemId),
    initialFixedItemActionState,
  );
  return (
    <DeleteFixedItemCardView
      {...props}
      state={state}
      pending={pending}
      send={send}
      initiallyConfirming={false}
    />
  );
}

/** The delete with a made-up state; it never submits. */
export function DeleteFixedItemCardPreview({
  state = initialFixedItemActionState,
  confirming = false,
  ...props
}: DeleteFixedItemCardProps & { state?: FixedItemActionState; confirming?: boolean }) {
  return (
    <DeleteFixedItemCardView
      {...props}
      state={state}
      pending={false}
      send={null}
      initiallyConfirming={confirming}
    />
  );
}
