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

import { Badge } from "@/components/ui/badge";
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
    <Badge variant={variant}>
      <Icon aria-hidden="true" />
      {classificationStateNames[state]}
    </Badge>
  );
}

/** Marks a transaction that may be a duplicate of another one. */
export function PossibleDuplicateBadge() {
  return (
    <Badge variant="warning">
      <TriangleAlert aria-hidden="true" />
      {possibleDuplicateName}
    </Badge>
  );
}

/** Marks a transaction whose reporting scope was set by hand in place of its account's. */
export function ScopeOverriddenBadge() {
  return (
    <Badge variant="info">
      <ArrowLeftRight aria-hidden="true" />
      {scopeOverriddenName}
    </Badge>
  );
}

/** Marks a transaction with a comment: an icon, named for a screen reader. */
export function CommentMark() {
  return (
    <span className="inline-flex shrink-0 text-muted-foreground" title={hasCommentName}>
      <MessageSquareText aria-hidden="true" className="size-4" />
      <span className="sr-only">{hasCommentName}</span>
    </span>
  );
}

/**
 * Marks a transaction with a current suggestion of a category: its category
 * (and label) and, as the title, where it comes from; or a conflict of rules.
 */
export function CategorySuggestionBadge({ mark }: { mark: CategorySuggestionMark }) {
  const source = categorySuggestionTexts.listSource(categorySuggestionSourceNames[mark.source]);
  return mark.status === "pending" ? (
    <Badge variant="info" title={source}>
      <Lightbulb aria-hidden="true" />
      {categorySuggestionTexts.listMark(mark.categoryPath, mark.label)}
      <span className="sr-only">. {source}</span>
    </Badge>
  ) : (
    <Badge variant="warning" title={source}>
      <TriangleAlert aria-hidden="true" />
      {categorySuggestionTexts.listConflict}
    </Badge>
  );
}
