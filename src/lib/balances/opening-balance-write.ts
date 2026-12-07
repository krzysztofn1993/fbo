// Writes the stored opening balances of accounts: enters or corrects one,
// takes the computed balance as the stored one, keeps the stored one at the
// computed balance of now, and deletes one entered by hand. Each write runs in
// one database transaction and appends its entry to the history of decisions
// in it (`opening_balance_set`, `opening_balance_computed_accepted`,
// `opening_balance_difference_kept`, `opening_balance_deleted`, about the
// account), with the stored balance before and after, so a change without its
// entry, or an entry without its change, cannot be committed. A refused write
// returns its reason as a value and writes nothing, and so does a write that
// would leave the balance as it is (`unchanged`: no entry, `updated_at` stays).
//
// Each write locks the account row first (`FOR NO KEY UPDATE`), so two writes
// of the balances of one account run one after the other, a stored balance
// the computed one starts from cannot change between the computation and the
// write, and neither can the currency of the account; then the stored balance
// of the month (`FOR UPDATE`). The computed balance is computed again inside
// the transaction, never taken from the form: accepting or keeping it
// compares it with the amount the user saw and refuses another one (`stale`).
// Entering a balance takes the currency its amount was read in and refuses
// another one (`currency_changed`), as the currency says the decimal places.
// The transactions of the account are not locked: one committed by another
// session while a write runs may be missing from the computed balance it
// remembers. That fails safe: the difference then needs attention again once
// the computed balance is read with it.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { accounts, openingBalances } from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { HistoryEntryKind, OpeningBalanceSnapshot } from "../history/entries.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { AccountId } from "../ids.ts";
import { type Month, monthBounds } from "../reporting/month.ts";
import { computedOpeningBalance } from "./opening-balances.ts";

export type OpeningBalanceWriteRefusal =
  | "account_not_found"
  | "no_stored_balance"
  | "no_computed_balance"
  | "migrated_balance"
  | "stale"
  | "currency_changed";

/** `unchanged` for a write that leaves the balance as it is: nothing written, no entry. */
export type OpeningBalanceWriteResult =
  | { ok: true; outcome: "saved" | "unchanged" }
  | { ok: false; reason: OpeningBalanceWriteRefusal };

export type OpeningBalanceTarget = { accountId: AccountId; month: Month };

/** What a write knows once it holds its locks. */
type LockedBalance = {
  currency: string;
  /** The stored balance of the month, null for none. */
  stored: OpeningBalanceSnapshot | null;
  /** The computed balance of the month, null without an earlier stored balance. */
  computedMinor: bigint | null;
};

/**
 * Locks the account and the stored balance of the month, and computes the
 * balance of the month; null when the account is not there.
 */
async function lockBalance(
  tx: DbTransaction,
  target: OpeningBalanceTarget,
): Promise<LockedBalance | null> {
  const [account] = await tx
    .select({ currency: accounts.currency })
    .from(accounts)
    .where(eq(accounts.id, target.accountId))
    .for("no key update");
  if (account === undefined) {
    return null;
  }
  const [stored] = await tx
    .select({
      amountMinor: openingBalances.amountMinor,
      source: openingBalances.source,
      keptComputedMinor: openingBalances.keptComputedMinor,
    })
    .from(openingBalances)
    .where(thisBalance(target))
    .for("update");
  const computed = await computedOpeningBalance(tx, target.accountId, target.month);
  return {
    currency: account.currency,
    stored: stored ?? null,
    computedMinor: computed?.amountMinor ?? null,
  };
}

/** The stored balance of the account and month of `target`. */
function thisBalance(target: OpeningBalanceTarget) {
  return and(
    eq(openingBalances.accountId, target.accountId),
    eq(openingBalances.monthStart, monthBounds(target.month).from),
  );
}

function sameSnapshot(a: OpeningBalanceSnapshot | null, b: OpeningBalanceSnapshot): boolean {
  return (
    a !== null &&
    a.amountMinor === b.amountMinor &&
    a.source === b.source &&
    a.keptComputedMinor === b.keptComputedMinor
  );
}

type OpeningBalanceKind = Extract<
  HistoryEntryKind,
  | "opening_balance_set"
  | "opening_balance_computed_accepted"
  | "opening_balance_difference_kept"
  | "opening_balance_deleted"
>;

/**
 * Writes `after` as the stored balance of the month (or deletes it for null)
 * and appends the entry of `kind` with the balance before and after, the
 * last step of the transaction; a balance that stays the same writes nothing.
 */
async function writeBalance(
  tx: DbTransaction,
  target: OpeningBalanceTarget,
  locked: LockedBalance,
  kind: OpeningBalanceKind,
  after: OpeningBalanceSnapshot | null,
): Promise<OpeningBalanceWriteResult> {
  const before = locked.stored;
  if (after !== null && sameSnapshot(before, after)) {
    return { ok: true, outcome: "unchanged" };
  }
  if (after === null) {
    await tx.delete(openingBalances).where(thisBalance(target));
  } else {
    await tx
      .insert(openingBalances)
      .values({
        accountId: target.accountId,
        monthStart: monthBounds(target.month).from,
        ...after,
      })
      .onConflictDoUpdate({
        target: [openingBalances.accountId, openingBalances.monthStart],
        set: { ...after, updatedAt: sql`now()` },
      });
  }
  await appendHistoryEntry(tx, {
    kind,
    source: "manual",
    transactionId: null,
    details: {
      accountId: target.accountId,
      month: target.month,
      currency: locked.currency,
      before,
      after,
    },
  });
  return { ok: true, outcome: "saved" };
}

