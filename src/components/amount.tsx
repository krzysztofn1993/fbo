import { cn } from "@/lib/utils";

import { formatAmount } from "@/lib/money/format";

type AmountProps = {
  amountMinor: bigint;
  currency: string;
  className?: string;
};

/**
 * An amount with tabular digits, right-aligned and never wrapped (the theme's
 * `fbo-number`). Money coming in is in the income colour and money going out
 * in the expense colour; the sign carries the same meaning, so colour is
 * never the only cue.
 */
export function Amount({ amountMinor, currency, className }: AmountProps) {
  return (
    <span
      className={cn(
        "fbo-number",
        amountMinor > 0n && "text-income",
        amountMinor < 0n && "text-expense",
        className,
      )}
    >
      {formatAmount(amountMinor, currency)}
    </span>
  );
}
