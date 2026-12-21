"use client";

// The list of the rules page: each rule with what it matches in words, its
// target (category, label, a class that is not the standard one) with the
// mark "Do poprawy" and its reason when the target no longer fits its
// category, what it is narrowed to, its priority, its uses and its last use,
// and "Usuń" with a confirmation in place (no dialog). A table on wide
// screens, cards on a phone. Above it the card of a filter set from the
// address (a category, or the rules to fix), or the links to the proposals
// out of the history and to the rules to fix, and a real empty state for no
// rules at all and for a filter that leaves none. Takes the rules as props and
// reads nothing, so the kitchen sink can show it with made-up data.

import { CircleAlert, ListFilter, Plus, Trash2, TriangleAlert, X } from "lucide-react";
import Link from "next/link";
import { Fragment, type Ref, useActionState } from "react";

import { DateText } from "@/components/date-text";
import {
  type DeleteQuestion,
  useDeleteQuestion,
  useDeleteQuestionKeyboard,
} from "@/components/delete-question";
import { Spinner } from "@/components/form-field";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Term, TermBadge } from "@/components/ui/term";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  reportingClassNames,
  ruleDirectionText,
  ruleMatchText,
  ruleOriginNames,
  ruleProblemBadgeName,
  ruleProblemNames,
  ruleProposalTexts,
  rulesPageTexts,
} from "@/i18n/pl";
import { deleteRuleAction } from "@/lib/rules/actions";
import type { RuleListItem } from "@/lib/rules/queries";
import { initialDeleteRuleActionState } from "@/lib/rules/rule-action-state";

/** A rule as the list shows it: its last use as the day in Poland (`YYYY-MM-DD`). */
export type RuleRow = Omit<RuleListItem, "lastUsedAt" | "createdAt" | "deletedAt"> & {
  lastUsedOn: string | null;
};

/** The filter of the list set from the address. */
export type RuleListFilter = {
  /** The path of the category of `?category=`, null for one that is not there; absent without the filter. */
  category?: string | null;
  /** `?problem=1`: only the rules to fix. */
  problemOnly: boolean;
};

const TOUCH_LINK =
  "relative inline-block font-medium text-foreground underline-offset-4 hover:text-primary hover:underline after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 md:after:h-10";

/** The category of a rule, with its label and a class that is not the standard one. */
function targetText(rule: RuleRow): string {
  return (
    rule.categoryPath +
    (rule.label === null ? "" : ` (${rule.label})`) +
    (rule.reportingClass === "standard" ? "" : `, ${reportingClassNames[rule.reportingClass]}`)
  );
}

/** What the rule is narrowed to, or "brak". */
function narrowingText(rule: RuleRow): string {
  const parts = [
    ...(rule.direction === null
      ? []
      : [rulesPageTexts.direction(ruleDirectionText(rule.direction))]),
    ...(rule.accountName === null ? [] : [rulesPageTexts.account(rule.accountName)]),
  ];
  return parts.length === 0 ? rulesPageTexts.noNarrowing : parts.join(" · ");
}

function MatchText({ rule }: { rule: RuleRow }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="fbo-label font-medium">{ruleMatchText(rule.match)}</span>
      {rule.origin !== "manual" && (
        <span className="text-sm text-muted-foreground">
          {rulesPageTexts.originName}:{" "}
          <Term term={`ruleOrigin.${rule.origin}`}>{ruleOriginNames[rule.origin]}</Term>
        </span>
      )}
    </div>
  );
}

function TargetText({ rule }: { rule: RuleRow }) {
  return (
    <div className="flex flex-col items-start gap-1.5">
      <span className="fbo-label">{targetText(rule)}</span>
      {rule.problem !== null && (
        <>
          <TermBadge term="ruleToFix" variant="warning">
            <TriangleAlert aria-hidden="true" />
            {ruleProblemBadgeName}
          </TermBadge>
          <span className="text-sm text-warning-foreground">{ruleProblemNames[rule.problem]}</span>
        </>
      )}
    </div>
  );
}

function LastUsed({ rule }: { rule: RuleRow }) {
  return rule.lastUsedOn === null ? (
    <span className="text-muted-foreground">{rulesPageTexts.neverUsed}</span>
  ) : (
    <DateText value={rule.lastUsedOn} />
  );
}

