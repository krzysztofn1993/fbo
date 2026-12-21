import type { ReactNode } from "react";

import { Label } from "@/components/ui/label";
import { Term } from "@/components/ui/term";
import type { TermKey } from "@/i18n/pl";

/**
 * One field of a selection form at the top of a report page (the month
 * overview and the annual report): the name above the control, a label tied
 * to it by `id`, which the caller gives the control too. The label sits next
 * to the control, not around it, so a term in its name (`term`), a button of
 * its own, never becomes the labelled control; a click on the rest of the
 * name still reaches the control.
 */
export function SelectionField({
  id,
  label,
  term,
  children,
}: {
  /** The ID of the control, unique on the page. */
  id: string;
  label: string;
  term?: TermKey;
  children: ReactNode;
}) {
  return (
    // The control inherits the type of the label, as when the label held it.
    <div className="flex flex-col gap-2 text-sm leading-snug font-medium">
      <Label htmlFor={id} className="leading-snug text-muted-foreground">
        {term === undefined ? label : <Term term={term}>{label}</Term>}
      </Label>
      {children}
    </div>
  );
}
