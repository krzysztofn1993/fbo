"use client";

import { useRouter } from "next/navigation";
import type { FormEvent, ReactNode } from "react";

/**
 * The filter form of the transaction list. A plain GET form, so it works
 * without JavaScript; with it, a submit leaves out the empty fields and goes to
 * the list with only the filters that are set. The fields stand in the order
 * of the canonical address (`transactionsHref`), so the address is the same as
 * that of a link with these filters. There is no `page` field: a submit always
 * shows the first page.
 */
export function FilterForm({ className, children }: { className?: string; children: ReactNode }) {
  const router = useRouter();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string" && value.trim() !== "") {
        params.append(name, value.trim());
      }
    }
    const query = params.toString();
    router.push(query === "" ? "/transactions" : `/transactions?${query}`);
  }

  return (
    <form
      method="get"
      action="/transactions"
      role="search"
      aria-label="Filtry transakcji"
      onSubmit={submit}
      className={className}
    >
      {children}
    </form>
  );
}
