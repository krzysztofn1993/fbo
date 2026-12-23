"use client";

// The tags of a transaction edited from its row of the list: the button "Tagi"
// of every row and the one side panel it opens. The panel lives in a provider
// around the rows, also over the empty state of a list, and not in the row:
// taking off the tag the list is filtered by takes the row away, and the panel
// stays open with the tags of the last answer.
//
// On closing, the focus goes to the button of the same transaction, else to
// the button at its position or the nearest earlier one, else to the box of
// the list (`useListBox` of `quick-approval.tsx`). The panel has no trigger of
// its own for that, so it moves the focus itself once its closing animation
// has ended. A panel closed before the answer of its last change gives the
// focus to a row that the answer may then take away, so the focus moves once
// more when that row leaves the list and nothing else has taken it.

import { Hash } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useListBox } from "@/components/transactions/quick-approval";
import { controlAt, focusLost, nearestControl } from "@/components/transactions/row-focus";
import { TransactionSummary } from "@/components/transactions/transaction-summary";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Term } from "@/components/ui/term";
import { quickApprovalTexts, tagTexts } from "@/i18n/pl";
import { formatDate } from "@/lib/dates/format";
import type { TransactionId } from "@/lib/ids";
import type { TagSummary } from "@/lib/tags/queries";
import type { TransactionListItem } from "@/lib/transactions/queries";

import { TransactionTagEditor } from "./transaction-tag-editor";

const POSITION = "data-row-tags-index";

/** What the panel needs of the transaction of a row. */
export type RowTagsTransaction = Pick<
  TransactionListItem,
  "id" | "description" | "bookingDate" | "accountName" | "amountMinor" | "currency" | "tags"
>;

/** The transaction the panel was opened on, and the position of its row then. */
type Opened = {
  /** With the tags its row has now, or had last once the row has left the list. */
  transaction: RowTagsTransaction;
  index: number;
  /** Tells two openings apart, so each starts a new editor. */
  sequence: number;
};

/** A row by its transaction and its position when the panel was opened on it. */
type RowPlace = { id: TransactionId; index: number };

type RowTagsContext = {
  open: (transaction: RowTagsTransaction, index: number) => void;
  /** The transaction whose panel is open, or null. */
  openId: TransactionId | null;
};

const Context = createContext<RowTagsContext | null>(null);

function useRowTags(): RowTagsContext {
  const context = useContext(Context);
  if (context === null) {
    throw new Error("A tags button of the list is outside its RowTagsProvider.");
  }
  return context;
}

/**
 * Moves the focus to the button of the row, wherever it now is among `rows`,
 * else to the one at its position or the nearest earlier one, else to the box
 * of the list.
 */
function focusRow(
  box: HTMLElement | null,
  rows: readonly TransactionId[],
  { id, index }: RowPlace,
): void {
  if (box === null) {
    return;
  }
  const position = rows.indexOf(id);
  const own = position === -1 ? null : controlAt(box, POSITION, position);
  (own ?? nearestControl(box, POSITION, index) ?? box).focus();
}

/**
 * Wraps the rows of one page of the list, or its empty state, inside
 * `QuickApprovalProvider`. `rows` are the transactions of the rows shown with
 * their tags, in order, and `allTags` every tag there is, once for the page.
 */
