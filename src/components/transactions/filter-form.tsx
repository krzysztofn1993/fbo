"use client";

import { useRouter } from "next/navigation";
import type { FormEvent, ReactNode } from "react";

/**
 * The filter form of a list (the transactions, the history). A plain GET form
 * to `action`, so it works without JavaScript; with it, a submit leaves out the
 * empty fields and goes to `action` with only the filters that are set. The
 * fields stand in the order of the list's canonical address
 * (`transactionsHref`, `historyHref`), so the address is the same as that of a
 * link with these filters, unless `toHref` builds the address from the fields
 * that are set (the history, whose "Operacja" field sends an area or a kind in
 * one value). There is no `page` field: a submit always shows the first page.
 */
export function FilterForm({
  action,
  label,
  className,
  toHref,
  children,
}: {
  /** The path of the list, such as "/transactions". */
  action: string;
  /** The accessible name of the form, such as "Filtry transakcji". */
  label: string;
  className?: string;
  /** The address for the fields that are set, instead of `action` with them in form order. */
  toHref?: (params: URLSearchParams) => string;
  children: ReactNode;
}) {
  const router = useRouter();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string" && value.trim() !== "") {
        params.append(name, value.trim());
      }
    }
    if (toHref !== undefined) {
      router.push(toHref(params));
      return;
    }
    const query = params.toString();
    router.push(query === "" ? action : `${action}?${query}`);
  }

  return (
    <form
      method="get"
      action={action}
      role="search"
      aria-label={label}
      onSubmit={submit}
      className={className}
    >
      {children}
    </form>
  );
}