/** "Usuń", which opens the confirmation in place. */
function DeleteButton({
  rule,
  onClick,
  ref,
}: {
  rule: RuleRow;
  onClick: () => void;
  ref: Ref<HTMLButtonElement>;
}) {
  return (
    <Button
      ref={ref}
      type="button"
      variant="outline"
      aria-label={rulesPageTexts.deleteName(ruleMatchText(rule.match))}
      onClick={onClick}
    >
      <Trash2 aria-hidden="true" data-icon="inline-start" />
      {rulesPageTexts.delete}
    </Button>
  );
}

/** The confirmation of a delete: what it does, "Usuń regułę" and "Anuluj". */
function DeleteConfirmation({ rule, question }: { rule: RuleRow; question: DeleteQuestion }) {
  const [state, action, pending] = useActionState(
    deleteRuleAction.bind(null, rule.id),
    initialDeleteRuleActionState,
  );
  const { onKeyDown } = useDeleteQuestionKeyboard(question, { busy: pending, deleting: pending });
  const { takeBack, takeBackRef } = question;
  return (
    <form
      action={action}
      aria-busy={pending}
      onKeyDown={onKeyDown}
      aria-label={rulesPageTexts.deleteName(ruleMatchText(rule.match))}
      className="flex flex-col gap-3 rounded-lg bg-muted px-4 py-3"
    >
      <p className="text-sm">{rulesPageTexts.deleteConfirm}</p>
      <div role="status" className="empty:hidden">
        {state.status === "error" && (
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>{state.message}</AlertTitle>
          </Alert>
        )}
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        <Button type="submit" variant="destructive" disabled={pending} className="w-full sm:w-auto">
          {pending ? <Spinner /> : <Trash2 aria-hidden="true" data-icon="inline-start" />}
          {rulesPageTexts.deleteConfirmButton}
        </Button>
        <Button
          ref={takeBackRef}
          type="button"
          variant="outline"
          disabled={pending}
          onClick={takeBack}
          className="w-full sm:w-auto"
        >
          <X aria-hidden="true" data-icon="inline-start" />
          {rulesPageTexts.cancel}
        </Button>
      </div>
    </form>
  );
}

function RuleTableRow({ rule, confirming }: { rule: RuleRow; confirming: boolean }) {
  const question = useDeleteQuestion(confirming);
  const { open, ask, askRef } = question;
  return (
    <Fragment>
      <TableRow>
        <TableCell className="min-w-48 align-top">
          <MatchText rule={rule} />
        </TableCell>
        <TableCell className="min-w-40 align-top">
          <TargetText rule={rule} />
        </TableCell>
        <TableCell className="fbo-label align-top text-muted-foreground">
          {narrowingText(rule)}
        </TableCell>
        <TableCell className="text-right align-top tabular-nums">{rule.priority}</TableCell>
        <TableCell className="text-right align-top tabular-nums">{rule.usageCount}</TableCell>
        <TableCell className="text-right align-top">
          <LastUsed rule={rule} />
        </TableCell>
        <TableCell className="py-1 text-right align-top">
          <DeleteButton rule={rule} onClick={ask} ref={askRef} />
        </TableCell>
      </TableRow>
      {open && (
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={7}>
            <DeleteConfirmation rule={rule} question={question} />
          </TableCell>
        </TableRow>
      )}
    </Fragment>
  );
}

function RuleTable({ rules, confirmingId }: { rules: readonly RuleRow[]; confirmingId?: string }) {
  const { columns } = rulesPageTexts;
  return (
    <Table className="hidden md:table">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col">
            <Term term="rulePattern">{columns.match}</Term>
          </TableHead>
          <TableHead scope="col">{columns.target}</TableHead>
          <TableHead scope="col">
            <Term term="ruleNarrowing">{columns.narrowing}</Term>
          </TableHead>
          <TableHead scope="col" className="text-right">
            <Term term="rulePriority">{columns.priority}</Term>
          </TableHead>
          <TableHead scope="col" className="text-right">
            <Term term="ruleUses">{columns.usage}</Term>
          </TableHead>
          <TableHead scope="col" className="text-right">
            {columns.lastUsed}
          </TableHead>
          <TableHead scope="col" className="text-right">
            <span className="sr-only">{columns.actions}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rules.map((rule) => (
          <RuleTableRow key={rule.id} rule={rule} confirming={rule.id === confirmingId} />
        ))}
      </TableBody>
    </Table>
  );
}