export function RowTagsProvider({
  rows,
  allTags,
  children,
}: {
  rows: readonly Pick<RowTagsTransaction, "id" | "tags">[];
  allTags: readonly TagSummary[];
  children: ReactNode;
}) {
  const listBox = useListBox();
  const [isOpen, setIsOpen] = useState(false);
  // Kept after closing, so the panel does not empty while it slides out.
  const [opened, setOpened] = useState<Opened | null>(null);
  const suggestionsOpen = useRef(false);
  const fieldRef = useRef<HTMLInputElement>(null);
  const rowIds = useMemo(() => rows.map(({ id }) => id), [rows]);
  const shownRows = useRef(rowIds);
  /** The row whose closed panel gave the focus back, until the row leaves. */
  const left = useRef<RowPlace | null>(null);

  // A panel opened again before the answer of its last change was opened on the
  // tags from before it, so the panel follows its row. A row that has left the
  // list gives nothing new, and the editor keeps the tags of the last answer.
  const rowNow = rows.find(({ id }) => id === opened?.transaction.id);
  if (opened !== null && rowNow !== undefined && rowNow.tags !== opened.transaction.tags) {
    setOpened({ ...opened, transaction: { ...opened.transaction, tags: rowNow.tags } });
  }

  useEffect(() => {
    shownRows.current = rowIds;
    const row = left.current;
    if (row === null || rowIds.includes(row.id)) {
      return;
    }
    left.current = null;
    if (focusLost()) {
      focusRow(listBox.current, rowIds, row);
    }
  }, [rowIds, listBox]);

  // A page left by a link is kept hidden: what it remembers of a closed panel
  // must not move the focus when it is shown again.
  useEffect(
    () => () => {
      left.current = null;
    },
    [],
  );

  const open = useCallback((transaction: RowTagsTransaction, index: number) => {
    left.current = null;
    setOpened((last) => ({ transaction, index, sequence: (last?.sequence ?? 0) + 1 }));
    setIsOpen(true);
  }, []);
  const suggestionsChanged = useCallback((next: boolean) => {
    suggestionsOpen.current = next;
  }, []);
  const openId = isOpen && opened !== null ? opened.transaction.id : null;
  const context = useMemo(() => ({ open, openId }), [open, openId]);

  return (
    <Context.Provider value={context}>
      {children}
      {opened !== null && (
        <Sheet open={isOpen} onOpenChange={setIsOpen}>
          <SheetContent
            side="right"
            className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-md"
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              fieldRef.current?.focus();
            }}
            onEscapeKeyDown={(event) => {
              // The field closes its suggestions on this Escape; the panel
              // closes on the next one.
              if (suggestionsOpen.current) {
                event.preventDefault();
              }
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              left.current = { id: opened.transaction.id, index: opened.index };
              focusRow(listBox.current, shownRows.current, left.current);
            }}
          >
            <SheetHeader className="pr-12">
              <SheetTitle>
                <Term term="tag">{tagTexts.panelTitle}</Term>
              </SheetTitle>
              <SheetDescription>{tagTexts.cardDescription}</SheetDescription>
            </SheetHeader>
            <div className="px-4 pb-4">
              <RowTagsPanel transaction={opened.transaction}>
                <TransactionTagEditor
                  key={opened.sequence}
                  transactionId={opened.transaction.id}
                  tags={opened.transaction.tags}
                  allTags={allTags}
                  fieldRef={fieldRef}
                  onOpenChange={suggestionsChanged}
                />
              </RowTagsPanel>
            </div>
          </SheetContent>
        </Sheet>
      )}
    </Context.Provider>
  );
}

/**
 * The content of the panel: which transaction it is, then the editor of its
 * tags as `children`. Apart from the sheet, so the kitchen sink can show it in
 * place.
 */
export function RowTagsPanel({
  transaction,
  children,
}: {
  transaction: RowTagsTransaction;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-5">
      <TransactionSummary transaction={transaction} />
      <div className="border-t pt-5">{children}</div>
    </div>
  );
}

/**
 * "Tagi" of a row, which opens the panel on `transaction`. `index` is the
 * position of the row on the page, by which the focus finds the button.
 */
export function RowTagsButton({
  transaction,
  index,
  className,
}: {
  transaction: RowTagsTransaction;
  index: number;
  className?: string;
}) {
  const { open, openId } = useRowTags();
  return (
    <Button
      type="button"
      variant="ghost"
      aria-haspopup="dialog"
      aria-expanded={openId === transaction.id}
      aria-label={tagTexts.rowButtonName(
        quickApprovalTexts.rowName(transaction.description, formatDate(transaction.bookingDate)),
      )}
      data-row-tags-index={index}
      className={className}
      onClick={() => open(transaction, index)}
    >
      <Hash aria-hidden="true" data-icon="inline-start" />
      {tagTexts.cardTitle}
    </Button>
  );
}
