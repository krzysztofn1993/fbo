"use client";

// The approval of a suggestion straight from a row of the transaction list,
// and what the list says after it. A row that can be approved from the list
// (`quickApproval` of its item) and has a pending suggestion shows its target
// with the class and the source, and "Zatwierdź podpowiedź", which approves
// exactly that target: the form sends the version of the transaction and the
// target shown, so a suggestion changed since the list was read is refused as
// `target-changed` and the list refreshes.
//
// The answer of the action and the refreshed rows come back in one response,
// and the approved row usually leaves the list (the filter of the pending
// suggestions, of the state). So the answer is said in a toast fired when it
// comes, never from the row: "Zatwierdzono: …" for an approval, the refusal
// for one that was refused (which also stays next to the row's control while
// the row still has one). The toasts of a row share a base ID, so a refusal of
// one row never closes another's. What outlives the row lives here, around the
// rows, also over the empty state of a list the approval emptied: the focus.
// Once the rows no longer hold the row as it was approved (its key, from
// `transaction-list.tsx`, holds the version and the suggestion), focus moves
// to the approval control of the row now at the same position
// (`data-quick-approval-index`) or the nearest earlier one, or to the wrapper
// of the list when there is none; never to a kept element of the old row. A
// refusal that refreshed the page leaves the focus with the row's control
// while the row still has one, which takes it back if it lost it; when the
// row is gone, the wrapper of the list takes it.
//
// Every row that can be approved from the list also has "Zatwierdź", which
// opens a sheet (`QuickApprovalSheet`) with a summary of the transaction, the
// suggestion again when it has one, and the manual choice of a category, label
// and class (`CategoryApprovalForm`, the form of the details), starting at the
// only part, else at what an occurrence of a fixed item it paid plans. A
// refusal is a toast, which shows above the sheet, and one tied to a field
// also stays next to it; an approval closes the sheet and goes to the provider
// like one from the row, and the sheet then gives the focus back to no
// trigger, since the provider moves it.

import { Check, ListChecks } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useActionState,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { Amount } from "@/components/amount";
import { showAnswerToast } from "@/components/answer-toast";
import { DateText } from "@/components/date-text";
import { Spinner } from "@/components/form-field";
import {
  CategoryApprovalForm,
  type CategoryApprovalPreset,
} from "@/components/transactions/category-approval-form";
import { FieldError } from "@/components/transactions/split-editor";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { categorySuggestionSourceNames, quickApprovalTexts, reportingClassNames } from "@/i18n/pl";
import { messageAnswer } from "@/lib/answer-toast";
import type { CategoryApprovalOption } from "@/lib/catalog/category-options";
import { approveCategorySuggestionAction } from "@/lib/category-suggestions/actions";
import type { CategorySuggestionMark } from "@/lib/category-suggestions/queries";
import {
  initialSuggestionActionState,
  type SuggestionActionState,
} from "@/lib/category-suggestions/suggestion-action-state";
import type { TransactionId } from "@/lib/ids";
import { approveCategoryAction } from "@/lib/transactions/actions";
import {
  type ApprovalActionState,
  initialApprovalActionState,
} from "@/lib/transactions/approval-action-state";
import type { QuickApprovalRow, TransactionListItem } from "@/lib/transactions/queries";
import { cn } from "@/lib/utils";

/** A row of the list as the provider follows it. */
export type QuickApprovalRowState = {
  id: TransactionId;
  /** Changes when the row changes: its version and its suggestion. */
  key: string;
  /** The row has a quick-approval control, which shows its own refusal. */
  hasControl: boolean;
};

/** The last decision from a row, until the rows no longer hold the row as it was. */
type Decision = {
  kind: "approved" | "refused";
  /** The position of the row on the page. */
  index: number;
  rowKey: string;
  transactionId: TransactionId;
  /** Tells two decisions about one row apart. */
  sequence: number;
};

type QuickApprovalContext = {
  approved: (row: RowRef, rowName: string) => void;
  /** A refusal that refreshed the page, which may take the row away. */
  refused: (row: RowRef) => void;
  /** The categories of the manual approval, once for the page (`categoryApprovalOptions`). */
  options: readonly CategoryApprovalOption[];
  /** The labels with the business tax class in their category (`listTaxLabels`). */
  taxLabels: readonly string[];
};

/** Where a decision comes from: the row, its position and its key when it was sent. */
type RowRef = { transactionId: TransactionId; index: number; rowKey: string };

