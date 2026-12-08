import type { ReactNode } from "react";

import { Label } from "@/components/ui/label";

/**
 * One field of a selection form at the top of a report page (the month
 * overview and the annual report): the control with its name above it, in
 * one label so a click on the name reaches the control.
 */
export function SelectionField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Label className="flex-col items-stretch gap-2 leading-snug">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </Label>
  );
}
