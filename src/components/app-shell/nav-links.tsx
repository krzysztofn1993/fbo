"use client";

// The sections of the app, shared by the sidebar and the phone menu. The link
// of the current section is marked from the URL, so the marking needs the
// router: render <CurrentNavLinks> inside <Suspense> with <NavLinks> (no
// marking) as the fallback, because on a page with an unknown dynamic
// segment the hook suspends during prerendering.

import {
  ArrowLeftRight,
  CalendarRange,
  History,
  Landmark,
  LayoutGrid,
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
    | "/accounts"
    | "/bank-connections"
    | "/people"
    | "/categories";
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
  { segment: "accounts", href: "/accounts", label: "Konta", icon: WalletCards },
  { segment: "bank-connections", href: "/bank-connections", label: "Banki", icon: Landmark },
  { segment: "people", href: "/people", label: "Osoby", icon: Users },
  { segment: "categories", href: "/categories", label: "Kategorie", icon: Tag },
];

type NavLinksProps = {
  /** The current segment, or undefined when it is not known yet. */
  current?: string | null;
  /** Called after a link is followed, e.g. to close the phone menu. */
  onNavigate?: () => void;
};

export function NavLinks({ current, onNavigate }: NavLinksProps) {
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
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function CurrentNavLinks({ onNavigate }: Pick<NavLinksProps, "onNavigate">) {
  const segment = useSelectedLayoutSegment();
  return <NavLinks current={segment} onNavigate={onNavigate} />;
}
