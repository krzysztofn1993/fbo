"use client";

// The form of a new rule: what it matches ("opis zawiera", "opis jest równy",
// a regular expression, or "kontrahent jest równy", the name of the other
// party), its text, the category with a label in a labeled category, the
// reporting class, the priority, and what the rule is narrowed to (a
// direction, an account). "Sprawdź dopasowania" shows under the form what the
// rule would match, without writing anything; "Zapisz regułę" adds it and goes
// to the list. Opened from an approved transaction ("Zapamiętaj jako
// regułę"), the form starts filled from it with its preview (as "kontrahent
// jest równy" when the transaction has the name of its other party), sends
// the transaction along in a hidden field, and after the save shows in its
// place how many suggestions the rule gave, with links to them and back to
// the transaction.
//
// The form is sent without being reset, so a refused one keeps what was typed
// and marks the refused fields, its refusal is said in a toast, and the focus
// goes to the first refused field (or stays on the button pressed, which is
// never disabled, only marked busy, so the browser does not drop the focus to
// the page while the action runs). The view takes its state as props, so the
// kitchen sink shows the states with made-up data and a form that never
// submits.

import { CircleCheck, Info, SearchCheck, Save, TriangleAlert } from "lucide-react";
import Link from "next/link";
import {
  type FormEvent,
  startTransition,
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { useAnswerToast } from "@/components/answer-toast";
import { Field, Spinner } from "@/components/form-field";
import { RulePreviewView } from "@/components/rules/rule-preview";
import { CategoryCombobox } from "@/components/transactions/category-combobox";
import { LabelInput } from "@/components/transactions/label-input";
import { FieldError, ReportingClassSelect } from "@/components/transactions/split-editor";
import { Button } from "@/components/ui/button";
import { Term } from "@/components/ui/term";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { ruleFormTexts, ruleFromTransactionTexts, rulePatternModeNames } from "@/i18n/pl";
import type { Answer } from "@/lib/answer-toast";
import type { CategoryApprovalOption } from "@/lib/catalog/category-options";
import type { AccountId, TransactionId } from "@/lib/ids";
import { createRuleAction, previewRuleAction } from "@/lib/rules/actions";
import { COUNTERPARTY_NAME_MAX_LENGTH } from "@/lib/rules/normalize";
import { PATTERN_MAX_LENGTH, RULE_MODES, type RuleMode } from "@/lib/rules/pattern";
import type { RulePreview } from "@/lib/rules/preview";
import { RULE_PRIORITY_MAX, RULE_PRIORITY_MIN } from "@/lib/rules/priority";
import {
  EMPTY_RULE_FORM_VALUES,
  initialRuleActionState,
  type RuleActionState,
  type RuleFormField,
  type RuleFormValues,
} from "@/lib/rules/rule-action-state";
import { LABEL_MAX_LENGTH } from "@/lib/transactions/classification-approval";
import { transactionsHref } from "@/lib/transactions/filters";

/** An account a rule can be narrowed to. */
export type RuleAccountOption = { id: AccountId; name: string };

/** The approved transaction the form starts from, with the values filled from it. */
export type RuleFormSource = {
  transactionId: TransactionId;
  values: RuleFormValues;
  /** The preview counted when the page opened; null when the pattern is refused (too long). */
  preview: RulePreview | null;
};

/** What the form of a new rule needs. */
export type RuleFormProps = {
  /** The categories a part can be approved in, with the labels of a labeled one. */
  options: readonly CategoryApprovalOption[];
  accounts: readonly RuleAccountOption[];
  /** The transaction the form starts from ("Zapamiętaj jako regułę"), if any. */
  source?: RuleFormSource | null;
  /** The address named a transaction no rule can be made from, so the form starts empty. */
  sourceUnavailable?: boolean;
};

const linkClassName =
  "inline-flex min-h-11 items-center font-medium text-foreground underline-offset-4 hover:text-primary hover:underline md:min-h-10";

/** The result of a rule made from a transaction, in place of its form. */
function RuleSavedView({ saved }: { saved: Extract<RuleActionState, { status: "saved" }> }) {
  const texts = ruleFromTransactionTexts;
  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <div role="status">
          {saved.created === null ? (
            <p className="flex items-start gap-2 rounded-lg bg-warning px-4 py-3 text-sm font-medium text-warning-foreground">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {texts.savedFailed}
            </p>
          ) : (
            <p className="flex items-start gap-2 rounded-lg bg-success px-4 py-3 text-sm font-medium text-success-foreground">
              <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {texts.saved(saved.created, saved.conflicts)}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <Button asChild className="w-full sm:w-auto">
            <Link href={transactionsHref({ suggestion: "pending" })}>
              {texts.showSuggestions}
            </Link>
          </Button>
          <Button asChild variant="outline" className="w-full sm:w-auto">
            <Link href={`/transactions/${saved.transactionId}`}>{texts.backToTransaction}</Link>
          </Button>
          <Link href="/rules" className={linkClassName}>
            {texts.rules}
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

/** Which button sent the form. */
type Intent = "preview" | "save";

/** How the view sends its form: through its actions, or not at all in the kitchen sink. */
type Send = ((intent: Intent, formData: FormData) => void) | null;

const DIRECTIONS = ["any", "expense", "income"] as const;

/**
 * The form with the state it shows; `send` null for a form that never
 * submits (the kitchen sink).
 */
export function RuleFormView(props: RuleFormProps & {
  /** The refusal with the values it was sent with, or the result of a save. */
  state: RuleActionState;
  /** The last preview, shown under the form. */
  preview: RulePreview | null;
  pending: Intent | null;
  send: Send;
}) {
  // The result of a save takes the place of the form, whose hooks stay in a component of their own.
  return props.state.status === "saved" ? (
    <RuleSavedView saved={props.state} />
  ) : (
    <RuleFormFields {...props} />
  );
}

function RuleFormFields({
  options,
  accounts,
  source = null,
  sourceUnavailable = false,
  state,
  preview,
  pending,
  send,
}: RuleFormProps & {
  /** The refusal, with the values it was sent with and its refused fields. */
  state: RuleActionState;
  /** The last preview, shown under the form. */
  preview: RulePreview | null;
  pending: Intent | null;
  send: Send;
}) {
  const id = useId();
  const initial = source?.values ?? EMPTY_RULE_FORM_VALUES;
  const values: RuleFormValues =
    state.status === "error" || state.status === "preview" ? (state.values ?? initial) : initial;
  const [mode, setMode] = useState<RuleMode>(values.mode);
  const [chosen, setChosen] = useState<CategoryApprovalOption | undefined>(() =>
    options.find((option) => option.id === values.categoryId),
  );
  const [reportingClass, setReportingClass] = useState(values.reportingClass);
  const shown = pending === null ? state : initialRuleActionState;
  const error = (field: RuleFormField): string | null =>
    shown.status === "error" ? (shown.fields[field] ?? null) : null;
  const categoryError = error("categoryId");
  const labelError = error("label");
  const form = useRef<HTMLFormElement>(null);

  // A refusal that arrives moves the focus to the first refused field, as the
  // browser does for a field it checks itself; a form that never submits (the
  // kitchen sink) leaves the focus where it is. It runs once per refusal (the
  // state of the action keeps its identity), never on another render, such
  // as one with a new `send`, so the focus never jumps while the user types.
  const canSend = send !== null;
  useEffect(() => {
    if (!canSend || shown.status !== "error") {
      return;
    }
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [canSend, shown]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // One action at a time: the buttons stay focusable while it runs.
    if (send === null || pending !== null) {
      return;
    }
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const intent: Intent =
      submitter instanceof HTMLButtonElement && submitter.value === "preview" ? "preview" : "save";
    const formData = new FormData(event.currentTarget);
    startTransition(() => {
      send(intent, formData);
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent>
          <form
            ref={form}
            onSubmit={submit}
            aria-label={ruleFormTexts.title}
            aria-busy={pending !== null}
            noValidate
            className="flex flex-col gap-6"
          >
            {source !== null && (
              <>
                <input type="hidden" name="from" value={source.transactionId} />
                <div className="flex items-start gap-2 rounded-lg bg-muted px-4 text-sm">
                  {/* Centred on the first line, which is as high as the link. */}
                  <Info aria-hidden="true" className="mt-3.5 size-4 shrink-0 md:mt-3" />
                  <p className="flex flex-wrap items-center gap-x-2">
                    <span className="inline-flex min-h-11 items-center md:min-h-10">
                      {ruleFromTransactionTexts.filled}
                    </span>
                    <Link href={`/transactions/${source.transactionId}`} className={linkClassName}>
                      {ruleFromTransactionTexts.backToTransaction}
                    </Link>
                  </p>
                </div>
              </>
            )}
            {sourceUnavailable && (
              <p className="flex items-start gap-2 rounded-lg bg-muted px-4 py-3 text-sm">
                <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                {ruleFromTransactionTexts.unavailable}
              </p>
            )}
            <div className="grid items-start gap-5 md:grid-cols-2">
              <Field label={ruleFormTexts.mode} error={null}>
                {({ id: fieldId, describedBy }) => (
                  <NativeSelect
                    id={fieldId}
                    name="mode"
                    value={mode}
                    onChange={(event) => {
                      const next = RULE_MODES.find((option) => option === event.target.value);
                      if (next !== undefined) {
                        setMode(next);
                      }
                    }}
                    aria-describedby={describedBy}
                    className="w-full"
                  >
                    {RULE_MODES.map((option) => (
                      <NativeSelectOption key={option} value={option}>
                        {rulePatternModeNames[option]}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                )}
              </Field>
              <Field
                label={ruleFormTexts.text}
                error={error("text")}
                note={ruleFormTexts.textNote[mode]}
              >
                {({ id: fieldId, describedBy, invalid }) => (
                  <Input
                    id={fieldId}
                    name="text"
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    // One past the limit, so a pattern that is too long gets its message.
                    maxLength={
                      (mode === "counterparty" ? COUNTERPARTY_NAME_MAX_LENGTH : PATTERN_MAX_LENGTH) +
                      1
                    }
                    defaultValue={values.text}
                    aria-invalid={invalid || undefined}
                    aria-describedby={describedBy}
                    className={mode === "regex" ? "font-mono" : undefined}
                  />
                )}
              </Field>
              <div className="flex min-w-0 flex-col gap-2">
                <CategoryCombobox
                  name="categoryId"
                  label={ruleFormTexts.category}
                  options={options}
                  defaultValue={chosen?.id}
                  emptyLabel={ruleFormTexts.chooseCategory}
                  emptyChoosable={false}
                  invalid={categoryError !== null}
                  describedBy={categoryError !== null ? `${id}-category-error` : undefined}
                  onValueChange={setChosen}
                />
                {categoryError !== null && (
                  <FieldError id={`${id}-category-error`}>{categoryError}</FieldError>
                )}
              </div>
              {chosen?.type === "labeled" && (
                <div className="flex min-w-0 flex-col gap-2">
                  <Label htmlFor={`${id}-label`}>{ruleFormTexts.label}</Label>
                  <LabelInput
                    // Keyed by the category: the labels it suggests are those of the category.
                    key={chosen.id}
                    id={`${id}-label`}
                    name="label"
                    maxLength={LABEL_MAX_LENGTH}
                    labels={chosen.labels}
                    defaultValue={values.label}
                    onValueChange={() => undefined}
                    aria-invalid={labelError !== null || undefined}
                    aria-describedby={labelError !== null ? `${id}-label-error` : undefined}
                  />
                  {labelError !== null && (
                    <FieldError id={`${id}-label-error`}>{labelError}</FieldError>
                  )}
                </div>
              )}
              <div className="flex min-w-0 flex-col gap-2">
                <Label htmlFor={`${id}-class`}>
                  <Term term="reportingClassField">{ruleFormTexts.reportingClass}</Term>
                </Label>
                <ReportingClassSelect
                  id={`${id}-class`}
                  name="reportingClass"
                  value={reportingClass}
                  onValueChange={setReportingClass}
                />
              </div>
              <Field
                label={ruleFormTexts.priority}
                error={error("priority")}
                note={ruleFormTexts.priorityNote}
              >
                {({ id: fieldId, describedBy, invalid }) => (
                  <Input
                    id={fieldId}
                    name="priority"
                    type="number"
                    inputMode="numeric"
                    min={RULE_PRIORITY_MIN}
                    max={RULE_PRIORITY_MAX}
                    step={1}
                    defaultValue={values.priority}
                    aria-invalid={invalid || undefined}
                    aria-describedby={describedBy}
                    className="tabular-nums"
                  />
                )}
              </Field>
              <fieldset className="grid min-w-0 gap-5 md:col-span-2 md:grid-cols-2">
                <legend className="mb-3 font-heading text-sm font-semibold">
                  {ruleFormTexts.narrowing}
                </legend>
                <Field label={ruleFormTexts.direction} error={null}>
                  {({ id: fieldId, describedBy }) => (
                    <NativeSelect
                      id={fieldId}
                      name="direction"
                      defaultValue={values.direction}
                      aria-describedby={describedBy}
                      className="w-full"
                    >
                      {DIRECTIONS.map((direction) => (
                        <NativeSelectOption key={direction} value={direction}>
                          {ruleFormTexts.directionOptions[direction]}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  )}
                </Field>
                <Field label={ruleFormTexts.account} error={error("accountId")}>
                  {({ id: fieldId, describedBy, invalid }) => (
                    <NativeSelect
                      id={fieldId}
                      name="accountId"
                      defaultValue={
                        accounts.some((account) => account.id === values.accountId)
                          ? values.accountId
                          : ""
                      }
                      aria-invalid={invalid || undefined}
                      aria-describedby={describedBy}
                      className="w-full"
                    >
                      <NativeSelectOption value="">{ruleFormTexts.anyAccount}</NativeSelectOption>
                      {accounts.map((account) => (
                        <NativeSelectOption key={account.id} value={account.id}>
                          {account.name}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  )}
                </Field>
              </fieldset>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <Button
                type="submit"
                name="intent"
                value="preview"
                variant="outline"
                aria-disabled={pending !== null || undefined}
                className="w-full sm:w-auto"
              >
                {pending === "preview" ? (
                  <Spinner />
                ) : (
                  <SearchCheck aria-hidden="true" data-icon="inline-start" />
                )}
                {ruleFormTexts.preview}
              </Button>
              <Button
                type="submit"
                name="intent"
                value="save"
                aria-disabled={pending !== null || undefined}
                className="w-full sm:w-auto"
              >
                {pending === "save" ? <Spinner /> : <Save aria-hidden="true" data-icon="inline-start" />}
                {ruleFormTexts.save}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
      {preview !== null && (
        <Card>
          <CardContent>
            <RulePreviewView preview={preview} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/**
 * The toast of an answer of the form: only a refusal. A preview shows under
 * the form, and a saved rule made from a transaction takes the place of the
 * form (a saved rule without one goes to the list).
 */
function ruleAnswer(state: RuleActionState): Answer | null {
  return state.status === "error" ? { tone: "error", message: state.message } : null;
}

/**
 * The form of a new rule with its preview, sent through the actions of the
 * rules; started from a transaction, with the preview counted for it until
 * the next one.
 */
export function RuleForm(props: RuleFormProps) {
  const [previewState, previewAction, previewPending] = useActionState(
    previewRuleAction,
    initialRuleActionState,
  );
  const [saveState, saveAction, savePending] = useActionState(
    createRuleAction,
    initialRuleActionState,
  );
  // The two actions of the form answer in one toast.
  const toastId = useId();
  useAnswerToast(ruleAnswer(previewState), previewState, toastId);
  useAnswerToast(ruleAnswer(saveState), saveState, toastId);
  const [last, setLast] = useState<Intent>("preview");
  const state = last === "save" ? saveState : previewState;
  return (
    <RuleFormView
      {...props}
      state={state.status === "error" || state.status === "saved" ? state : initialRuleActionState}
      preview={
        previewState.status === "preview" ? previewState.preview : (props.source?.preview ?? null)
      }
      pending={previewPending ? "preview" : savePending ? "save" : null}
      send={(intent, formData) => {
        setLast(intent);
        if (intent === "preview") {
          previewAction(formData);
        } else {
          saveAction(formData);
        }
      }}
    />
  );
}

/** The form while its options are read. */
export function RuleFormSkeleton() {
  return (
    <div className="flex flex-col gap-5" aria-hidden="true">
      <div className="grid gap-5 md:grid-cols-2">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-11 w-full md:h-10" />
        ))}
      </div>
      <Skeleton className="h-11 w-full sm:w-48 md:h-10" />
    </div>
  );
}
