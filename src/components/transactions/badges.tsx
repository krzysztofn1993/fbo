import { Check, CircleHelp, type LucideIcon, SearchCheck, TriangleAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { classificationStateNames, possibleDuplicateName } from "@/i18n/pl";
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
