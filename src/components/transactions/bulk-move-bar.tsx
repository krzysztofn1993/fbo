"use client";

// The selection of the transaction list and the bar above it that moves the
// selection to another account or changes its tags. A checkbox on every row
// chooses transactions of the page shown, "Zaznacz stronę" chooses or clears
// the whole page, and "Wszystkie z filtra (N)" chooses every transaction of
// the filters, on every page. "Przenieś na konto…" and "Tagi…" each lead to
// their confirmation page with the filters and the selection in its address;
// nothing is written before it is confirmed there. Under the filter of the
// pending suggestions (`suggestion=pending`) the bar also has "Zatwierdź
// podpowiedzi" and "Odrzuć podpowiedzi", which lead the same way to the
// confirmation of that decision.
// The selection lives in the browser only, so it starts empty on every page of
// the list and with new filters. A refresh of the same page and filters (after
// an approval from a row, which may take the row out of the filters) keeps the
// checks of the rows still shown; a row that is gone drops out
// (`pruneSelection`).
//
// The checkboxes of the rows are in the table and in the cards of a phone
// alike: both read the same selection. On a phone a card is one link to the
// details, so the checkbox sits above that link, in its own 44 px target.

import { ArrowRightLeft, Check, Hash, X } from "lucide-react";
import Link from "next/link";
import { createContext, type ReactNode, useContext, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { bulkSuggestionTexts, bulkTagsTexts } from "@/i18n/pl";
import type { TransactionId } from "@/lib/ids";
import type { TransactionFilters } from "@/lib/transactions/filters";
import {
  pruneSelection,
  type SuggestionDecision,
  transactionMoveHref,
  transactionSuggestionsHref,
  transactionTagsHref,
} from "@/lib/transactions/move-selection";

/** What is chosen: transactions of the page, or every transaction of the filters. */
export type TransactionSelectionState = readonly TransactionId[] | "filter";

type Selection = {
  /** Chosen on the page; every transaction of the page when `all` is on. */
  chosen: ReadonlySet<TransactionId>;
  /** Every transaction of the filters, on every page. */
  all: boolean;
  pageIds: readonly TransactionId[];
  filters: TransactionFilters;
  /** The number of transactions of the filters. */
  total: number;
  toggle: (id: TransactionId, checked: boolean) => void;
  togglePage: (checked: boolean) => void;
  toggleAll: () => void;
};

const SelectionContext = createContext<Selection | null>(null);

function useSelection(): Selection {
  const selection = useContext(SelectionContext);
  if (selection === null) {
    throw new Error("A checkbox of the list is outside its TransactionSelection.");
  }
  return selection;
}

/**
 * Holds the selection of one page of the list with its filters (the list keys
 * it by both). `initial` sets it, for the kitchen sink; the list starts with
 * nothing chosen.
 */
export function TransactionSelection({
  pageIds,
  filters,
  total,
  initial = [],
  children,
}: {
  pageIds: readonly TransactionId[];
  filters: TransactionFilters;
  total: number;
  initial?: TransactionSelectionState;
  children: ReactNode;
}) {
  const [all, setAll] = useState(initial === "filter");
  const [chosen, setChosen] = useState<ReadonlySet<TransactionId>>(
    () => new Set(initial === "filter" ? pageIds : initial),
  );

  // The rows may change under the same page and filters: only those shown count.
  const shown = pruneSelection(chosen, pageIds);
  const selection: Selection = {
    chosen: all ? new Set(pageIds) : shown,
    all,
    pageIds,
    filters,
    total,
    toggle: (id, checked) => {
      // Clearing one row of "every transaction of the filters" keeps the rest of the page.
      const base = all ? new Set(pageIds) : new Set(shown);
      if (checked) {
        base.add(id);
      } else {
        base.delete(id);
      }
      setAll(false);
      setChosen(base);
    },
    togglePage: (checked) => {
      setAll(false);
      setChosen(checked ? new Set(pageIds) : new Set());
    },
    toggleAll: () => {
      setChosen(all ? new Set() : new Set(pageIds));
      setAll(!all);
    },
  };
  return <SelectionContext.Provider value={selection}>{children}</SelectionContext.Provider>;
}

/**
 * The checkbox of one transaction, named by its description, in a target of
 * the button sizes. `className` places the target in its row.
 */
export function SelectTransaction({
  id,
  name,
  className,
}: {
  id: TransactionId;
  name: string;
  className?: string;
}) {
  const selection = useSelection();
  return (
    <label className={className ?? "flex size-11 shrink-0 items-center justify-center md:size-10"}>
      <Checkbox
        checked={selection.chosen.has(id)}
        onCheckedChange={(checked) => selection.toggle(id, checked === true)}
        aria-label={`Zaznacz: ${name}`}
      />
    </label>
  );
}

/** A link of the bar to a confirmation page, or a disabled button while nothing is chosen. */
function BarLink({
  href,
  icon,
  children,
}: {
  href: string | null;
  icon: ReactNode;
  children: ReactNode;
}) {
  if (href === null) {
    return (
      <Button variant="outline" disabled>
        {icon}
        {children}
      </Button>
    );
  }
  return (
    <Button variant="outline" asChild>
      <Link href={href}>
        {icon}
        {children}
      </Link>
    </Button>
  );
}

/**
 * The bar above the list: the page checkbox, the count, every transaction of
 * the filters, the move, the change of tags, and under the filter of the pending suggestions the
 * decisions about them.
 */
export function BulkMoveBar() {
  const selection = useSelection();
  const pageCheckbox = useId();
  const chosenOnPage = selection.pageIds.filter((id) => selection.chosen.has(id)).length;
  const pageState =
    chosenOnPage === 0
      ? false
      : chosenOnPage === selection.pageIds.length
        ? true
        : ("indeterminate" as const);
  const count = selection.all ? selection.total : selection.chosen.size;
  const chosen = selection.all ? ("filter" as const) : { ids: [...selection.chosen] };
  const href = count === 0 ? null : transactionMoveHref(selection.filters, chosen);
  const tagsHref = count === 0 ? null : transactionTagsHref(selection.filters, chosen);
  const suggestionHref = (decision: SuggestionDecision) =>
    count === 0 ? null : transactionSuggestionsHref(selection.filters, chosen, decision);

  return (
    <div
      role="group"
      aria-label="Zaznaczone transakcje"
      className="flex flex-col gap-3 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-center gap-1">
        {/* One label: the box in a touch-target square, then its text. */}
        <Label htmlFor={pageCheckbox} className="-ml-3 gap-1">
          <span className="flex size-11 shrink-0 items-center justify-center md:size-10">
            <Checkbox
              id={pageCheckbox}
              checked={pageState}
              onCheckedChange={(checked) => selection.togglePage(checked === true)}
            />
          </span>
          Zaznacz stronę
        </Label>
        <p aria-live="polite" className="ml-3 text-sm text-muted-foreground tabular-nums">
          {selection.all
            ? `Zaznaczono wszystkie z filtra: ${selection.total}`
            : `Zaznaczone: ${selection.chosen.size}`}
        </p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:justify-end">
        <Button
          variant={selection.all ? "secondary" : "outline"}
          aria-pressed={selection.all}
          onClick={selection.toggleAll}
        >
          {selection.all && <Check aria-hidden="true" data-icon="inline-start" />}
          Wszystkie z filtra ({selection.total})
        </Button>
        {href === null ? (
          <Button disabled>
            <ArrowRightLeft aria-hidden="true" data-icon="inline-start" />
            Przenieś na konto…
          </Button>
        ) : (
          <Button asChild>
            <Link href={href}>
              <ArrowRightLeft aria-hidden="true" data-icon="inline-start" />
              Przenieś na konto…
            </Link>
          </Button>
        )}
        <BarLink href={tagsHref} icon={<Hash aria-hidden="true" data-icon="inline-start" />}>
          {bulkTagsTexts.link}
        </BarLink>
        {selection.filters.suggestion === "pending" && (
          <>
            <BarLink
              href={suggestionHref("approve")}
              icon={<Check aria-hidden="true" data-icon="inline-start" />}
            >
              {bulkSuggestionTexts.approveLink}
            </BarLink>
            <BarLink
              href={suggestionHref("reject")}
              icon={<X aria-hidden="true" data-icon="inline-start" />}
            >
              {bulkSuggestionTexts.rejectLink}
            </BarLink>
          </>
        )}
      </div>
    </div>
  );
}
