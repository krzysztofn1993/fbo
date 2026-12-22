// The details of one transaction: a summary card with its person, the name of
// the other party when there is one, its comment and the source trace of a
// migrated transaction, or of one downloaded from a bank, folded under
// "Szczegóły techniczne", its parts (a table on wide screens, labelled rows on a phone),
// the occurrence of a fixed item it paid (a slot filled by the page with the
// card "Stała pozycja"), its tags and its settings (slots filled by the page
// with the card "Tagi" and the form) and the transactions it may duplicate.
// Takes the data as props and reads nothing, so the kitchen sink can show it
// with made-up data. The parts card holds the approval of the classification
// (S-05) in a slot below the parts, filled by the page with the form and by
// the kitchen sink with its preview; split editing (S-06) belongs to that card
// too, not to a new page. The summary has no header for them. The header of
// the parts card links to the history of the transaction and, when its latest
// classification decision came from an applied proposal of the chat, says so
// with the day of that decision and a link to the proposal. An approved
// transaction with one part and a description also links to the form of a
// rule filled from it ("Zapamiętaj jako regułę", `canRememberAsRule`).

import {
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  History,
  ListChecks,
  ListTree,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, useId } from "react";

import { cn } from "@/lib/utils";

import { Amount } from "@/components/amount";
import { DateText } from "@/components/date-text";
import { DateTimeText } from "@/components/date-time-text";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Term } from "@/components/ui/term";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  BANK_SOURCE_DELETED_PREFIX,
  BANK_SOURCE_NAME,
  bankConnectionStatusNames,
  COUNTERPARTY_FIELD_NAME,
  bankProviderName,
  bankSourceTraceFieldNames,
  LEGACY_TRACE_EMPTY,
  legacySourceKindNames,
  possibleDuplicateName,
  proposalTexts,
  reportingClassNames,
  ruleFromTransactionTexts,
  reportingScopeNames,
  sourceTraceFieldNames,
  transactionDetailsTexts,
  transactionOriginNames,
} from "@/i18n/pl";
import type { ChatApproval } from "@/lib/chat/proposal-queries";
import { dayInWarsaw } from "@/lib/dates/day";
import { historyHref } from "@/lib/history/filters";
import { transactionDetailsHref, type TransactionFilters } from "@/lib/transactions/filters";
import {
  type BankSourceTrace,
  canRememberAsRule,
  type PartCategory,
  type PossibleDuplicate,
  type SourceTrace,
  type TransactionDetails,
  type TransactionPartDetails,
} from "@/lib/transactions/queries";

import { PossibleDuplicateBadge, StateBadge } from "./badges";

function categoryPath({ categoryName, parentCategoryName }: PartCategory): string {
  return parentCategoryName === null ? categoryName : `${parentCategoryName} / ${categoryName}`;
}

/**
 * Where a transaction comes from: added by hand, downloaded from a bank, or
 * for one moved over from the old version, the kind of its source there.
 */
function sourceName(
  transaction: Pick<TransactionDetails, "origin" | "sourceKind">,
): string {
  switch (transaction.origin) {
    case "manual":
      return transactionOriginNames.manual;
    case "bank":
      return BANK_SOURCE_NAME;
    case "legacy_migration":
      return transaction.sourceKind === null ? "—" : legacySourceKindNames[transaction.sourceKind];
  }
}

/** One name and value of a details list, the name above the value. */
function Field({
  name,
  className,
  children,
}: {
  name: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <dt className="text-sm text-muted-foreground">{name}</dt>
      <dd className="kn-label">{children}</dd>
    </div>
  );
}

/** Null for an empty or blank text, so a field without content is left out. */
function nonBlank(text: string | null): string | null {
  return text === null || text.trim() === "" ? null : text;
}

