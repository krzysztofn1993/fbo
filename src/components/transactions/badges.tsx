import {
  ArrowLeftRight,
  Check,
  CircleHelp,
  Lightbulb,
  type LucideIcon,
  MessageSquareText,
  SearchCheck,
  TriangleAlert,
} from "lucide-react";

import { Term, TermBadge } from "@/components/ui/term";
import {
  categorySuggestionSourceNames,
  categorySuggestionTexts,
  classificationStateNames,
  hasCommentName,
  possibleDuplicateName,
  scopeOverriddenName,
} from "@/i18n/pl";
import type { CategorySuggestionMark } from "@/lib/category-suggestions/queries";
import type { ClassificationState } from "@/lib/transactions/classification-state";

const stateBadges: Record<
  ClassificationState,
  { variant: "unclassified" | "needsReview" | "approved"; icon: LucideIcon }
> = {
  unclassified: { variant: "unclassified", icon: CircleHelp },
  needs_review: { variant: "needsReview", icon: SearchCheck },
  approved: { variant: "approved", icon: Check },
};

/** The classification state as a badge: its own colour, an icon and the full name. */
export function StateBadge({ state }: { state: ClassificationState }) {
  const { variant, icon: Icon } = stateBadges[state];
  return (
    <TermBadge term={`classificationState.${state}`} variant={variant}>
      <Icon aria-hidden="true" />
      {classificationStateNames[state]}
    </TermBadge>
  );
}

/** Marks a transaction that may be a duplicate of another one. */
export function PossibleDuplicateBadge() {
  return (
    <TermBadge term="possibleDuplicate" variant="warning">
      <TriangleAlert aria-hidden="true" />
      {possibleDuplicateName}
    </TermBadge>
  );
}

/** Marks a transaction whose reporting scope was set by hand in place of its account's. */
export function ScopeOverriddenBadge() {
  return (
    <TermBadge term="scopeOverridden" variant="info">
      <ArrowLeftRight aria-hidden="true" />
      {scopeOverriddenName}
    </TermBadge>
  );
}

/**
 * Marks a transaction with a comment: an icon as the trigger of its
 * explanation, named for a screen reader.
 */
export function CommentMark() {
  return (
    <Term term="hasComment" className="inline-flex shrink-0 text-muted-foreground no-underline">
      <MessageSquareText aria-hidden="true" className="size-4" />
      <span className="sr-only">{hasCommentName}</span>
    </Term>
  );
}

/**
 * Marks a transaction with a current suggestion of a category: its category
 * (and label), with where it comes from on the second line of its
 * explanation; or a conflict of rules.
 */
export function CategorySuggestionBadge({ mark }: { mark: CategorySuggestionMark }) {
  const source = categorySuggestionTexts.listSource(categorySuggestionSourceNames[mark.source]);
  return mark.status === "pending" ? (
    <TermBadge term="categorySuggestionPending" variant="info" extra={source}>
      <Lightbulb aria-hidden="true" />
      {categorySuggestionTexts.listMark(mark.categoryPath, mark.label)}
    </TermBadge>
  ) : (
    <TermBadge term="categorySuggestionConflict" variant="warning" extra={source}>
      <TriangleAlert aria-hidden="true" />
      {categorySuggestionTexts.listConflict}
    </TermBadge>
  );
}
