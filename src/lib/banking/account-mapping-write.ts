// Writes what was chosen for the accounts of the bank of a connection: an
// account of the app to download into (with the first day to take, or all the
// bank gives), no download ("Nie pobieraj"), or no choice yet. One save of the
// page of the connection is one database transaction and, when it changed a
// choice, one history entry (`bank_accounts_assigned`) with each change before
// and after, about the accounts of the app chosen on either side. A save that
// changes nothing writes nothing, and a refusal neither.
//
// The rules, each refused with its reason and the account of the bank it is
// about:
// - an account of the app takes accounts of its currency only
//   (`currency-mismatch`) and a business account is never downloaded
//   (`business-account`);
// - an account of the app downloads from at most one account of a bank among
//   the connections that are not deleted (`account-already-mapped`);
// - an account of a bank whose transactions were already downloaded into an
//   account of the app (in any connection of its bank, deleted ones too) goes
//   to that account or nowhere (`already-fetched-elsewhere`), else a download
//   would bring them a second time;
// - an account of the app that holds transactions moved over from the old
//   version, but none the old version downloaded from this bank, needs
//   "Pobieraj od" (`start-date-required`): those transactions cannot be
//   recognised, so the bank must not bring them again;
// - an account or a connection that is not there, or a deleted connection, is
//   `account-not-found`.
// A change of the account, the choice or "Pobieraj od" clears what was
// downloaded in full (`fetched_through`), so the next download takes the whole
// range again.
//
// Locks: the accounts of the app chosen first (`FOR UPDATE`, by ascending ID),
// as a merge of accounts locks them before it moves the accounts of banks
// assigned to them, then the accounts of the bank of the connection
// (`FOR UPDATE`). Two saves that choose the same account of the app wait for
// each other, so they cannot both pass the check of one account per account
// of a bank.
//
// Takes the database handle as a parameter and is loaded by the database
// tests, so it imports only packages and relative `.ts` paths.