const Context = createContext<QuickApprovalContext | null>(null);

function useQuickApproval(): QuickApprovalContext {
  const context = useContext(Context);
  if (context === null) {
    throw new Error("A quick approval of the list is outside its QuickApprovalProvider.");
  }
  return context;
}

/** The first shown control at `index` within `container`; the table and the cards both have one. */
function controlAt(container: HTMLElement, index: number): HTMLElement | null {
  const candidates = container.querySelectorAll<HTMLElement>(
    `[data-quick-approval-index="${index}"]`,
  );
  return [...candidates].find((element) => element.getClientRects().length > 0) ?? null;
}

/**
 * The control at `index`, else at the nearest earlier position that has one:
 * two approvals sent one after the other leave the rows fewer than the second
 * remembered.
 */
function nearestControl(container: HTMLElement, index: number): HTMLElement | null {
  for (let position = index; position >= 0; position -= 1) {
    const control = controlAt(container, position);
    if (control !== null) {
      return control;
    }
  }
  return null;
}

/** The base ID of the toasts of a row, the same for its control in the table, its card and its sheet. */
function rowToastId(transactionId: TransactionId): string {
  return `quick-approval-${transactionId}`;
}

/** Whether the page has lost the focus, as a disabled button drops it while its action runs. */
function focusLost(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}

/**
 * Wraps the bar and the rows of one page of the list, or the empty state the
 * list shows once its last row left the filters, so the focus outlives the
 * rows. `rows` are the rows shown, in order; `options` and `taxLabels` serve
 * the manual approval of every row. Its box, named as the list, takes the
 * focus when no row is left to move it to.
 */
export function QuickApprovalProvider({
  rows,
  options,
  taxLabels,
  children,
}: {
  rows: readonly QuickApprovalRowState[];
  options: readonly CategoryApprovalOption[];
  taxLabels: readonly string[];
  children: ReactNode;
}) {
  const [decision, setDecision] = useState<Decision | null>(null);
  const sequence = useRef(0);
  const focusedSequence = useRef(-1);
  const container = useRef<HTMLDivElement>(null);

  // The rows hold the row as it was sent until the answer is rendered.
  const settled = decision !== null && !rows.some((row) => row.key === decision.rowKey);
  const rowGone =
    settled && !rows.some((row) => row.id === decision.transactionId && row.hasControl);

  useEffect(() => {
    if (decision === null || !settled || focusedSequence.current === decision.sequence) {
      return;
    }
    focusedSequence.current = decision.sequence;
    if (decision.kind === "refused" && !rowGone) {
      // The row's control shows the refusal itself; it takes the focus back
      // when it dropped it while disabled, wherever the row now is.
      const index = rows.findIndex((row) => row.id === decision.transactionId);
      const control =
        index >= 0 && container.current !== null ? controlAt(container.current, index) : null;
      if (control !== null && focusLost()) {
        control.focus();
      }
      return;
    }
    const control =
      decision.kind === "approved" && container.current !== null
        ? nearestControl(container.current, decision.index)
        : null;
    (control ?? container.current)?.focus();
  }, [decision, settled, rowGone, rows]);

  const approved = useCallback((row: RowRef, rowName: string) => {
    sequence.current += 1;
    showAnswerToast(
      { tone: "success", message: quickApprovalTexts.approved(rowName) },
      rowToastId(row.transactionId),
    );
    setDecision({ kind: "approved", ...row, sequence: sequence.current });
  }, []);
  const refused = useCallback((row: RowRef) => {
    sequence.current += 1;
    setDecision({ kind: "refused", ...row, sequence: sequence.current });
  }, []);
  const context = useMemo(
    () => ({ approved, refused, options, taxLabels }),
    [approved, refused, options, taxLabels],
  );

  return (
    <Context.Provider value={context}>
      <div
        ref={container}
        role="group"
        aria-label={quickApprovalTexts.listName}
        tabIndex={-1}
        className="outline-none"
      >
        {children}
      </div>
    </Context.Provider>
  );
}

/** A pending suggestion, as a row of the list has it. */
type PendingSuggestion = Extract<CategorySuggestionMark, { status: "pending" }>;

/**
 * The target of the pending suggestion of a row and "Zatwierdź podpowiedź",
 * which approves it. `index` is the position of the row on the page, `rowKey`
 * its key in the provider, `rowName` how it is named (its description and
 * date). `onSuccess` runs before the provider hears of an approval, as the
 * sheet closes itself. Each answer is a toast, and a refusal also stays next
 * to the control. `initialState` shows a refusal from the start, for the
 * kitchen sink, without a toast.
 */
