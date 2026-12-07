import { Skeleton } from "@/components/ui/skeleton";

/**
 * The cards of an account page while they load: the fields, and on the edit
 * page the merge and the deletion below them.
 */
export function AccountFormSkeleton({ withDelete = false }: { withDelete?: boolean }) {
  return (
    <div aria-busy="true" aria-label="Ładowanie konta" className="flex flex-col gap-6">
      <Skeleton className="h-200 w-full rounded-xl md:h-128" />
      {withDelete && (
        <>
          <Skeleton className="h-60 w-full rounded-xl md:h-40" />
          <Skeleton className="h-56 w-full rounded-xl md:h-44" />
        </>
      )}
    </div>
  );
}
