// The page of banks without its form: the connections with their state, the
// day their consent ends (with a warning `CONSENT_WARNING_DAYS` before the
// end, and "Połącz ponownie" then and once a new sign-in is needed), the last
// download, the last error and the next automatic download, the empty state, the states
// of a missing configuration of the intermediary and of a list of banks that
// could not be read, the message of a return from a bank that did not end in
// a connection, and the skeleton. Takes the data and the current moment
// (`now`) as props and reads nothing, so the kitchen sink shows each state
// with made-up rows and a fixed moment.

import {
  CalendarClock,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  Landmark,
  TriangleAlert,
  Unplug,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { RefreshButton } from "@/components/banking/refresh-button";
import { DateText } from "@/components/date-text";
import { DateTimeText } from "@/components/date-time-text";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Term, TermBadge } from "@/components/ui/term";
import {
  bankAccountsSummaryText,
  bankConnectionListTexts,
  bankConsentTexts,
  bankConnectionStatusNames,
  bankDeletedConnectionsTexts,
  bankHeldOnDeletedText,
  bankSyncErrorNames,
  consentExpiredName,
} from "@/i18n/pl";
import { type AuthorizationError, authorizationErrorMessages } from "@/lib/banking/action-state";
import { consentAttention } from "@/lib/banking/attention";
import type {
  BankConnectionDetails,
  BankConnectionListItem,
  DeletedBankConnectionItem,
} from "@/lib/banking/queries";
import { syncErrorKind } from "@/lib/banking/sync-error";
import { dayInWarsaw } from "@/lib/dates/day";

/** The address of the page of a connection. */
export function bankConnectionHref(id: BankConnectionListItem["id"]): string {
  return `/bank-connections/${id}`;
}

type ConnectionState = Pick<BankConnectionListItem, "status" | "consentValidUntil">;

/**
 * The state of a connection as a badge; an active one whose consent ended
 * needs a new sign-in, and a deleted one needs nothing.
 */
export function ConnectionStatusBadge({
  connection,
  now,
}: {
  connection: ConnectionState;
  now: Date;
}) {
  const expired = connection.consentValidUntil.getTime() <= now.getTime();
  if (connection.status === "deleted") {
    return (
      <TermBadge term="bankConnectionStatus.deleted" variant="outline">
        <Unplug aria-hidden="true" />
        {bankConnectionStatusNames.deleted}
      </TermBadge>
    );
  }
  if (connection.status === "active" && !expired) {
    return (
      <TermBadge term="bankConnectionStatus.active" variant="approved">
        <CircleCheck aria-hidden="true" />
        {bankConnectionStatusNames.active}
      </TermBadge>
    );
  }
  if (connection.status === "active") {
    return (
      <TermBadge term="consentExpired" variant="warning">
        <TriangleAlert aria-hidden="true" />
        {consentExpiredName}
      </TermBadge>
    );
  }
  return (
    <TermBadge term={`bankConnectionStatus.${connection.status}`} variant="warning">
      <TriangleAlert aria-hidden="true" />
      {bankConnectionStatusNames[connection.status]}
    </TermBadge>
  );
}

/**
 * The day the consent of a connection ends and its last download, as terms,
 * the day a deleted one was deleted, and after them `children`, more terms.
 */
export function ConnectionDates({
  connection,
  children,
}: {
  connection: Pick<BankConnectionDetails, "consentValidUntil" | "lastSuccessfulSyncAt"> &
    Partial<Pick<BankConnectionDetails, "deletedAt">>;
  /** More `<dt>`/`<dd>` pairs. */
  children?: ReactNode;
}) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      {connection.deletedAt != null && (
        <>
          <dt className="text-muted-foreground">{bankDeletedConnectionsTexts.deletedOn}</dt>
          <dd data-testid="connection-deleted-at">
            <DateText value={dayInWarsaw(connection.deletedAt)} />
          </dd>
        </>
      )}
      <dt className="text-muted-foreground">
        <Term term="consentValidUntil">{bankConnectionListTexts.consentValidUntil}</Term>
      </dt>
      <dd data-testid="consent-valid-until">
        <DateText value={dayInWarsaw(connection.consentValidUntil)} />
      </dd>
      <dt className="text-muted-foreground">Ostatnie pobranie</dt>
      <dd data-testid="last-successful-sync">
        {connection.lastSuccessfulSyncAt === null ? (
          <span className="text-muted-foreground">Jeszcze nie pobierano</span>
        ) : (
          <DateTimeText value={connection.lastSuccessfulSyncAt} />
        )}
      </dd>
      {children}
    </dl>
  );
}