export function QuickSuggestionApproval({
  transactionId,
  index,
  rowKey,
  rowName,
  version,
  suggestion,
  className,
  onSuccess,
  initialState = initialSuggestionActionState,
}: {
  transactionId: TransactionId;
  index: number;
  rowKey: string;
  rowName: string;
  version: string;
  suggestion: PendingSuggestion;
  className?: string;
  onSuccess?: () => void;
  initialState?: SuggestionActionState;
}) {
  const quick = useQuickApproval();
  const errorId = useId();
  const row: RowRef = { transactionId, index, rowKey };
  const [state, action, pending] = useActionState(
    async (previous: SuggestionActionState, formData: FormData) => {
      const result = await approveCategorySuggestionAction(suggestion.id, previous, formData);
      if (result.status === "saved") {
        onSuccess?.();
        quick.approved(row, rowName);
      } else if (result.status === "error") {
        const answer = messageAnswer(result);
        if (answer !== null) {
          showAnswerToast(answer, rowToastId(transactionId));
        }
        if (result.refreshed === true) {
          quick.refused(row);
        }
      }
      return result;
    },
    initialState,
  );
  const target = quickApprovalTexts.target(suggestion.categoryPath, suggestion.label);
  const error = state.status === "error" ? state.message : null;

  return (
    <div className={cn("flex flex-col items-start gap-2", className)}>
      <p className="flex flex-col text-sm">
        <span className="fbo-label font-medium">{target}</span>
        <span className="text-muted-foreground">
          {quickApprovalTexts.suggestionDetails(
            reportingClassNames[suggestion.reportingClass],
            categorySuggestionSourceNames[suggestion.source],
          )}
        </span>
      </p>
      <form action={action}>
        <input type="hidden" name="version" value={version} />
        <input type="hidden" name="expectedCategoryId" value={suggestion.categoryId} />
        <input type="hidden" name="expectedLabel" value={suggestion.label ?? ""} />
        <input type="hidden" name="expectedReportingClass" value={suggestion.reportingClass} />
        <Button
          type="submit"
          variant="outline"
          disabled={pending}
          data-quick-approval-index={index}
          aria-label={quickApprovalTexts.approveSuggestionName(rowName, target)}
          aria-describedby={error === null ? undefined : errorId}
        >
          {pending ? <Spinner /> : <Check aria-hidden="true" data-icon="inline-start" />}
          {quickApprovalTexts.approveSuggestion}
        </Button>
      </form>
      {error !== null && <FieldError id={errorId}>{error}</FieldError>}
    </div>
  );
}

/** What the sheet of a row needs of its transaction. */
export type QuickApprovalTransaction = Pick<
  TransactionListItem,
  "id" | "description" | "bookingDate" | "accountName" | "amountMinor" | "currency" | "version"
> & {
  approval: QuickApprovalRow;
  /** The pending suggestion, repeated in the sheet; null without one. */
  suggestion: PendingSuggestion | null;
};

/**
 * Where the manual form starts: the only part, else what the occurrence of a
 * fixed item plans (with its note), else nothing.
 */
function manualPreset(approval: QuickApprovalRow): {
  preset: CategoryApprovalPreset | undefined;
  hinted: boolean;
} {
  if (approval.part !== null) {
    return { preset: { ...approval.part, approved: false }, hinted: false };
  }
  if (approval.fixedPlanHint !== null) {
    return { preset: { ...approval.fixedPlanHint, approved: false }, hinted: true };
  }
  return { preset: undefined, hinted: false };
}

/**
 * The content of the sheet: a summary of the transaction, its pending
 * suggestion with "Zatwierdź podpowiedź", and the manual approval bound to
 * `approveCategoryAction` with its own state. `onApproved` runs before the
 * provider hears of an approval by either form, as the sheet closes itself.
 * `initialState` shows a refusal of a field from the start, without a toast,
 * for the kitchen sink, which renders the panel inline in place of the sheet.
 */
