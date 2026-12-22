"use client";

// The sections of the app, shared by the sidebar and the phone menu. The link
// of the current section is marked from the URL, so the marking needs the
// router: render <CurrentNavLinks> inside <Suspense> with <NavLinks> (no
// marking) as the fallback, because on a page with an unknown dynamic
// segment the hook suspends during prerendering. A section may carry a badge
// after its name (`badges`, by its address), such as the number of open
// proposals, which the layout streams in from the server.

import {
  ArrowLeftRight,
  CalendarRange,
  Hash,
  History,
  Landmark,
  LayoutGrid,
  ListChecks,
  ListFilter,
  type LucideIcon,
  MessagesSquare,
  PiggyBank,
  Repeat,
  Tag,
  Users,
  WalletCards,
} from "lucide-react";
import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

type NavItem = {
  /** The first segment below the app layout; null for the home page. */
  segment: string | null;
  href:
    | "/"
    | "/budget"
    | "/fixed-items"
    | "/annual-report"
    | "/transactions"
    | "/history"
    | "/chat"
    | "/proposals"
    | "/accounts"
    | "/bank-connections"
    | "/people"
    | "/categories"
    | "/tags"
    | "/rules";
  label: string;
  icon: LucideIcon;
};

const NAV_ITEMS: readonly NavItem[] = [
  { segment: null, href: "/", label: "Pulpit", icon: LayoutGrid },
  { segment: "budget", href: "/budget", label: "Budżet", icon: PiggyBank },
  { segment: "fixed-items", href: "/fixed-items", label: "Stałe pozycje", icon: Repeat },
  { segment: "annual-report", href: "/annual-report", label: "Raport roczny", icon: CalendarRange },
  { segment: "transactions", href: "/transactions", label: "Transakcje", icon: ArrowLeftRight },
  { segment: "history", href: "/history", label: "Historia zmian", icon: History },
  { segment: "chat", href: "/chat", label: "Czat", icon: MessagesSquare },
  { segment: "proposals", href: "/proposals", label: "Propozycje", icon: ListChecks },
  { segment: "accounts", href: "/accounts", label: "Konta", icon: WalletCards },
  { segment: "bank-connections", href: "/bank-connections", label: "Banki", icon: Landmark },
  { segment: "people", href: "/people", label: "Osoby", icon: Users },
  { segment: "categories", href: "/categories", label: "Kategorie", icon: Tag },
  { segment: "tags", href: "/tags", label: "Tagi", icon: Hash },
  { segment: "rules", href: "/rules", label: "Reguły", icon: ListFilter },
];

/** A badge after the name of a section, by the address of the section. */
export type NavBadges = Partial<Record<NavItem["href"], ReactNode>>;

type NavLinksProps = {
  /** The current segment, or undefined when it is not known yet. */
  current?: string | null;
  /** Called after a link is followed, e.g. to close the phone menu. */
  onNavigate?: () => void;
  /** A badge after the name of a section, by its address; nothing when left out. */
  badges?: NavBadges;
};

export function NavLinks({ current, onNavigate, badges }: NavLinksProps) {
  return (
    <ul className="flex flex-col gap-1">
      {NAV_ITEMS.map(({ segment, href, label, icon: Icon }) => {
        const active = current !== undefined && current === segment;
        return (
          <li key={href}>
            <Link
              href={href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex min-h-11 items-center gap-3 rounded-lg border border-transparent px-3 text-sm font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                active &&
                  "border-sidebar-primary bg-sidebar-accent text-sidebar-accent-foreground",
              )}
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              {label}
              {badges?.[href]}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function CurrentNavLinks({ onNavigate, badges }: Omit<NavLinksProps, "current">) {
  const segment = useSelectedLayoutSegment();
  return <NavLinks current={segment} onNavigate={onNavigate} badges={badges} />;
}
