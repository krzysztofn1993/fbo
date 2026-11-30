import { Wallet } from "lucide-react";

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

/**
 * Shown before the first migration from the old version, by every page that
 * needs an account: the accounts page and the month overview (no account, so
 * no currency).
 */
export function NoAccounts() {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Wallet aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>Nie ma jeszcze żadnych kont</EmptyTitle>
        <EmptyDescription>
          Przenieś je ze starej wersji poleceniem <code>npm run legacy:migrate</code>.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