export function QuickApprovalPanel({
  transaction,
  index,
  rowKey,
  rowName,
  onApproved,
  initialState = initialApprovalActionState,
}: {
  transaction: QuickApprovalTransaction;
  index: number;
  rowKey: string;
  rowName: string;
  onApproved?: () => void;
  initialState?: ApprovalActionState;
}) {
  const quick = useQuickApproval();
  const row: RowRef = { transactionId: transaction.id, index, rowKey };
  const [state, action, pending] = useActionState(
    async (previous: ApprovalActionState, formData: FormData) => {
      const result = await approveCategoryAction(transaction.id, previous, formData);
      if (result.status === "saved") {
        onApproved?.();
        quick.approved(row, rowName);
      } else {
        const answer = messageAnswer(result);
        if (answer !== null) {
          showAnswerToast(answer, rowToastId(transaction.id));
        }
      }
      return result;
    },
    initialState,
  );
  // A refusal from before a new submit would be stale while it runs.
  const error = !pending && state.status === "error" ? state : null;
  const { preset, hinted } = manualPreset(transaction.approval);

  return (
    <div className="flex flex-col gap-5">
      <section aria-label={quickApprovalTexts.summaryName}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">{quickApprovalTexts.summaryDescription}</dt>
          <dd className="fbo-label font-medium">
            {transaction.description ?? quickApprovalTexts.noDescription}
          </dd>
          <dt className="text-muted-foreground">{quickApprovalTexts.summaryDate}</dt>
          <dd>
            <DateText value={transaction.bookingDate} />
          </dd>
          <dt className="text-muted-foreground">{quickApprovalTexts.summaryAccount}</dt>
          <dd className="fbo-label">{transaction.accountName}</dd>
          <dt className="text-muted-foreground">{quickApprovalTexts.summaryAmount}</dt>
          <dd>
            <Amount amountMinor={transaction.amountMinor} currency={transaction.currency} />
          </dd>
        </dl>
      </section>
      {transaction.suggestion !== null && (
        <section className="flex flex-col gap-3 border-t pt-5">
          <h3 className="font-heading text-base font-medium">
            {quickApprovalTexts.suggestionHeading}
          </h3>
          <QuickSuggestionApproval
            transactionId={transaction.id}
            index={index}
            rowKey={rowKey}
            rowName={rowName}
            version={transaction.version}
            suggestion={transaction.suggestion}
            onSuccess={onApproved}
          />
        </section>
      )}
      <section className="flex flex-col gap-4 border-t pt-5">
        <h3 className="font-heading text-base font-medium">{quickApprovalTexts.manualHeading}</h3>
        <CategoryApprovalForm
          // Starts again when the row changes, so a choice never outlives it.
          key={rowKey}
          amountMinor={transaction.amountMinor}
          version={transaction.version}
          preset={preset}
          hinted={hinted}
          options={quick.options}
          taxLabels={quick.taxLabels}
          binding={{ action }}
          pending={pending}
          disabled={pending}
          error={error}
        />
      </section>
    </div>
  );
}

/**
 * "Zatwierdź" of a row and the sheet it opens with `QuickApprovalPanel`. The
 * button carries the position of the row, so the provider can move the focus
 * to it after an approval of another row. An approval closes the sheet without
 * giving the focus back to this button, which usually leaves with its row:
 * the provider moves the focus once the refreshed rows are rendered.
 */
export function QuickApprovalSheet({
  transaction,
  index,
  rowKey,
  rowName,
  className,
}: {
  transaction: QuickApprovalTransaction;
  index: number;
  rowKey: string;
  rowName: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const approved = useRef(false);
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next) {
          approved.current = false;
        }
        setOpen(next);
      }}
    >
      {/* A trigger, so closing the sheet without an approval gives the focus back to it. */}
      <SheetTrigger asChild>
        <Button
          type="button"
          variant="outline"
          data-quick-approval-index={index}
          aria-label={quickApprovalTexts.approveName(rowName)}
          className={className}
        >
          <ListChecks aria-hidden="true" data-icon="inline-start" />
          {quickApprovalTexts.approve}
        </Button>
      </SheetTrigger>
      <SheetContent
        side="right"
        className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-md"
        onCloseAutoFocus={(event) => {
          if (approved.current) {
            event.preventDefault();
          }
        }}
      >
        <SheetHeader className="pr-12">
          <SheetTitle>{quickApprovalTexts.sheetTitle}</SheetTitle>
          <SheetDescription>{quickApprovalTexts.sheetDescription}</SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-4">
          <QuickApprovalPanel
            transaction={transaction}
            index={index}
            rowKey={rowKey}
            rowName={rowName}
            onApproved={() => {
              approved.current = true;
              setOpen(false);
            }}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}