/**
 * The last error of a connection in words, without its code, and when it
 * downloads next by itself: only an active connection does.
 */
export function ConnectionSyncState({
  connection,
}: {
  connection: Pick<BankConnectionListItem, "lastErrorCode" | "nextSyncAt">;
}) {
  return (
    <>
      {connection.lastErrorCode !== null && (
        <>
          <dt className="text-muted-foreground">{bankConnectionListTexts.lastError}</dt>
          <dd data-testid="last-sync-error">
            {bankSyncErrorNames[syncErrorKind(connection.lastErrorCode)]}
          </dd>
        </>
      )}
      {connection.nextSyncAt !== null && (
        <>
          <dt className="text-muted-foreground">
            <Term term="nextAutoSync">{bankConnectionListTexts.nextSync}</Term>
          </dt>
          <dd data-testid="next-sync-at">
            <DateTimeText value={connection.nextSyncAt} />
          </dd>
        </>
      )}
    </>
  );
}

/**
 * What the consent of a connection needs at `now` (`consentAttention`): the
 * day it ends with "połącz ponownie" when it ends within
 * `CONSENT_WARNING_DAYS`, or why a new sign-in is needed once it is; and
 * under it "Połącz ponownie" from `reconnectForm`. Nothing for a consent far
 * from its end.
 */
export function ConsentAttention({
  connection,
  now,
  reconnectForm,
}: {
  connection: Pick<BankConnectionListItem, "status" | "consentValidUntil">;
  now: Date;
  reconnectForm?: ReactNode;
}) {
  const attention = consentAttention(connection, now);
  if (attention === null) {
    return null;
  }
  const texts = bankConsentTexts;
  return (
    <div className="flex flex-col gap-3" data-testid="consent-attention">
      {attention === "expiring" ? (
        <p
          data-testid="consent-warning"
          className="flex items-start gap-2 rounded-lg bg-warning px-4 py-3 text-sm font-medium text-warning-foreground"
        >
          <CalendarClock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>
            {texts.expiringBefore} <DateText value={dayInWarsaw(connection.consentValidUntil)} />{" "}
            {texts.expiringAfter}
          </span>
        </p>
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="reconnect-required">
          {texts.reconnectDescription}
        </p>
      )}
      {reconnectForm}
    </div>
  );
}

/**
 * The connections that are not deleted, one card each with a link to its
 * page, and under it "Połącz ponownie" from `reconnectForm` for one whose
 * consent ends soon or ended, and "Pobierz teraz" from `syncForm` for an
 * active one (the page gives the forms that act, the kitchen sink ones that
 * never submit).
 */