import { and, asc, eq, inArray, ne, notInArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import { accounts, bankConnectionAccounts, bankConnections } from "../db/schema.ts";
import type { BankAccountMappingSnapshot } from "../history/entries.ts";
import { appendHistoryEntry } from "../history/write.ts";
import type { AccountId, BankConnectionAccountId, BankConnectionId } from "../ids.ts";
import { accountBankHistory, fetchedIntoAccounts, startDateRequired } from "./queries.ts";

type Mapping = BankAccountMappingSnapshot["mapping"];

/** The choice for one account of the bank, as the form gives it. */
export type BankAccountChoice = {
  connectionAccountId: BankConnectionAccountId;
  mapping: Mapping;
  /** The account of the app; needed for `assigned`, ignored otherwise. */
  accountId?: AccountId;
  /** `YYYY-MM-DD`, for `assigned` only; null or left out for all the bank gives. */
  fetchFrom?: string | null;
};

/** Why a save of the choices was refused. */
export type AssignBankAccountsRefusal =
  | "currency-mismatch"
  | "account-already-mapped"
  | "business-account"
  | "already-fetched-elsewhere"
  | "start-date-required"
  | "account-not-found";

export type AssignBankAccountsResult =
  | { ok: true; changed: boolean }
  | {
      ok: false;
      reason: AssignBankAccountsRefusal;
      /** The account of the bank the refusal is about, when it is about one. */
      connectionAccountId?: BankConnectionAccountId;
    };

/** A choice as it is stored: an account and a first day only when assigned. */
type StoredChoice = { mapping: Mapping; accountId: AccountId | null; fetchFrom: string | null };

function sameChoice(a: StoredChoice, b: StoredChoice): boolean {
  return a.mapping === b.mapping && a.accountId === b.accountId && a.fetchFrom === b.fetchFrom;
}

function snapshot(choice: StoredChoice): BankAccountMappingSnapshot {
  return {
    mapping: choice.mapping,
    ...(choice.accountId !== null ? { accountId: choice.accountId } : {}),
    ...(choice.fetchFrom !== null ? { fetchFrom: choice.fetchFrom } : {}),
  };
}

/**
 * Saves `choices` for the accounts of the bank of the connection
 * `connectionId`; an account of the bank left out keeps its choice. Gives
 * whether anything changed, or the first rule a choice breaks.
 */
export async function assignBankAccounts(
  db: NodePgDatabase,
  connectionId: BankConnectionId,
  choices: readonly BankAccountChoice[],
): Promise<AssignBankAccountsResult> {
  return db.transaction(async (tx): Promise<AssignBankAccountsResult> => {
    const refuse = (
      reason: AssignBankAccountsRefusal,
      connectionAccountId?: BankConnectionAccountId,
    ): AssignBankAccountsResult => ({
      ok: false,
      reason,
      ...(connectionAccountId !== undefined ? { connectionAccountId } : {}),
    });

    const given = new Set<BankConnectionAccountId>();
    for (const choice of choices) {
      // One choice per account of the bank; a second one comes from no form.
      if (
        given.has(choice.connectionAccountId) ||
        (choice.mapping === "assigned" && choice.accountId === undefined)
      ) {
        return refuse("account-not-found", choice.connectionAccountId);
      }
      given.add(choice.connectionAccountId);
    }
    const chosenIds = [
      ...new Set(
        choices.flatMap((choice) =>
          choice.mapping === "assigned" && choice.accountId !== undefined ? [choice.accountId] : [],
        ),
      ),
    ].sort();
    const chosen =
      chosenIds.length === 0
        ? []
        : await tx
            .select({ id: accounts.id, currency: accounts.currency })
            .from(accounts)
            .where(inArray(accounts.id, chosenIds))
            .orderBy(asc(accounts.id))
            .for("update");

    const [connection] = await tx
      .select({
        status: bankConnections.status,
        name: bankConnections.aspspName,
        country: bankConnections.aspspCountry,
      })
      .from(bankConnections)
      .where(eq(bankConnections.id, connectionId))
      .for("update");
    if (connection === undefined || connection.status === "deleted") {
      return refuse("account-not-found");
    }
    const bank = { name: connection.name, country: connection.country };
    const rows = await tx
      .select({
        id: bankConnectionAccounts.id,
        identificationHash: bankConnectionAccounts.identificationHash,
        currency: bankConnectionAccounts.currency,
        usage: bankConnectionAccounts.usage,
        mapping: bankConnectionAccounts.mapping,
        accountId: bankConnectionAccounts.accountId,
        fetchFrom: bankConnectionAccounts.fetchFrom,
      })
      .from(bankConnectionAccounts)
      .where(eq(bankConnectionAccounts.connectionId, connectionId))
      .orderBy(asc(bankConnectionAccounts.id))
      .for("update");

    const history = await accountBankHistory(tx, chosenIds, bank);
    const changes: {
      row: (typeof rows)[number];
      before: StoredChoice;
      after: StoredChoice;
    }[] = [];
    const takenInThisSave = new Set<AccountId>();
    for (const choice of choices) {
      const row = rows.find((candidate) => candidate.id === choice.connectionAccountId);
      if (row === undefined) {
        return refuse("account-not-found", choice.connectionAccountId);
      }
      const before: StoredChoice = {
        mapping: row.mapping,
        accountId: row.accountId,
        fetchFrom: row.mapping === "assigned" ? row.fetchFrom : null,
      };
      const after: StoredChoice =
        choice.mapping === "assigned"
          ? {
              mapping: "assigned",
              accountId: choice.accountId ?? null,
              fetchFrom: choice.fetchFrom ?? null,
            }
          : { mapping: choice.mapping, accountId: null, fetchFrom: null };

      if (after.mapping === "assigned" && after.accountId !== null) {
        const accountId = after.accountId;
        if (row.usage === "business") {
          return refuse("business-account", row.id);
        }
        const account = chosen.find((candidate) => candidate.id === accountId);
        if (account === undefined) {
          return refuse("account-not-found", row.id);
        }
        if (account.currency !== row.currency) {
          return refuse("currency-mismatch", row.id);
        }
        if (takenInThisSave.has(accountId)) {
          return refuse("account-already-mapped", row.id);
        }
        takenInThisSave.add(accountId);
        // Another account of a bank, of a connection that is not deleted,
        // that keeps this account of the app after the save: one not chosen
        // in this save, since a chosen one has its new choice checked here.
        const [other] = await tx
          .select({ id: bankConnectionAccounts.id })
          .from(bankConnectionAccounts)
          .innerJoin(bankConnections, eq(bankConnections.id, bankConnectionAccounts.connectionId))
          .where(
            and(
              eq(bankConnectionAccounts.accountId, accountId),
              eq(bankConnectionAccounts.mapping, "assigned"),
              ne(bankConnections.status, "deleted"),
              notInArray(
                bankConnectionAccounts.id,
                choices.map((item) => item.connectionAccountId),
              ),
            ),
          )
          .limit(1);
        if (other !== undefined) {
          return refuse("account-already-mapped", row.id);
        }
        const fetchedInto = await fetchedIntoAccounts(tx, bank, row.identificationHash);
        if (fetchedInto.some((id) => id !== accountId)) {
          return refuse("already-fetched-elsewhere", row.id);
        }
        const held = history.get(accountId);
        if (after.fetchFrom === null && held !== undefined && startDateRequired(held)) {
          return refuse("start-date-required", row.id);
        }
      }
      if (!sameChoice(before, after)) {
        changes.push({ row, before, after });
      }
    }

    if (changes.length === 0) {
      return { ok: true, changed: false };
    }
    for (const { row, after } of changes) {
      await tx
        .update(bankConnectionAccounts)
        .set({
          mapping: after.mapping,
          accountId: after.accountId,
          fetchFrom: after.fetchFrom,
          // The next download takes the whole range for the new choice.
          fetchedThrough: null,
          updatedAt: sql`now()`,
        })
        .where(eq(bankConnectionAccounts.id, row.id));
    }
    await appendHistoryEntry(tx, {
      kind: "bank_accounts_assigned",
      source: "manual",
      transactionId: null,
      details: {
        connectionId,
        changes: changes.map(({ row, before, after }) => ({
          connectionAccountId: row.id,
          before: snapshot(before),
          after: snapshot(after),
        })),
      },
    });
    return { ok: true, changed: true };
  });
}
