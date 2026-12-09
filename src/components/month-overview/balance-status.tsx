// What the section "Salda otwarcia" of the month overview shares with the
// pool of the budget: its anchor, which both link to, and the badge of where
// the balance of an account comes from. Kept apart from the section, so the
// editor of the budget plan, a client component, takes them without the
// forms of the section.

import { Calculator, CircleDashed, History, type LucideIcon, Pencil } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { computedFromMonthText, openingBalanceStatusNames } from "@/i18n/pl";
import type { OpeningBalanceStatus } from "@/lib/balances/opening-balances";
import type { Month } from "@/lib/reporting/month";

/** The anchor of the section "Salda otwarcia" of the month overview. */
export const OPENING_BALANCES_ID = "salda-otwarcia";

const statusBadges: Record<
  OpeningBalanceStatus,
  {
    variant: "balanceMigrated" | "balanceManual" | "balanceComputed" | "balanceMissing";
    icon: LucideIcon;
  }
> = {
  migrated: { variant: "balanceMigrated", icon: History },
  manual: { variant: "balanceManual", icon: Pencil },
  computed: { variant: "balanceComputed", icon: Calculator },
  missing: { variant: "balanceMissing", icon: CircleDashed },
};

/**
 * Where the balance comes from as a badge: its own colour, an icon and the
 * full name; a computed balance adds the month it is computed from, when
 * given.
 */
export function BalanceStatusBadge({
  status,
  computedFrom = null,
}: {
  status: OpeningBalanceStatus;
  computedFrom?: Month | null;
}) {
  const { variant, icon: Icon } = statusBadges[status];
  const name = openingBalanceStatusNames[status];
  return (
    <Badge variant={variant}>
      <Icon aria-hidden="true" />
      {status === "computed" && computedFrom !== null
        ? `${name} ${computedFromMonthText(computedFrom)}`
        : name}
    </Badge>
  );
}