/**
 * Enters or corrects the opening balance of the account on the first day of
 * the month: the balance becomes `amountMinor`, entered by hand (a balance
 * moved over from the old version becomes one entered by hand; its trace
 * stays), with the computed balance of now remembered, so a difference to it
 * needs no attention until the computed balance changes. `currency` is the
 * currency the amount was read in; an account in another one by now is
 * refused (`currency_changed`), as its amount would have other decimal places.
 */
export async function setOpeningBalance(
  db: NodePgDatabase,
  input: OpeningBalanceTarget & { amountMinor: bigint; currency: string },
): Promise<OpeningBalanceWriteResult> {
  return db.transaction(async (tx): Promise<OpeningBalanceWriteResult> => {
    const locked = await lockBalance(tx, input);
    if (locked === null) {
      return { ok: false, reason: "account_not_found" };
    }
    if (locked.currency !== input.currency) {
      return { ok: false, reason: "currency_changed" };
    }
    return writeBalance(tx, input, locked, "opening_balance_set", {
      amountMinor: input.amountMinor,
      source: "manual",
      keptComputedMinor: locked.computedMinor,
    });
  });
}

/** What accepting or keeping the computed balance takes: the computed balance the user saw. */
export type ComputedBalanceDecisionInput = OpeningBalanceTarget & {
  expectedComputedMinor: bigint;
};

/**
 * The locks of a decision about the difference between the stored and the
 * computed balance, or why it is refused: no account, no stored balance, no
 * computed one, or a computed balance other than the one the user saw.
 */
async function lockDifference(
  tx: DbTransaction,
  input: ComputedBalanceDecisionInput,
): Promise<
  | { ok: true; locked: LockedBalance; stored: OpeningBalanceSnapshot; computedMinor: bigint }
  | { ok: false; reason: OpeningBalanceWriteRefusal }
> {
  const locked = await lockBalance(tx, input);
  if (locked === null) {
    return { ok: false, reason: "account_not_found" };
  }
  if (locked.stored === null) {
    return { ok: false, reason: "no_stored_balance" };
  }
  if (locked.computedMinor === null) {
    return { ok: false, reason: "no_computed_balance" };
  }
  if (locked.computedMinor !== input.expectedComputedMinor) {
    return { ok: false, reason: "stale" };
  }
  return { ok: true, locked, stored: locked.stored, computedMinor: locked.computedMinor };
}

/**
 * Takes the computed balance as the stored balance of the month ("Przyjmij
 * wyliczone"): the amount becomes the computed balance, entered by hand,
 * with no computed balance remembered (none is needed while they agree).
 */
export async function acceptComputedBalance(
  db: NodePgDatabase,
  input: ComputedBalanceDecisionInput,
): Promise<OpeningBalanceWriteResult> {
  return db.transaction(async (tx): Promise<OpeningBalanceWriteResult> => {
    const checked = await lockDifference(tx, input);
    if (!checked.ok) {
      return checked;
    }
    return writeBalance(tx, input, checked.locked, "opening_balance_computed_accepted", {
      amountMinor: checked.computedMinor,
      source: "manual",
      keptComputedMinor: null,
    });
  });
}

/**
 * Keeps the stored balance of the month as it is ("Zostaw wpisane"): only the
 * computed balance of now is remembered with it, so its difference needs no
 * attention until the computed balance changes. The amount and where it came
 * from stay.
 */
export async function keepStoredBalance(
  db: NodePgDatabase,
  input: ComputedBalanceDecisionInput,
): Promise<OpeningBalanceWriteResult> {
  return db.transaction(async (tx): Promise<OpeningBalanceWriteResult> => {
    const checked = await lockDifference(tx, input);
    if (!checked.ok) {
      return checked;
    }
    return writeBalance(tx, input, checked.locked, "opening_balance_difference_kept", {
      ...checked.stored,
      keptComputedMinor: checked.computedMinor,
    });
  });
}

/**
 * Deletes the opening balance entered by hand of the month (also one moved
 * over and then corrected): the month is computed again, or has no balance
 * without an earlier stored one. A balance moved over that nobody corrected is
 * data of the old version and is refused (`migrated_balance`). The trace of a
 * migrated balance stays: it is tied to the account and month, not to the row.
 */
export async function deleteOpeningBalance(
  db: NodePgDatabase,
  input: OpeningBalanceTarget,
): Promise<OpeningBalanceWriteResult> {
  return db.transaction(async (tx): Promise<OpeningBalanceWriteResult> => {
    const locked = await lockBalance(tx, input);
    if (locked === null) {
      return { ok: false, reason: "account_not_found" };
    }
    if (locked.stored === null) {
      return { ok: false, reason: "no_stored_balance" };
    }
    if (locked.stored.source === "migrated") {
      return { ok: false, reason: "migrated_balance" };
    }
    return writeBalance(tx, input, locked, "opening_balance_deleted", null);
  });
}
