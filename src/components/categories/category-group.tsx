"use client";

import { ChevronDown, ChevronUp } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

const rowClass =
  "flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border bg-secondary p-4 text-secondary-foreground";

type CategoryGroupProps = {
  /** The root category name, for the accessible name of the toggle. */
  name: string;
  /** The root row: the name, the kind and the marks. */
  header: ReactNode;
  /** The buttons of the root row before the toggle: its order and its menu. */
  actions?: ReactNode;
  /** The subcategories; without them the group has nothing to fold. */
  children?: ReactNode;
};

/**
 * A root category in the tree. Its subcategories start unfolded, as the page
 * has always shown them, and fold away with the button in the root row.
 */
export function CategoryGroup({ name, header, actions, children }: CategoryGroupProps) {
  const [open, setOpen] = useState(true);

  if (children === undefined) {
    return (
      <div className={rowClass}>
        {header}
        {actions !== undefined && <div className="ml-auto flex items-center gap-1">{actions}</div>}
      </div>
    );
  }

  const Icon = open ? ChevronUp : ChevronDown;
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className={rowClass}>
        {header}
        <div className="ml-auto flex items-center gap-1">
          {actions}
          <CollapsibleTrigger asChild>
            {/* The card fill of the mockup, also while expanded: a group starts
                unfolded, and the outline button's expanded fill is meant for an
                open menu. */}
            <Button variant="outline" className="ml-2 bg-card aria-expanded:bg-card">
              <Icon aria-hidden="true" data-icon="inline-start" />
              {open ? "Zwiń" : "Rozwiń"}
              <span className="sr-only"> podkategorie: {name}</span>
            </Button>
          </CollapsibleTrigger>
        </div>
      </div>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  );
}
