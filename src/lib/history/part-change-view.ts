// How the history shows a decision that changed one part into one part:
// "before → after", with the amounts only when they differ. The amounts need
// the currency of the transaction, which the history takes from the
// transaction itself, so when the transaction is gone they cannot be shown and
// are only noted as changed; and when the part then reads the same before and
// after, "A → A" would hide the change, so only the part after is shown.
//
// Imports only relative `.ts` paths and uses erasable TypeScript only.

import type { PartSnapshot } from "./entries.ts";

export type OnePartChangeView = {
  /** Whether "before →" is shown; false when it would read the same as the part after. */
  showBefore: boolean;
  /**
   * The amounts: not shown when they are the same, shown with the currency,
   * or only noted as changed when the currency is not known.
   */
  amounts: "same" | "shown" | "noted";
};

/**
 * Whether two parts read the same in the history apart from their amounts:
 * the same category, label and class, and the part before approved, so it
 * carries no "(podpowiedź)".
 */
function readsSameApartFromAmount(before: PartSnapshot, after: PartSnapshot): boolean {
  return (
    before.categoryId === after.categoryId &&
    before.label === after.label &&
    before.reportingClass === after.reportingClass &&
    before.approved
  );
}

/** How the change of `before` into `after` shows, given whether the currency is known. */
export function onePartChangeView(
  before: PartSnapshot,
  after: PartSnapshot,
  currencyKnown: boolean,
): OnePartChangeView {
  const amounts =
    before.amountMinor === after.amountMinor ? "same" : currencyKnown ? "shown" : "noted";
  return {
    showBefore: amounts !== "noted" || !readsSameApartFromAmount(before, after),
    amounts,
  };
}
