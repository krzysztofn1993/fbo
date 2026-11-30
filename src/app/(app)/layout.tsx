import { Suspense } from "react";

import { Brand } from "@/components/app-shell/brand";
import { MobileMenu } from "@/components/app-shell/mobile-menu";
import { CurrentNavLinks, NavLinks } from "@/components/app-shell/nav-links";
import { SessionUser, SessionUserSkeleton } from "@/components/app-shell/session-user";
import { Separator } from "@/components/ui/separator";

// The shell of every page after sign-in: the sections in a sidebar on wide
// screens and behind a menu button on a phone. The shell itself is static;
// the user (session) and the marking of the current section (URL) stream in
// inside their own <Suspense> boundaries.

function User() {
  return (
    <Suspense fallback={<SessionUserSkeleton />}>
      <SessionUser />
    </Suspense>
  );
}

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-full flex-1 bg-background">
      <aside className="sticky top-0 hidden h-svh w-62 shrink-0 flex-col gap-8 overflow-y-auto border-r border-sidebar-border bg-sidebar px-4 py-6 text-sidebar-foreground md:flex">
        <div className="px-3">
          <Brand />
        </div>
        <nav aria-label="Sekcje">
          <Suspense fallback={<NavLinks />}>
            <CurrentNavLinks />
          </Suspense>
        </nav>
        <div className="mt-auto flex flex-col gap-4 px-3">
          <Separator />
          <User />
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-sidebar-border bg-sidebar px-4 py-3 md:hidden">
          <Brand />
          <MobileMenu user={<User />} />
        </header>
        <main className="flex-1 px-4 py-6 md:px-8 md:py-8">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">{children}</div>
        </main>
      </div>
    </div>
  );
}
