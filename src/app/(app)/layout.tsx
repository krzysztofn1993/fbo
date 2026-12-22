import { Suspense } from "react";

import { Brand } from "@/components/app-shell/brand";
import { MobileMenu } from "@/components/app-shell/mobile-menu";
import { CurrentNavLinks, type NavBadges, NavLinks } from "@/components/app-shell/nav-links";
import { OpenProposalsCount } from "@/components/app-shell/open-proposals-count";
import { SessionUser, SessionUserSkeleton } from "@/components/app-shell/session-user";
import { RedirectNoticeToast } from "@/components/redirect-notice-toast";
import { Separator } from "@/components/ui/separator";

// The shell of every page after sign-in: the sections in a sidebar on wide
// screens and behind a menu button on a phone. The shell itself is static;
// the user (session), the number of open proposals (session and database),
// the marking of the current section (URL) and the toast of a save that
// ended in a redirect (its one-shot cookie) stream in inside their own
// <Suspense> boundaries.

function User() {
  return (
    <Suspense fallback={<SessionUserSkeleton />}>
      <SessionUser />
    </Suspense>
  );
}

/** The badges of the sections: the open proposals, streamed in; nothing until then. */
const NAV_BADGES: NavBadges = {
  "/proposals": (
    <Suspense fallback={null}>
      <OpenProposalsCount />
    </Suspense>
  ),
};

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-full flex-1 bg-background">
      {/* The column spans the whole page, so its background reaches the
          bottom of a long page (also in a full-page capture); the contents
          stay on screen while it scrolls. */}
      <aside className="hidden w-62 shrink-0 border-r border-sidebar-border bg-sidebar text-sidebar-foreground md:block">
        <div className="sticky top-0 flex h-svh flex-col gap-8 overflow-y-auto bg-sidebar px-4 py-6">
          <div className="px-3">
            <Brand />
          </div>
          <nav aria-label="Sekcje">
            <Suspense fallback={<NavLinks badges={NAV_BADGES} />}>
              <CurrentNavLinks badges={NAV_BADGES} />
            </Suspense>
          </nav>
          <div className="mt-auto flex flex-col gap-4 px-3">
            <Separator />
            <User />
          </div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-sidebar-border bg-sidebar px-4 py-3 md:hidden">
          <Brand />
          <MobileMenu user={<User />} badges={NAV_BADGES} />
        </header>
        {/* On a phone the bottom padding leaves the room of a toast (sonner
            lays it over the bottom edge), so the last control of a page can
            scroll out from under one that stays until it is closed. */}
        <main className="flex-1 px-4 pt-6 pb-toast-clearance md:px-8 md:pt-8 md:pb-8">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">{children}</div>
        </main>
        <Suspense fallback={null}>
          <RedirectNoticeToast />
        </Suspense>
      </div>
    </div>
  );
}
