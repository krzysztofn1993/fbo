"use client";

// The phone header: the menu button opens the sections (with the badges the
// layout streams in, such as the number of open proposals) and the signed-in
// user in a sheet from the left; following a link closes it.

import { Menu } from "lucide-react";
import { type ReactNode, Suspense, useState } from "react";

import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

import { Brand } from "./brand";
import { CurrentNavLinks, NavLinks, type NavBadges } from "./nav-links";

export function MobileMenu({ user, badges }: { user: ReactNode; badges?: NavBadges }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="outline">
          <Menu aria-hidden="true" data-icon="inline-start" />
          Menu
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="overflow-y-auto bg-sidebar text-sidebar-foreground">
        <SheetHeader>
          <SheetTitle asChild>
            <div>
              <Brand />
            </div>
          </SheetTitle>
          <SheetDescription className="sr-only">Sekcje aplikacji</SheetDescription>
        </SheetHeader>
        <nav aria-label="Sekcje" className="px-4">
          <Suspense fallback={<NavLinks onNavigate={close} badges={badges} />}>
            <CurrentNavLinks onNavigate={close} badges={badges} />
          </Suspense>
        </nav>
        <div className="mt-auto flex flex-col gap-4 p-4">
          <Separator />
          {user}
        </div>
      </SheetContent>
    </Sheet>
  );
}