export function BankConnectionList({
  connections,
  now,
  syncForm,
  reconnectForm,
}: {
  connections: readonly BankConnectionListItem[];
  now: Date;
  syncForm?: (connection: BankConnectionListItem) => ReactNode;
  reconnectForm?: (connection: BankConnectionListItem) => ReactNode;
}) {
  return (
    <ul className="grid gap-4 lg:grid-cols-2">
      {connections.map((connection) => (
        <li key={connection.id}>
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center gap-3">
              <Landmark aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
              <CardTitle className="fbo-label font-heading text-base">
                {connection.aspspName}
              </CardTitle>
              <ConnectionStatusBadge connection={connection} now={now} />
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <ConnectionDates connection={connection}>
                <ConnectionSyncState connection={connection} />
              </ConnectionDates>
              <ConsentAttention
                connection={connection}
                now={now}
                reconnectForm={reconnectForm?.(connection)}
              />
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-muted-foreground">
                  {bankAccountsSummaryText(connection.accounts, connection.unassignedAccounts)}
                  {connection.heldRecords > 0 && (
                    <> · {bankHeldOnDeletedText(connection.heldRecords)}</>
                  )}
                </p>
                <Button asChild variant="outline" className="w-full sm:w-auto">
                  <Link
                    href={bankConnectionHref(connection.id)}
                    aria-label={`Konta banku: ${connection.aspspName}`}
                  >
                    Konta banku
                    <ChevronRight aria-hidden="true" data-icon="inline-end" />
                  </Link>
                </Button>
              </div>
              {connection.status === "active" && syncForm?.(connection)}
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  );
}

/**
 * The deleted connections, folded by default under "Usunięte": the bank, the
 * day it was deleted, how many of its transactions still wait for a decision,
 * and a link to its page, where they are decided.
 */
export function DeletedBankConnections({
  connections,
  open = false,
}: {
  connections: readonly DeletedBankConnectionItem[];
  /** Unfolded, for the kitchen sink. */
  open?: boolean;
}) {
  const texts = bankDeletedConnectionsTexts;
  return (
    <Collapsible defaultOpen={open} className="flex flex-col gap-3" data-testid="deleted-connections">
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
          {texts.title} ({connections.length})
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <Card>
          <CardContent className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">{texts.description}</p>
            <ul className="flex flex-col divide-y">
              {connections.map((connection) => (
                <li
                  key={connection.id}
                  data-testid="deleted-connection"
                  className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="fbo-label font-medium">{connection.aspspName}</span>
                    <span className="text-sm text-muted-foreground">
                      {texts.deletedOn} <DateText value={dayInWarsaw(connection.deletedAt)} />
                      {connection.heldRecords > 0 && (
                        <> · {bankHeldOnDeletedText(connection.heldRecords)}</>
                      )}
                    </span>
                  </div>
                  <Button asChild variant="outline" className="w-full sm:w-auto">
                    <Link
                      href={bankConnectionHref(connection.id)}
                      aria-label={`${texts.details}: ${connection.aspspName}`}
                    >
                      {texts.details}
                      <ChevronRight aria-hidden="true" data-icon="inline-end" />
                    </Link>
                  </Button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Shown while no bank is connected. */
export function NoBankConnections() {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Landmark aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>Nie połączono jeszcze żadnego banku</EmptyTitle>
        <EmptyDescription>
          Wybierz bank powyżej i potwierdź połączenie na jego stronie. Potem wybierzesz, na które
          konta pobierać jego operacje.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** The intermediary of banks is not configured: the variables to set, by name. */
export function ProviderNotConfigured({
  missing,
  invalid,
}: {
  missing: readonly string[];
  invalid: readonly string[];
}) {
  return (
    <Alert>
      <TriangleAlert aria-hidden="true" />
      <AlertTitle>Połączenie z pośrednikiem banków nie jest skonfigurowane.</AlertTitle>
      <AlertDescription>
        {missing.length > 0 && (
          <p>
            Brakuje zmiennych: <code className="break-all">{missing.join(", ")}</code>.
          </p>
        )}
        {invalid.length > 0 && (
          <p>
            Niepoprawne zmienne: <code className="break-all">{invalid.join(", ")}</code>.
          </p>
        )}
        <p>Ustaw je w środowisku serwera i uruchom aplikację ponownie.</p>
      </AlertDescription>
    </Alert>
  );
}

/** The list of banks could not be read from the intermediary; the rest of the page works. */
export function BankListError() {
  return (
    <div className="flex flex-col items-start gap-3">
      <Alert variant="destructive">
        <CircleAlert aria-hidden="true" />
        <AlertTitle>Nie udało się pobrać listy banków.</AlertTitle>
        <AlertDescription>
          Pośrednik banków nie odpowiedział. Połączone banki działają dalej.
        </AlertDescription>
      </Alert>
      <RefreshButton />
    </div>
  );
}

/** Why the last return from a bank did not end in a connection. */
export function AuthorizationErrorAlert({ error }: { error: AuthorizationError }) {
  return (
    <Alert variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertTitle>{authorizationErrorMessages[error]}</AlertTitle>
    </Alert>
  );
}

/** The skeleton of the page of banks: the form and two connections. */
export function BankConnectionsSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-hidden="true">
      <Skeleton className="h-36 w-full" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-44 w-full" />
        <Skeleton className="h-44 w-full" />
      </div>
    </div>
  );
}
