"use client";

import { ChevronDown, ChevronUp } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

const rowClass =
  "flex items-center justify-between gap-4 rounded-lg border bg-secondary p-4 text-secondary-foreground";

type CategoryGroupProps = {
  /** The root category name, for the accessible name of the toggle. */
  name: string;
  /** The root row: the name, the kind and the marks. */
  header: ReactNode;
  /** The subcategories; without them the group has nothing to fold. */
  children?: ReactNode;
};

/**
 * A root category in the tree. Its subcategories start unfolded, as the page
 * has always shown them, and fold away with the button in the root row.
 */
export function CategoryGroup({ name, header, children }: CategoryGroupProps) {
  const [open, setOpen] = useState(true);

  if (children === undefined) {
    return <div className={rowClass}>{header}</div>;
  }

  const Icon = open ? ChevronUp : ChevronDown;
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className={rowClass}>
        {header}
        <CollapsibleTrigger asChild>
          {/* The card fill of the mockup. The outline button would stay filled
              while expanded, hiding its hover, and its muted hover is hardly
              lighter than the row, so the hover takes the accent fill. */}
          <Button
            variant="outline"
            className="bg-card hover:bg-accent aria-expanded:bg-card aria-expanded:hover:bg-accent"
          >
            <Icon aria-hidden="true" data-icon="inline-start" />
            {open ? "Zwiń" : "Rozwiń"}
            <span className="sr-only"> podkategorie: {name}</span>
          </Button>
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  );
}