/** The fields of the trace that have a value, in the order shown. */
function traceFields(trace: SourceTrace): { name: string; value: ReactNode }[] {
  const importer = [trace.importerType, trace.importerVersion]
    .map(nonBlank)
    .filter((part) => part !== null)
    .join(" ");
  const fields: [keyof typeof sourceTraceFieldNames, ReactNode][] = [
    ["sourceFileName", nonBlank(trace.sourceFileName)],
    ["sourceSheet", nonBlank(trace.sourceSheet)],
    ["sourceCell", nonBlank(trace.sourceCell)],
    ["sourceRecordIndex", trace.sourceRecordIndex],
    ["rawSourceValue", nonBlank(trace.rawSourceValue)],
    ["importerType", importer === "" ? null : importer],
    ["bankName", nonBlank(trace.bankName)],
    ["bankProvider", nonBlank(trace.bankProvider)],
    ["bankCountry", nonBlank(trace.bankCountry)],
    [
      "bankSyncStartedAt",
      trace.bankSyncStartedAt === null ? null : (
        <DateText value={dayInWarsaw(trace.bankSyncStartedAt)} />
      ),
    ],
  ];
  return fields
    .filter(([, value]) => value !== null)
    .map(([key, value]) => ({ name: sourceTraceFieldNames[key], value }));
}

/**
 * The fields of the trace of a transaction downloaded from a bank by this
 * version. A deleted connection says so after the name of its bank, with the
 * day it was deleted ("bank 1 (usunięte 08.12.2026)"); any other one has its
 * state.
 */
function bankTraceFields(trace: BankSourceTrace): { name: string; value: ReactNode }[] {
  const names = bankSourceTraceFieldNames;
  const deletedAt = trace.connectionStatus === "deleted" ? trace.connectionDeletedAt : null;
  return [
    {
      name: names.origin,
      value: <Term term="transactionOrigin.bank">{transactionOriginNames.bank}</Term>,
    },
    {
      name: names.bankName,
      value:
        deletedAt === null ? (
          trace.bankName
        ) : (
          <span data-testid="bank-source-deleted">
            {trace.bankName} ({BANK_SOURCE_DELETED_PREFIX}{" "}
            <DateText value={dayInWarsaw(deletedAt)} />)
          </span>
        ),
    },
    { name: names.provider, value: bankProviderName(trace.provider) },
    { name: names.bankCountry, value: trace.bankCountry },
    { name: names.firstSyncedAt, value: <DateTimeText value={trace.firstSyncedAt} /> },
    ...(deletedAt === null
      ? [
          {
            name: names.connectionStatus,
            value: bankConnectionStatusNames[trace.connectionStatus],
          },
        ]
      : []),
  ];
}

/**
 * Where a transaction can be found in its source, folded away by default: it
 * is for tracing a transaction back, not for everyday reading. A migrated
 * transaction whose trace has no field says that the old version kept none.
 */
