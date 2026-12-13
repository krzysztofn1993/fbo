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
// suggestions, of the state). So what outlives the row lives here, above the
// rows, never in a row: the notice "Zatwierdzono: …" (`role="status"`), which
// stays until the next approval, and the focus. Once the rows no longer hold
// the row as it was approved (its key, from `transaction-list.tsx`, holds the
// version and the suggestion), focus moves to the approval control of the row
// now at the same position (`data-quick-approval-index`), or to the notice
// when there is none; never to a kept element of the old row. A refusal that
// refreshed the page stays next to the row's control while the row still has
// one; when the row is gone, the notice shows the message as a warning and
// takes the focus.

import { Check, CircleAlert, CircleCheck } from "lucide-react";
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

import { Spinner } from "@/components/form-field";
import { FieldError } from "@/components/transactions/split-editor";
import { Button } from "@/components/ui/button";
import { categorySuggestionSourceNames, quickApprovalTexts, reportingClassNames } from "@/i18n/pl";
import { approveCategorySuggestionAction } from "@/lib/category-suggestions/actions";
import type { CategorySuggestionMark } from "@/lib/category-suggestions/queries";
import {
  initialSuggestionActionState,
  type SuggestionActionState,
} from "@/lib/category-suggestions/suggestion-action-state";
import type { TransactionId } from "@/lib/ids";
import { cn } from "@/lib/utils";

/** What the notice above the rows says: the last approval, or a refusal whose row is gone. */
export type QuickApprovalNotice =
  | { kind: "approved"; rowName: string }
  | { kind: "refused"; message: string };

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
  message: string;
  /** Tells two decisions about one row apart. */
  sequence: number;
};

type QuickApprovalContext = {
  approved: (row: RowRef, rowName: string) => void;
  refused: (row: RowRef, message: string) => void;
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
 * Wraps the bar and the rows of one page of the list. `rows` are the rows
 * shown, in order. `initialNotice` shows a notice from the start, for the
 * kitchen sink.
 */
export function QuickApprovalProvider({
  rows,
  initialNotice = null,
  children,
}: {
  rows: readonly QuickApprovalRowState[];
  initialNotice?: QuickApprovalNotice | null;
  children: ReactNode;
}) {
  const [approvedNotice, setApprovedNotice] = useState<QuickApprovalNotice | null>(initialNotice);
  const [decision, setDecision] = useState<Decision | null>(null);
  const sequence = useRef(0);
  const focusedSequence = useRef(-1);
  const container = useRef<HTMLDivElement>(null);
  const noticeElement = useRef<HTMLParagraphElement>(null);

  // The rows hold the row as it was sent until the answer is rendered.
  const settled = decision !== null && !rows.some((row) => row.key === decision.rowKey);
  const rowGone =
    settled && !rows.some((row) => row.id === decision.transactionId && row.hasControl);
  const notice: QuickApprovalNotice | null =
    decision?.kind === "refused" && rowGone
      ? { kind: "refused", message: decision.message }
      : approvedNotice;

  useEffect(() => {
    if (decision === null || !settled || focusedSequence.current === decision.sequence) {
      return;
    }
    focusedSequence.current = decision.sequence;
    if (decision.kind === "refused" && !rowGone) {
      // The row's control shows the message itself.
      return;
    }
    const control =
      decision.kind === "approved" && container.current !== null
        ? controlAt(container.current, decision.index)
        : null;
    (control ?? noticeElement.current)?.focus();
  }, [decision, settled, rowGone]);

  const approved = useCallback((row: RowRef, rowName: string) => {
    sequence.current += 1;
    setApprovedNotice({ kind: "approved", rowName });
    setDecision({ kind: "approved", ...row, message: "", sequence: sequence.current });
  }, []);
  const refused = useCallback((row: RowRef, message: string) => {
    sequence.current += 1;
    setDecision({ kind: "refused", ...row, message, sequence: sequence.current });
  }, []);
  const context = useMemo(() => ({ approved, refused }), [approved, refused]);

  return (
    <Context.Provider value={context}>
      <div ref={container}>
        {/* Always there, so a screen reader announces the notice when it appears. */}
        <div role="status" className="border-b px-4 py-3 empty:hidden">
          {notice?.kind === "approved" && (
            <p
              ref={noticeElement}
              tabIndex={-1}
              className="fbo-label flex items-start gap-2 rounded-lg bg-success px-4 py-3 text-sm font-medium text-success-foreground"
            >
              <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {quickApprovalTexts.approved(notice.rowName)}
            </p>
          )}
          {notice?.kind === "refused" && (
            <p
              ref={noticeElement}
              tabIndex={-1}
              className="flex items-start gap-2 rounded-lg bg-warning px-4 py-3 text-sm font-medium text-warning-foreground"
            >
              <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {notice.message}
            </p>
          )}
        </div>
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
 * date). `initialState` shows a refusal from the start, for the kitchen sink.
 */
export function QuickSuggestionApproval({
  transactionId,
  index,
  rowKey,
  rowName,
  version,
  suggestion,
  className,
  initialState = initialSuggestionActionState,
}: {
  transactionId: TransactionId;
  index: number;
  rowKey: string;
  rowName: string;
  version: string;
  suggestion: PendingSuggestion;
  className?: string;
  initialState?: SuggestionActionState;
}) {
  const quick = useQuickApproval();
  const errorId = useId();
  const row: RowRef = { transactionId, index, rowKey };
  const [state, action, pending] = useActionState(
    async (previous: SuggestionActionState, formData: FormData) => {
      const result = await approveCategorySuggestionAction(suggestion.id, previous, formData);
      if (result.status === "saved") {
        quick.approved(row, rowName);
      } else if (result.status === "error" && result.refreshed === true) {
        quick.refused(row, result.message);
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
