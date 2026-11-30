import { cn } from "@/lib/utils";

import { formatDate } from "@/lib/dates/format";

/**
 * A calendar date as the user reads it ("10.03.2026"), with tabular digits,
 * in a <time> element whose `datetime` keeps the ISO value.
 */
export function DateText({ value, className }: { value: string; className?: string }) {
  return (
    <time dateTime={value} className={cn("tabular-nums whitespace-nowrap", className)}>
      {formatDate(value)}
    </time>
  );
}