function SourceTraceSection({
  fields,
  open,
}: {
  fields: { name: string; value: ReactNode }[];
  open: boolean;
}) {
  const headingId = useId();
  return (
    <Collapsible defaultOpen={open} className="flex flex-col gap-4">
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost" className="self-start px-2">
          {/* Swapped, not rotated: a rotation caught mid-way shows a corner. */}
          <ChevronDown
            aria-hidden="true"
            data-icon="inline-start"
            className="group-data-[state=open]/button:hidden"
          />
          <ChevronUp
            aria-hidden="true"
            data-icon="inline-start"
            className="hidden group-data-[state=open]/button:block"
          />
          Szczegóły techniczne
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-4">
        <h2 id={headingId} className="font-heading text-base font-medium">
          <Term term="sourceTrace">{transactionDetailsTexts.sourceTrace}</Term>
        </h2>
        {fields.length === 0 ? (
          <p className="text-sm text-muted-foreground">{LEGACY_TRACE_EMPTY}</p>
        ) : (
          <dl aria-labelledby={headingId} className="grid grid-cols-1 gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
            {fields.map((field) => (
              <Field key={field.name} name={field.name}>
                {field.value}
              </Field>
            ))}
          </dl>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

function Summary({
  transaction,
  sourceTraceOpen,
}: {
  transaction: TransactionDetails;
  sourceTraceOpen: boolean;
}) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-5">
        {/* What the transaction is: description and amount, with its state at the right
            from lg. Below lg the state goes under the amount: next to the sidebar a
            tablet has too little width, and the badges squeezed the description. */}
        <dl className="grid gap-x-8 gap-y-4 lg:grid-cols-[minmax(0,1fr)_auto]">
          <Field name="Opis">
            <span
              className={cn(
                "text-lg font-medium",
                transaction.description === null && "text-muted-foreground",
              )}
            >
              {transaction.description ?? "Bez opisu"}
            </span>
          </Field>
          <Field name="Kwota">
            <Amount
              amountMinor={transaction.amountMinor}
              currency={transaction.currency}
              className="text-2xl font-medium md:text-3xl"
            />
          </Field>
          <Field name="Stan" className="lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:items-end">
            <span className="flex flex-wrap gap-2 lg:justify-end">
              <StateBadge state={transaction.state} />
              {transaction.possibleDuplicates.length > 0 && <PossibleDuplicateBadge />}
            </span>
          </Field>
        </dl>
        <Separator />
        {/* Where it comes from. */}
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm lg:grid-cols-3">
          <Field name="Data księgowania">
            <DateText value={transaction.bookingDate} />
          </Field>
          <Field name="Data operacji">
            {transaction.operationDate === null ? (
              "—"
            ) : (
              <DateText value={transaction.operationDate} />
            )}
          </Field>
          <Field name="Konto">
            {transaction.accountName}{" "}
            <span className="text-muted-foreground">
              ({reportingScopeNames[transaction.accountReportingScope]})
            </span>
          </Field>
          {transaction.reportingScopeOverride !== null && (
            <Field
              name={
                <Term term="reportingScopeField">{transactionDetailsTexts.scopeField}</Term>
              }
            >
              {reportingScopeNames[transaction.reportingScopeOverride]}
            </Field>
          )}
          <Field name="Osoba">
            {transaction.personName}{" "}
            <span className="text-muted-foreground">
              (
              {transaction.personOverrideId === null ? (
                transactionDetailsTexts.personFromAccount
              ) : (
                <Term term="personOverridden">{transactionDetailsTexts.personOverridden}</Term>
              )}
              )
            </span>
          </Field>
          <Field name="Źródło">
            <Term term={`transactionOrigin.${transaction.origin}`}>{sourceName(transaction)}</Term>
          </Field>
          {nonBlank(transaction.counterpartyName) !== null && (
            <Field name={COUNTERPARTY_FIELD_NAME}>
              <span className="break-words">{transaction.counterpartyName}</span>
            </Field>
          )}
          {transaction.comment !== null && (
            <Field name="Komentarz" className="col-span-full">
              <span className="break-words whitespace-pre-line">{transaction.comment}</span>
            </Field>
          )}
        </dl>
        {transaction.bankSource !== null ? (
          <SourceTraceSection
            fields={bankTraceFields(transaction.bankSource)}
            open={sourceTraceOpen}
          />
        ) : (
          transaction.origin === "legacy_migration" &&
          transaction.sourceTrace !== null && (
            <SourceTraceSection
              fields={traceFields(transaction.sourceTrace)}
              open={sourceTraceOpen}
            />
          )
        )}
      </CardContent>
    </Card>
  );
}

function ApprovedText({ approved }: { approved: boolean }) {
  return approved ? <>tak</> : <span className="text-muted-foreground">nie</span>;
}

function PartsTable({ parts, currency }: { parts: readonly TransactionPartDetails[]; currency: string }) {
  // Hidden by a wrapper, not on the table: Table renders a scroll container,
  // which would stay in the card on a phone and add a second card gap.
  // Category and label wrap between words only, as on the transaction list; the
  // category keeps a minimum width, and a narrow tablet scrolls the table.
  return (
    <div className="hidden md:block">
      <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col" className="pl-5">
            Kategoria
          </TableHead>
          <TableHead scope="col" className="text-right">
            Kwota
          </TableHead>
          <TableHead scope="col">Etykieta</TableHead>
          <TableHead scope="col">Klasa</TableHead>
          <TableHead scope="col" className="pr-5">
            Zatwierdzona
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {parts.map((part) => (
          <TableRow key={part.id}>
            <TableCell className="min-w-48 pl-5">{categoryPath(part)}</TableCell>
            <TableCell className="text-right">
              <Amount amountMinor={part.amountMinor} currency={currency} />
            </TableCell>
            <TableCell>{part.label ?? "—"}</TableCell>
            <TableCell>{reportingClassNames[part.reportingClass]}</TableCell>
            <TableCell className="pr-5">
              <ApprovedText approved={part.approved} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
      </Table>
    </div>
  );
}

function PartRows({ parts, currency }: { parts: readonly TransactionPartDetails[]; currency: string }) {
  return (
    <ul className="divide-y border-t md:hidden">
      {parts.map((part) => (
        <li key={part.id} className="flex flex-col gap-3 px-5 py-4">
          <div className="flex items-baseline justify-between gap-4">
            <span className="kn-label font-medium">{categoryPath(part)}</span>
            <Amount amountMinor={part.amountMinor} currency={currency} />
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">Etykieta</dt>
            <dd className="kn-label">{part.label ?? "—"}</dd>
            <dt className="text-muted-foreground">Klasa</dt>
            <dd>{reportingClassNames[part.reportingClass]}</dd>
            <dt className="text-muted-foreground">Zatwierdzona</dt>
            <dd>
              <ApprovedText approved={part.approved} />
            </dd>
          </dl>
        </li>
      ))}
    </ul>
  );
}

/** The latest classification decision came from an applied proposal of the chat. */
function ChatApprovalMarker({ approval }: { approval: ChatApproval }) {
  return (
    <CardDescription className="flex flex-wrap items-center gap-x-2">
      <ListChecks aria-hidden="true" className="size-4 shrink-0" />
      <Term term="approvedFromProposal">{proposalTexts.chatApproved}</Term>
      <DateText value={dayInWarsaw(approval.decidedAt)} />
      <Link
        href={`/proposals/${approval.proposalId}`}
        className="inline-flex min-h-11 items-center font-medium text-foreground underline-offset-4 hover:text-primary hover:underline md:min-h-10"
      >
        {proposalTexts.chatApprovedLink}
      </Link>
    </CardDescription>
  );
}

const headerLinkClassName =
  "inline-flex min-h-11 items-center gap-2 text-sm font-medium text-foreground underline-offset-4 hover:text-primary hover:underline md:min-h-10";

function Parts({
  transaction,
  classification,
  categorySuggestion,
  chatApproval,
}: {
  transaction: TransactionDetails;
  classification: ReactNode;
  categorySuggestion: ReactNode;
  chatApproval: ChatApproval | null;
}) {
  const { parts, currency } = transaction;
  const headingId = useId();
  const hasSlot = classification !== undefined && classification !== null;
  // The parts reach the bottom of the card unless the slot follows them.
  return (
    <Card
      role="region"
      aria-labelledby={headingId}
      className={cn(parts.length > 0 && !hasSlot && "pb-0")}
    >
      <CardHeader>
        <CardTitle>
          <h2 id={headingId}>
            <Term term="parts">{transactionDetailsTexts.parts}</Term>
          </h2>
        </CardTitle>
        {/* Always there: a transaction without entries leads to its empty history. */}
        <CardAction className="flex flex-wrap justify-end gap-x-6">
          <Link href={historyHref({ transactionId: transaction.id })} className={headerLinkClassName}>
            <History aria-hidden="true" className="size-4 shrink-0" />
            Historia tej transakcji
          </Link>
          {canRememberAsRule(transaction) && (
            <Link href={`/rules/new?from=${transaction.id}`} className={headerLinkClassName}>
              <BookmarkPlus aria-hidden="true" className="size-4 shrink-0" />
              {ruleFromTransactionTexts.link}
            </Link>
          )}
        </CardAction>
        {chatApproval !== null && <ChatApprovalMarker approval={chatApproval} />}
      </CardHeader>
      {parts.length === 0 ? (
        <CardContent>
          <Empty className="border p-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ListTree aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>Transakcja nie ma części.</EmptyTitle>
              <EmptyDescription>Nie jest jeszcze przypisana do żadnej kategorii.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </CardContent>
      ) : (
        <>
          <PartsTable parts={parts} currency={currency} />
          <PartRows parts={parts} currency={currency} />
        </>
      )}
      {/* Outside the branch above, in the same place with and without parts: the
          first part written must not mount the approval form anew, which would
          lose its message. */}
      {hasSlot && (
        <>
          <Separator />
          <CardContent>
            {categorySuggestion === undefined ? (
              classification
            ) : (
              <div className="flex flex-col gap-6">
                {categorySuggestion}
                {classification}
              </div>
            )}
          </CardContent>
        </>
      )}
    </Card>
  );
}

function Duplicate({
  other,
  returnFilters,
}: {
  other: PossibleDuplicate;
  returnFilters: TransactionFilters;
}) {
  return (
    <li className="relative flex items-center gap-4 px-5 py-4 hover:bg-muted/50">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {/* Stretched over the row, so the whole row is one target. */}
        <Link
          href={transactionDetailsHref(other.id, returnFilters)}
          className="kn-label w-fit font-medium text-foreground underline-offset-4 after:absolute after:inset-0 hover:text-primary hover:underline"
        >
          {other.description ?? "Bez opisu"}
        </Link>
        <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <DateText value={other.bookingDate} />
          <Amount amountMinor={other.amountMinor} currency={other.currency} />
          <span>{sourceName(other)}</span>
        </p>
      </div>
      {/* The cue that the row opens something, also on a phone, which has no hover. */}
      <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
    </li>
  );
}

function Duplicates({
  duplicates,
  returnFilters,
}: {
  duplicates: readonly PossibleDuplicate[];
  returnFilters: TransactionFilters;
}) {
  const headingId = useId();
  return (
    <Card role="region" aria-labelledby={headingId} className="pb-0">
      <CardHeader>
        <CardTitle>
          <h2 id={headingId}>{possibleDuplicateName}</h2>
        </CardTitle>
        <CardDescription>
          {duplicates.length === 1
            ? "Ta sama operacja mogła zostać zapisana drugi raz. Porównaj ją z transakcją poniżej."
            : "Ta sama operacja mogła zostać zapisana więcej niż raz. Porównaj ją z transakcjami poniżej."}
        </CardDescription>
      </CardHeader>
      <ul className="divide-y border-t">
        {duplicates.map((other) => (
          <Duplicate key={other.id} other={other} returnFilters={returnFilters} />
        ))}
      </ul>
    </Card>
  );
}

export function TransactionDetailsView({
  transaction,
  sourceTraceOpen = false,
  classification,
  categorySuggestion,
  fixedPlan,
  tags,
  settings,
  deletion,
  chatApproval = null,
  returnFilters = {},
}: {
  transaction: TransactionDetails;
  /** Whether the source trace starts unfolded; folded by default. */
  sourceTraceOpen?: boolean;
  /** The approval of the classification, below the parts in their card. */
  classification?: ReactNode;
  /** The current suggestion of a category, above the approval in the card of the parts. */
  categorySuggestion?: ReactNode;
  /** The occurrence of a fixed item it paid, a card after the parts. */
  fixedPlan?: ReactNode;
  /** The tags of the transaction, a card before its settings. */
  tags?: ReactNode;
  /** The settings of the transaction (person, scope, comment), a card after the parts. */
  settings?: ReactNode;
  /** The deletion of a transaction added by hand, a card after its settings. */
  deletion?: ReactNode;
  /** The applied proposal of the chat its latest classification decision came from, if any. */
  chatApproval?: ChatApproval | null;
  /**
   * The filters of the list the transaction was opened from. The links to its
   * possible duplicates carry them, without the page (a duplicate may be on
   * another one), so their pages still lead back to that list.
   */
  returnFilters?: TransactionFilters;
}) {
  return (
    <div className="flex flex-col gap-6">
      <Summary transaction={transaction} sourceTraceOpen={sourceTraceOpen} />
      <Parts
        transaction={transaction}
        classification={classification}
        categorySuggestion={categorySuggestion}
        chatApproval={chatApproval}
      />
      {fixedPlan}
      {tags}
      {settings}
      {deletion}
      {transaction.possibleDuplicates.length > 0 && (
        <Duplicates duplicates={transaction.possibleDuplicates} returnFilters={returnFilters} />
      )}
    </div>
  );
}

/** The shape of the details while they load, so nothing jumps when they arrive. */
export function TransactionDetailsSkeleton() {
  return (
    <div
      role="status"
      className="flex flex-col gap-6"
      aria-busy="true"
      aria-label="Ładowanie szczegółów transakcji"
    >
      <Card>
        <CardContent className="flex flex-col gap-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:justify-between">
            <div className="flex flex-col gap-3">
              <Skeleton className="h-4 w-12" />
              <Skeleton className="h-6 w-64" />
              <Skeleton className="h-4 w-12" />
              <Skeleton className="h-9 w-40" />
            </div>
            <Skeleton className="h-6 w-32" />
          </div>
          <Separator />
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-3">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="flex flex-col gap-1.5">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-5 w-36" />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <Skeleton className="h-6 w-20" />
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-full" />
        </CardContent>
      </Card>
    </div>
  );
}
