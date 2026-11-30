// Who is signed in, and the sign-out button. Reads the session, so render it
// inside <Suspense> with <SessionUserSkeleton> as the fallback.

import { LogOut } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { logout } from "@/lib/auth/actions";
import { verifySession } from "@/lib/auth/dal";

export async function SessionUser() {
  const { username } = await verifySession();

  return (
    <div className="flex flex-col gap-3">
      <p className="fbo-label text-sm text-sidebar-foreground">
        Zalogowano jako {username}
      </p>
      <form action={logout}>
        <Button type="submit" variant="outline" className="w-full">
          <LogOut aria-hidden="true" data-icon="inline-start" />
          Wyloguj
        </Button>
      </form>
    </div>
  );
}

export function SessionUserSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-hidden="true">
      <Skeleton className="h-5 w-40" />
      <Skeleton className="h-11 w-full md:h-10" />
    </div>
  );
}
