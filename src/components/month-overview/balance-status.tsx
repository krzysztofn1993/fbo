// The anchor of the section "Salda otwarcia" of the month overview, and the
// badge of where the balance of an account comes from, which the section and
// the pool of the budget share. Kept apart from the section, so the editor of
// the budget plan, a client component, takes the badge without the section.

import { Calculator, CircleDashed, History, type LucideIcon, Pencil } from "lucide-react";

import { TermBadge } from "@/components/ui/term";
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
 * given. The trigger of the explanation of its state, never of the month.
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
    <TermBadge term={`openingBalanceStatus.${status}`} variant={variant}>
      <Icon aria-hidden="true" />
      {status === "computed" && computedFrom !== null
        ? `${name} ${computedFromMonthText(computedFrom)}`
        : name}
    </TermBadge>
  );
}
