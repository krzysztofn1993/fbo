// The accounts: a table on wide screens and labelled cards on a phone, each
// with its type, currency and reporting scope. Takes the data as props and
// reads nothing, so the kitchen sink can show it with made-up rows.

import { BriefcaseBusiness, EyeOff, Inbox, type LucideIcon, User, WalletCards } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { accountTypeNames, reportingScopeNames } from "@/i18n/pl";
import type { AccountListItem } from "@/lib/catalog/queries";

type ReportingScope = AccountListItem["reportingScope"];

const scopeBadges: Record<
  ReportingScope,
  { variant: "info" | "outline"; icon: LucideIcon; className?: string }
> = {
  personal: { variant: "info", icon: User },
  business: { variant: "info", icon: BriefcaseBusiness },
  excluded: { variant: "outline", icon: EyeOff, className: "text-muted-foreground" },
};

/**
 * The reporting scope as a badge: an icon and the full name, the reported
 * scopes in the info colour, an excluded account muted, as it counts in no
 * report.
 */
function ScopeBadge({ scope }: { scope: ReportingScope }) {
  const { variant, icon: Icon, className } = scopeBadges[scope];
  return (
    <Badge variant={variant} className={className}>
      <Icon aria-hidden="true" />
      {reportingScopeNames[scope]}
    </Badge>
  );
}

function AccountName({ name }: { name: string }) {
  return (
    <span className="flex items-center gap-2.5">
      <WalletCards aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="fbo-label font-medium text-foreground">{name}</span>
    </span>
  );
}

function AccountTable({ accounts }: { accounts: readonly AccountListItem[] }) {
  return (
    <Table className="hidden md:table">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col">Nazwa</TableHead>
          <TableHead scope="col">Typ</TableHead>
          <TableHead scope="col">Waluta</TableHead>
          <TableHead scope="col">Zakres</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {accounts.map((account) => (
          <TableRow key={account.id}>
            <TableCell className="min-w-48">
              <AccountName name={account.name} />
            </TableCell>
            <TableCell className="text-muted-foreground">
              {accountTypeNames[account.type]}
            </TableCell>
            <TableCell>{account.currency}</TableCell>
            <TableCell>
              <ScopeBadge scope={account.reportingScope} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function AccountCards({ accounts }: { accounts: readonly AccountListItem[] }) {
  return (
    <ul aria-label="Konta" className="divide-y md:hidden">
      {accounts.map((account) => (
        <li key={account.id} className="flex flex-col gap-3 px-4 py-4">
          <AccountName name={account.name} />
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">Typ</dt>
            <dd>{accountTypeNames[account.type]}</dd>
            <dt className="text-muted-foreground">Waluta</dt>
            <dd>{account.currency}</dd>
            <dt className="text-muted-foreground">Zakres</dt>
            <dd>
              <ScopeBadge scope={account.reportingScope} />
            </dd>
          </dl>
        </li>
      ))}
    </ul>
  );
}

export function AccountList({ accounts }: { accounts: readonly AccountListItem[] }) {
  return (
    <Card className="gap-0 py-0">
      <AccountTable accounts={accounts} />
      <AccountCards accounts={accounts} />
    </Card>
  );
}

/** The shape of the list while it loads, so nothing jumps when it arrives. */
export function AccountListSkeleton() {
  return (
    <Card className="gap-0 py-0" aria-busy="true" aria-label="Ładowanie kont">
      <div className="flex flex-col divide-y">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="flex items-center gap-4 px-4 py-3">
            <Skeleton className="h-5 flex-1" />
            <Skeleton className="hidden h-5 w-32 md:block" />
            <Skeleton className="h-5 w-12" />
            <Skeleton className="h-5 w-20" />
          </div>
        ))}
      </div>
    </Card>
  );
}

/** Shown before the first migration from the old version. */
export function NoAccounts() {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Inbox aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>Nie ma jeszcze żadnych kont</EmptyTitle>
        <EmptyDescription>
          Przenieś je ze starej wersji poleceniem <code>npm run legacy:migrate</code>.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
