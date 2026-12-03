import { cn } from "@/lib/utils";

import { formatDateTime } from "@/lib/dates/format";

/**
 * A moment as the user reads it, its day and time in Poland ("10.03.2026
 * 14:05"), with tabular digits, in a <time> element whose `datetime` keeps
 * the ISO value in UTC.
 */
export function DateTimeText({ value, className }: { value: Date; className?: string }) {
  return (
    <time dateTime={value.toISOString()} className={cn("tabular-nums whitespace-nowrap", className)}>
      {formatDateTime(value)}
    </time>
  );
}
