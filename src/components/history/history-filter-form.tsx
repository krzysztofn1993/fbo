"use client";

// The filter form of the history. A client component, since the address of a
// submit is built by a function: the "Operacja" field sends its area or kind
// in one value (`area:<area>`, `kind:<kind>`), which `historyFormHref` writes
// as separate `area` and `kind` in the canonical order of `historyHref`, so
// the address is the same as that of a link.

import type { ReactNode } from "react";

import { FilterForm } from "@/components/transactions/filter-form";
import { historyFormHref } from "@/lib/history/form-href";

export function HistoryFilterForm({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <FilterForm
      action="/history"
      label="Filtry historii"
      toHref={historyFormHref}
      className={className}
    >
      {children}
    </FilterForm>
  );
}
