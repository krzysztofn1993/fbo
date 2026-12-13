// Writes the accounts: adds an account, edits one, deletes one nothing points
// at. Each write runs in one database transaction and appends its entry to the
// history of decisions in it (`account_created`, `account_updated`,
// `account_deleted`, about the account and, when it names one, its person),
// so a change without its entry, or an entry without its change, cannot be
// committed. A refused write returns its reason as a value and writes nothing,
// and so does an edit that changes no field.
//
// The name follows `checkAccountName` and the currency `checkCurrency`
// (`account-fields.ts`); names need not be unique. The edit and the delete
// lock the account row first (`FOR UPDATE`): a transaction or an old account
// that would point at it meanwhile waits for the lock (its foreign key takes a
// share lock on the row), and a write of an opening balance locks the account
// row first, so the counts behind `currency-locked` and `in-use` hold until
// the write commits. The chosen person is locked `FOR SHARE`, so
// it cannot be deleted before the account takes it. The foreign keys stay the
// last guard against a race.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, count, eq, ne, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  type accountType,
  accounts,
  bankConnectionAccounts,
  bankConnections,
  fixedPlanItemTerms,
  openingBalances,
  persons,
  type reportingScope,
  transactions,
} from "../db/schema.ts";
import type { DbTransaction } from "../db/transaction.ts";
import type { AccountUpdatedDetails } from "../history/entries.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { AccountId, PersonId } from "../ids.ts";
import { type AccountNameProblem, checkAccountName, checkCurrency } from "./account-fields.ts";
import { countReferences } from "./queries.ts";
import { ACCOUNT_REFERENCES } from "./references.ts";

export type AccountType = (typeof accountType.enumValues)[number];
export type ReportingScope = (typeof reportingScope.enumValues)[number];

/** The fields of an account as a form gives them; the name and currency as typed. */
export type AccountInput = {
  name: string;
  type: AccountType;
  currency: string;
  reportingScope: ReportingScope;
  personId: PersonId;
};

export type CreateAccountResult =
  | { ok: true; id: AccountId }
  | { ok: false; reason: AccountNameProblem | "currency-invalid" | "person-not-found" };

/** `changed: false` for an edit that changes no field: nothing written, no entry. */
export type UpdateAccountResult =
  | { ok: true; changed: boolean }
  | {
      ok: false;
      reason:
        | AccountNameProblem
        | "currency-invalid"
        | "currency-locked"
        | "currency-bank-mapped"
        | "person-not-found"
        | "not-found";
    };

export type DeleteAccountResult = { ok: true } | { ok: false; reason: "not-found" | "in-use" };

/** Whether the person `id` is there, locking it against a delete until the write commits. */
async function personExists(tx: DbTransaction, id: PersonId): Promise<boolean> {
  const [row] = await tx
    .select({ id: persons.id })
    .from(persons)
    .where(eq(persons.id, id))
    .for("share");
  return row !== undefined;
}

/** Adds an account with the fields of `input` and gives its ID. */
export async function createAccount(
  db: NodePgDatabase,
  input: AccountInput,
): Promise<CreateAccountResult> {
  const name = checkAccountName(input.name);
  if (!name.ok) {
    return name;
  }
  const currency = checkCurrency(input.currency);
  if (!currency.ok) {
    return currency;
  }
  return db.transaction(async (tx): Promise<CreateAccountResult> => {
    if (!(await personExists(tx, input.personId))) {
      return { ok: false, reason: "person-not-found" };
    }
    const fields = {
      type: input.type,
      currency: currency.currency,
      reportingScope: input.reportingScope,
      personId: input.personId,
    };
    const [row] = await tx
      .insert(accounts)
      .values({ name: name.name, ...fields })
      .returning({ id: accounts.id });
    await appendHistoryEntry(tx, {
      kind: "account_created",
      source: "manual",
      transactionId: null,
      details: { accountId: row.id, ...fields },
    });
    return { ok: true, id: row.id };
  });
}

/** The fields an edit may record before and after, besides the name. */
type RecordedField = keyof AccountUpdatedDetails["before"];

/**
 * Gives the account `id` the fields of `input`. Only the fields that differ
 * are written and recorded; the very same fields write nothing and give
 * `changed: false`. A change of the name is a change, also of its case only.
 * The currency cannot change once the account has a transaction or a stored
 * opening balance, whose amounts are in that currency, nor while an account of
 * a bank in a connection that is not deleted downloads into it
 * (`currency-bank-mapped`).
 */