function RuleCard({ rule, confirming }: { rule: RuleRow; confirming: boolean }) {
  const question = useDeleteQuestion(confirming);
  const { open, ask, askRef } = question;
  const { columns } = rulesPageTexts;
  return (
    <li className="flex flex-col gap-3 px-4 py-4">
      <MatchText rule={rule} />
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-muted-foreground">{columns.target}</dt>
        <dd>
          <TargetText rule={rule} />
        </dd>
        <dt className="text-muted-foreground">
          <Term term="ruleNarrowing">{columns.narrowing}</Term>
        </dt>
        <dd className="fbo-label">{narrowingText(rule)}</dd>
        <dt className="text-muted-foreground">
          <Term term="rulePriority">{columns.priority}</Term>
        </dt>
        <dd className="tabular-nums">{rule.priority}</dd>
        <dt className="text-muted-foreground">
          <Term term="ruleUses">{columns.usage}</Term>
        </dt>
        <dd className="tabular-nums">{rule.usageCount}</dd>
        <dt className="text-muted-foreground">{columns.lastUsed}</dt>
        <dd>
          <LastUsed rule={rule} />
        </dd>
      </dl>
      {open ? (
        <DeleteConfirmation rule={rule} question={question} />
      ) : (
        <div>
          <DeleteButton rule={rule} onClick={ask} ref={askRef} />
        </div>
      )}
    </li>
  );
}

/** The card of the filter set from the address, with the way back to every rule. */
function FilterCard({ filter }: { filter: RuleListFilter }) {
  const text =
    filter.category === undefined
      ? rulesPageTexts.problemFilter
      : filter.category === null
        ? rulesPageTexts.missingCategoryFilter
        : rulesPageTexts.categoryFilter(filter.category);
  return (
    <Card className="px-4 py-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="fbo-label flex items-center gap-2">
          <ListFilter aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          {text}
        </p>
        <Button variant="outline" asChild>
          <Link href="/rules">{rulesPageTexts.showAll}</Link>
        </Button>
      </div>
    </Card>
  );
}

/** "Dodaj regułę", leading to the form of a new rule. */
export function AddRuleLink() {
  return (
    <Button asChild>
      <Link href="/rules/new">
        <Plus aria-hidden="true" data-icon="inline-start" />
        {rulesPageTexts.add}
      </Link>
    </Button>
  );
}

function NoRules({ filtered }: { filtered: boolean }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ListFilter aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>
          {filtered ? rulesPageTexts.emptyFilteredTitle : rulesPageTexts.emptyTitle}
        </EmptyTitle>
        <EmptyDescription>
          {filtered ? rulesPageTexts.emptyFilteredDescription : rulesPageTexts.emptyDescription}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        {filtered ? (
          <Button variant="outline" asChild>
            <Link href="/rules">{rulesPageTexts.showAll}</Link>
          </Button>
        ) : (
          <AddRuleLink />
        )}
      </EmptyContent>
    </Empty>
  );
}

/**
 * The rules of the page with the card of their filter. `problems` is the
 * number of the rules to fix, which a link without the filter leads to, and
 * `proposals` the number of the proposals out of the history, which a link
 * without the filter leads to when given. `confirmingId` opens the
 * confirmation of a delete, for the kitchen sink.
 */
export function RuleList({
  rules,
  filter,
  problems,
  proposals,
  confirmingId,
}: {
  rules: readonly RuleRow[];
  filter: RuleListFilter;
  problems: number;
  proposals?: number;
  confirmingId?: string;
}) {
  const filtered = filter.category !== undefined || filter.problemOnly;
  return (
    <div className="flex flex-col gap-4">
      {filtered && <FilterCard filter={filter} />}
      {!filtered && (proposals !== undefined || problems > 0) && (
        <p className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {proposals !== undefined && (
            <Link href="/rules/proposals" className={TOUCH_LINK}>
              {ruleProposalTexts.link(proposals)}
            </Link>
          )}
          {problems > 0 && (
            <Link href="/rules?problem=1" className={TOUCH_LINK}>
              {rulesPageTexts.problemFilter} ({problems})
            </Link>
          )}
        </p>
      )}
      {rules.length === 0 ? (
        <NoRules filtered={filtered} />
      ) : (
        <Card className="gap-0 py-0">
          <RuleTable rules={rules} confirmingId={confirmingId} />
          <ul aria-label={rulesPageTexts.listName} className="divide-y md:hidden">
            {rules.map((rule) => (
              <RuleCard key={rule.id} rule={rule} confirming={rule.id === confirmingId} />
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

/** The list while the rules are read. */
export function RulesSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-hidden="true">
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
    </div>
  );
}
