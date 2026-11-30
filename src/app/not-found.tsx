import { Brand } from "@/components/app-shell/brand";
import { NotFoundContent } from "@/components/not-found-content";

// The fallback 404 outside the app shell, for a notFound() that no segment
// below the root layout catches. The pages of the app shell end in
// src/app/(app)/not-found.tsx and unknown addresses in the catch-all route
// next to it instead. Next sends this file with
// every route, so it stays static: no session, no data.
export default function NotFound() {
  return (
    <main className="flex flex-1 justify-center px-4 py-12 md:py-16">
      <div className="flex w-full max-w-3xl flex-col gap-6">
        <Brand />
        <NotFoundContent />
      </div>
    </main>
  );
}
