// What the category tree says after a change of the categories (one added,
// edited, moved to another place, merged or deleted): the suggestions of the
// rules and the history were counted again, with how many are new, changed,
// conflicting and withdrawn, a link to the new ones (or to the conflicts when
// nothing is new), and, when the local model is set up, how many transactions
// were sent to it just now and how many still wait for it, now that its
// earlier answers without a category no longer hold for the new list; or that
// the run failed. The action that redirects here also leaves a short toast
// (`setRedirectNotice`), which is what a screen reader hears, so the box has
// no live role. Takes the data as props and reads nothing, so the kitchen
// sink shows its states with made-up numbers.

import { CircleCheck, TriangleAlert } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { categorySuggestionsTexts } from "@/i18n/pl";
import type { CategorySuggestionsNotice } from "@/lib/catalog/category-notice";
import { transactionsHref } from "@/lib/transactions/filters";

export function CategorySuggestionsNoticeView({
  notice,
  modelWaiting,
}: {
  notice: CategorySuggestionsNotice;
  /**
   * How many transactions wait for the local model, without those sent to it
   * just now; null when the model is not set up.
   */
  modelWaiting: number | null;
}) {
  if (notice.status === "failed") {
    return (
      <div className="flex flex-col gap-3 rounded-lg bg-warning px-4 py-3 text-sm font-medium text-warning-foreground sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-start gap-2">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {categorySuggestionsTexts.failed}
        </p>
        <Button variant="outline" asChild className="sm:shrink-0">
          <Link href="/rules">{categorySuggestionsTexts.rules}</Link>
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 rounded-lg bg-success px-4 py-3 text-sm font-medium text-success-foreground sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-2">
        <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <div className="flex flex-col gap-1">
          <p>{categorySuggestionsTexts.counted(notice)}</p>
          {notice.modelQueued > 0 && <p>{categorySuggestionsTexts.modelNow(notice.modelQueued)}</p>}
          {modelWaiting !== null && modelWaiting > 0 && (
            <p>{categorySuggestionsTexts.model(modelWaiting)}</p>
          )}
        </div>
      </div>
      {notice.created + notice.replaced > 0 ? (
        <Button variant="outline" asChild className="sm:shrink-0">
          <Link href={transactionsHref({ suggestion: "pending" })}>
            {categorySuggestionsTexts.showSuggestions}
          </Link>
        </Button>
      ) : notice.conflicts > 0 ? (
        <Button variant="outline" asChild className="sm:shrink-0">
          <Link href={transactionsHref({ suggestion: "conflict" })}>
            {categorySuggestionsTexts.showConflicts}
          </Link>
        </Button>
      ) : null}
    </div>
  );
}