export async function updateAccount(
  db: NodePgDatabase,
  input: AccountInput & { id: AccountId },
): Promise<UpdateAccountResult> {
  return db.transaction(async (tx): Promise<UpdateAccountResult> => {
    const [account] = await tx
      .select({
        name: accounts.name,
        type: accounts.type,
        currency: accounts.currency,
        reportingScope: accounts.reportingScope,
        personId: accounts.personId,
      })
      .from(accounts)
      .where(eq(accounts.id, input.id))
      .for("update");
    if (account === undefined) {
      return { ok: false, reason: "not-found" };
    }

    // The name is checked only when it changes: the migration from the old
    // version limits no length.
    let name = account.name;
    if (input.name.trim() !== account.name) {
      const checked = checkAccountName(input.name);
      if (!checked.ok) {
        return checked;
      }
      name = checked.name;
    }
    const currency = checkCurrency(input.currency);
    if (!currency.ok) {
      return currency;
    }
    const after = {
      type: input.type,
      currency: currency.currency,
      reportingScope: input.reportingScope,
      personId: input.personId,
    };
    if (after.currency !== account.currency) {
      const [row] = await tx
        .select({ rows: count() })
        .from(transactions)
        .where(eq(transactions.accountId, input.id));
      const [balances] = await tx
        .select({ rows: count() })
        .from(openingBalances)
        .where(eq(openingBalances.accountId, input.id));
      // The terms of fixed items of the plan with the account are amounts in its currency too.
      const [terms] = await tx
        .select({ rows: count() })
        .from(fixedPlanItemTerms)
        .where(eq(fixedPlanItemTerms.accountId, input.id));
      if ((row?.rows ?? 0) > 0 || (balances?.rows ?? 0) > 0 || (terms?.rows ?? 0) > 0) {
        return { ok: false, reason: "currency-locked" };
      }
      // An account of a bank downloads in its own currency only.
      const [mapped] = await tx
        .select({ id: bankConnectionAccounts.id })
        .from(bankConnectionAccounts)
        .innerJoin(bankConnections, eq(bankConnections.id, bankConnectionAccounts.connectionId))
        .where(
          and(
            eq(bankConnectionAccounts.accountId, input.id),
            eq(bankConnectionAccounts.mapping, "assigned"),
            ne(bankConnections.status, "deleted"),
          ),
        )
        .limit(1);
      if (mapped !== undefined) {
        return { ok: false, reason: "currency-bank-mapped" };
      }
    }
    if (after.personId !== account.personId && !(await personExists(tx, after.personId))) {
      return { ok: false, reason: "person-not-found" };
    }

    const changed = (Object.keys(after) as RecordedField[]).filter(
      (field) => after[field] !== account[field],
    );
    const nameChanged = name !== account.name;
    if (changed.length === 0 && !nameChanged) {
      return { ok: true, changed: false };
    }
    await tx
      .update(accounts)
      .set({ name, ...after, updatedAt: sql`now()` })
      .where(eq(accounts.id, input.id));
    await appendHistoryEntry(tx, {
      kind: "account_updated",
      source: "manual",
      transactionId: null,
      details: {
        accountId: input.id,
        nameChanged,
        before: Object.fromEntries(changed.map((field) => [field, account[field]])),
        after: Object.fromEntries(changed.map((field) => [field, after[field]])),
      },
    });
    return { ok: true, changed: true };
  });
}

/**
 * Deletes the rows of the columns of `ACCOUNT_REFERENCES` with `inUseWhen`
 * that point at the account `id` and do not count as use (the deleted
 * classification rules), before the account goes.
 */
async function deleteUnusedReferences(tx: DbTransaction, id: AccountId): Promise<void> {
  for (const reference of ACCOUNT_REFERENCES) {
    if (reference.rule === "repoint" && reference.inUseWhen !== undefined) {
      await tx
        .delete(reference.column.table)
        .where(and(eq(reference.column, id), sql`(${reference.inUseWhen}) IS NOT TRUE`));
    }
  }
}

/**
 * Deletes the account `id` when no row in use points at it
 * (`ACCOUNT_REFERENCES`): no transaction, no old account it was made from, no
 * rule not deleted narrowed to it. The rows that do not count as use (the
 * deleted rules) are deleted with it, and its entry says nothing of them. Its
 * entry keeps a snapshot of its name.
 */
export async function deleteAccount(
  db: NodePgDatabase,
  input: { id: AccountId },
): Promise<DeleteAccountResult> {
  return db.transaction(async (tx): Promise<DeleteAccountResult> => {
    const [account] = await tx
      .select({ name: accounts.name })
      .from(accounts)
      .where(eq(accounts.id, input.id))
      .for("update");
    if (account === undefined) {
      return { ok: false, reason: "not-found" };
    }
    if ((await countReferences(tx, ACCOUNT_REFERENCES, input.id)) > 0) {
      return { ok: false, reason: "in-use" };
    }
    await deleteUnusedReferences(tx, input.id);
    await tx.delete(accounts).where(eq(accounts.id, input.id));
    await appendHistoryEntry(tx, {
      kind: "account_deleted",
      source: "manual",
      transactionId: null,
      details: { accountId: input.id, removedName: account.name },
    });
    return { ok: true };
  });
}
