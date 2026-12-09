// A fake bank intermediary in memory, for the tests: it implements
// `BankProvider` on data the test gives (banks, accounts, transactions,
// balances), lets the test make the next calls fail (a 429, a 5xx, a session
// that ended) and records every call with the headers about the user present
// it received. The fake HTTP intermediary of the browser tests
// (`e2e/fake-bank-provider.ts`) serves the same fake, so both behave alike.
//
// Named scenarios of made-up data (`FAKE_BANK_SCENARIOS`) serve the browser
// tests and the manual checks; a later change adds its own scenario there. A
// test may give an account other transactions while the fake runs
// (`replaceTransactions`) and take the data of the start back
// (`resetTransactions`).
// Only made-up names, numbers and amounts: "bank 1", "konto 1".
//
// Loaded by plain `node` (the fake HTTP intermediary), so it imports only
// packages and relative `.ts` paths and uses erasable syntax only.

import { randomBytes, randomUUID } from "node:crypto";

import { bookingDate } from "./entries.ts";
import type {
  AccountRequestOptions,
  BankBalance,
  BankListing,
  BankProvider,
  BankTransaction,
  CreatedSession,
  ListTransactionsOptions,
  ProviderAccount,
  PsuHeaders,
  PsuType,
  SessionInfo,
  SessionStatus,
  StartAuthorizationInput,
} from "./provider.ts";
import { BankProviderError, providerErrorOfResponse } from "./provider-errors.ts";

/** An account of a fake bank. */
export type FakeBankAccount = {
  /** Stays the same across sessions, as at the intermediary. */
  identificationHash: string;
  name: string | null;
  accountNumber: string | null;
  currency: string;
  usage: ProviderAccount["usage"];
  transactions: BankTransaction[];
  balances: BankBalance[];
  /**
   * Gives every transaction whatever dates are asked, as some banks do: a
   * later download then sees again an old operation the bank changed.
   */
  wholeHistory?: boolean;
};

export type FakeBank = BankListing & { accounts: FakeBankAccount[] };

/** The methods of the intermediary, as the fake names its calls and failures. */
export type FakeOperation = keyof BankProvider;

/** A refusal of the intermediary: an HTTP status and its code (`error` of the body). */
export type FakeFailure = { status: number; code: string };

/**
 * A session the fake knows from the start, as if the user had signed in
 * before: for a connection written straight into the database (the fixtures
 * of the browser tests, a database test).
 */
export type FakePresetSession = {
  sessionId: string;
  bank: string;
  country: string;
  /** ISO date-time with offset: the end of the consent. */
  validUntil: string;
  /** The ID in the session of each account, by its `identificationHash`. */
  accountUids: Record<string, string>;
};

export type FakeBankData = {
  banks: FakeBank[];
  sessions?: FakePresetSession[];
  /** Refusals of the first calls of each operation, one call each, in order. */
  failures?: Partial<Record<FakeOperation, FakeFailure[]>>;
};

/** A call the fake received. */
export type FakeCall = {
  operation: FakeOperation;
  accountUid?: string;
  psuHeaders?: PsuHeaders;
  dateFrom?: string;
  dateTo?: string;
};

export type FakeBankProviderOptions = {
  now?: () => Date;
  /** Transactions per page of the API; the fake HTTP intermediary pages by it. */
  pageSize?: number;
};

type FakeAuthorization = {
  bank: FakeBank;
  state: string;
  redirectUrl: string;
  validUntil: string;
  code: string;
  used: boolean;
};

type FakeSession = {
  bank: FakeBank;
  psuType: PsuType;
  validUntil: string;
  closed: boolean;
  /** The accounts by their `uid` in this session; a new session gives new ones. */
  accounts: Map<string, FakeBankAccount>;
};

/** A page of the transactions of an account, as the API gives it. */
export type FakeTransactionsPage = { transactions: BankTransaction[]; continuationKey: string | null };

/** Where the fake sends the user to sign in at the bank, unless set otherwise. */
export const DEFAULT_FAKE_AUTHORIZATION_PAGE_URL = "https://fake-bank.invalid/authorize";

const CONTINUATION_PREFIX = "page-";

function listing(bank: FakeBank): BankListing {
  return {
    name: bank.name,
    country: bank.country,
    maximumConsentValiditySeconds: bank.maximumConsentValiditySeconds,
    requiredPsuHeaders: [...bank.requiredPsuHeaders],
    psuTypes: [...bank.psuTypes],
    beta: bank.beta,
  };
}

function providerAccount(uid: string, account: FakeBankAccount): ProviderAccount {
  return {
    uid,
    identificationHash: account.identificationHash,
    name: account.name,
    accountNumber: account.accountNumber,
    currency: account.currency,
    usage: account.usage,
  };
}

export class FakeBankProvider implements BankProvider {
  /** Every call received, in order. */
  readonly calls: FakeCall[] = [];
  /** The page the user is sent to; the fake HTTP intermediary points it at itself. */
  authorizationPageUrl = DEFAULT_FAKE_AUTHORIZATION_PAGE_URL;

  readonly data: FakeBankData;
  private readonly now: () => Date;
  private readonly pageSize: number;
  private readonly failures = new Map<FakeOperation, FakeFailure[]>();
  private readonly authorizations = new Map<string, FakeAuthorization>();
  private readonly sessions = new Map<string, FakeSession>();

  constructor(data: FakeBankData, options: FakeBankProviderOptions = {}) {
    this.data = data;
    this.now = options.now ?? (() => new Date());
    this.pageSize = options.pageSize ?? 50;
    for (const [operation, failures] of Object.entries(data.failures ?? {})) {
      this.failures.set(operation as FakeOperation, [...(failures ?? [])]);
    }
    for (const preset of data.sessions ?? []) {
      const bank = this.findBank(preset.bank, preset.country);
      if (bank === undefined) {
        throw new Error("A preset session of the fake names a bank it does not have.");
      }
      const accounts = new Map<string, FakeBankAccount>();
      for (const [identificationHash, uid] of Object.entries(preset.accountUids)) {
        const account = bank.accounts.find((each) => each.identificationHash === identificationHash);
        if (account === undefined) {
          throw new Error("A preset session of the fake names an account its bank does not have.");
        }
        accounts.set(uid, account);
      }
      this.sessions.set(preset.sessionId, {
        bank,
        psuType: "personal",
        validUntil: preset.validUntil,
        closed: false,
        accounts,
      });
    }
  }

  /** Makes the next `times` calls of `operation` fail with `failure`. */
  failNext(operation: FakeOperation, failure: FakeFailure, times = 1): void {
    const queue = this.failures.get(operation) ?? [];
    for (let i = 0; i < times; i += 1) {
      queue.push(failure);
    }
    this.failures.set(operation, queue);
  }

  /** Takes back every failure not yet used. */
  clearFailures(): void {
    this.failures.clear();
  }

  /** The calls of `operation` received so far. */
  callsOf(operation: FakeOperation): FakeCall[] {
    return this.calls.filter((call) => call.operation === operation);
  }

  private receive(call: FakeCall): void {
    this.calls.push(call);
    const failure = this.failures.get(call.operation)?.shift();
    if (failure !== undefined) {
      throw providerErrorOfResponse(failure.status, failure.code);
    }
  }

  private findBank(name: string, country: string): FakeBank | undefined {
    return this.data.banks.find((bank) => bank.name === name && bank.country === country);
  }

  private sessionStatus(session: FakeSession): SessionStatus {
    if (session.closed) {
      return "CLOSED";
    }
    return Date.parse(session.validUntil) <= this.now().getTime() ? "EXPIRED" : "AUTHORIZED";
  }

  /** The account of `uid` in an authorized session; a refusal like the intermediary's otherwise. */
  private account(uid: string): FakeBankAccount {
    for (const session of this.sessions.values()) {
      const account = session.accounts.get(uid);
      if (account !== undefined) {
        if (this.sessionStatus(session) !== "AUTHORIZED") {
          throw providerErrorOfResponse(401, "EXPIRED_SESSION");
        }
        return account;
      }
    }
    throw providerErrorOfResponse(404, "ACCOUNT_NOT_FOUND");
  }

  async listBanks(country: string): Promise<BankListing[]> {
    this.receive({ operation: "listBanks" });
    return this.data.banks.filter((bank) => bank.country === country).map(listing);
  }

  async startAuthorization(input: StartAuthorizationInput): Promise<{ url: string }> {
    this.receive({ operation: "startAuthorization" });
    const bank = this.findBank(input.bank.name, input.bank.country);
    if (bank === undefined) {
      throw providerErrorOfResponse(400, "ASPSP_NOT_FOUND");
    }
    const longest = this.now().getTime() + bank.maximumConsentValiditySeconds * 1000;
    if (!(Date.parse(input.validUntil) <= longest)) {
      throw providerErrorOfResponse(422, "WRONG_VALID_UNTIL");
    }
    const id = randomUUID();
    this.authorizations.set(id, {
      bank,
      state: input.state,
      redirectUrl: input.redirectUrl,
      validUntil: input.validUntil,
      code: randomBytes(16).toString("base64url"),
      used: false,
    });
    return { url: `${this.authorizationPageUrl}/${id}` };
  }

  /**
   * What the bank does at `url` (from `startAuthorization`): gives the address
   * it returns the user to, with the code and the state, or with an error
   * when the user refuses (`deny`).
   */
  authorize(url: string, outcome: "approve" | "deny" = "approve"): string {
    const id = url.slice(url.lastIndexOf("/") + 1);
    const authorization = this.authorizations.get(id);
    if (authorization === undefined) {
      throw new Error("The fake bank has no sign-in at this address.");
    }
    const back = new URL(authorization.redirectUrl);
    if (outcome === "deny") {
      back.searchParams.set("error", "access_denied");
    } else {
      back.searchParams.set("code", authorization.code);
    }
    back.searchParams.set("state", authorization.state);
    return back.toString();
  }

  async createSession(code: string): Promise<CreatedSession> {
    this.receive({ operation: "createSession" });
    const authorization = [...this.authorizations.values()].find((entry) => entry.code === code);
    if (authorization === undefined || authorization.used) {
      throw providerErrorOfResponse(400, "WRONG_CODE");
    }
    authorization.used = true;
    const sessionId = randomUUID();
    const accounts = new Map(authorization.bank.accounts.map((account) => [randomUUID(), account]));
    this.sessions.set(sessionId, {
      bank: authorization.bank,
      psuType: "personal",
      validUntil: authorization.validUntil,
      closed: false,
      accounts,
    });
    return {
      sessionId,
      bank: { name: authorization.bank.name, country: authorization.bank.country },
      psuType: "personal",
      validUntil: authorization.validUntil,
      accounts: [...accounts].map(([uid, account]) => providerAccount(uid, account)),
    };
  }

  async getSession(sessionId: string): Promise<SessionInfo> {
    this.receive({ operation: "getSession" });
    const session = this.sessions.get(sessionId);
    if (session === undefined) {
      throw providerErrorOfResponse(404, "SESSION_NOT_FOUND");
    }
    return {
      status: this.sessionStatus(session),
      bank: { name: session.bank.name, country: session.bank.country },
      psuType: session.psuType,
      validUntil: session.validUntil,
      accounts: [...session.accounts].map(([uid, account]) => ({
        uid,
        identificationHash: account.identificationHash,
      })),
    };
  }

  async deleteSession(sessionId: string): Promise<void> {
    this.receive({ operation: "deleteSession" });
    const session = this.sessions.get(sessionId);
    if (session === undefined || session.closed) {
      throw providerErrorOfResponse(404, "SESSION_NOT_FOUND");
    }
    session.closed = true;
  }

  /**
   * One page of the transactions of an account from `continuationKey`, as the
   * API gives it, filtered by the booking date; for the fake HTTP intermediary.
   */
  transactionsPage(
    accountUid: string,
    options: { dateFrom?: string; dateTo?: string; continuationKey?: string },
  ): FakeTransactionsPage {
    const account = this.account(accountUid);
    const all = account.transactions.filter((tx) => {
      const date = bookingDate(tx);
      return (
        date === null ||
        account.wholeHistory === true ||
        ((options.dateFrom === undefined || date >= options.dateFrom) &&
          (options.dateTo === undefined || date <= options.dateTo))
      );
    });
    const key = options.continuationKey;
    const start = key === undefined ? 0 : Number(key.slice(CONTINUATION_PREFIX.length));
    if (key !== undefined && (!key.startsWith(CONTINUATION_PREFIX) || !Number.isInteger(start))) {
      throw new BankProviderError("failed", "wrong_continuation_key", { status: 400 });
    }
    const end = start + this.pageSize;
    return {
      transactions: all.slice(start, end),
      continuationKey: end < all.length ? `${CONTINUATION_PREFIX}${end}` : null,
    };
  }

  /**
   * Gives the account `identificationHash` of every bank other transactions
   * from now on, for every session that has it, and whether it gives them
   * whatever dates are asked; false when no bank has the account.
   */
  replaceTransactions(
    identificationHash: string,
    transactions: BankTransaction[],
    wholeHistory: boolean,
  ): boolean {
    const accounts = this.data.banks.flatMap((bank) =>
      bank.accounts.filter((account) => account.identificationHash === identificationHash),
    );
    for (const account of accounts) {
      account.transactions = transactions;
      account.wholeHistory = wholeHistory;
    }
    return accounts.length > 0;
  }

  /**
   * Gives every account the transactions of `data` again, as when the fake
   * started: the data of another fake of the same scenario.
   */
  resetTransactions(data: FakeBankData): void {
    for (const bank of data.banks) {
      for (const account of bank.accounts) {
        this.replaceTransactions(
          account.identificationHash,
          account.transactions,
          account.wholeHistory === true,
        );
      }
    }
  }

  /** Records a call of `listTransactions` that the fake HTTP intermediary received for one page. */
  receiveTransactionsPage(accountUid: string, options: ListTransactionsOptions): void {
    this.receive({ operation: "listTransactions", accountUid, ...options });
  }

  async listTransactions(
    accountUid: string,
    options: ListTransactionsOptions = {},
  ): Promise<BankTransaction[]> {
    const { beforeNextPage, ...received } = options;
    this.receiveTransactionsPage(accountUid, received);
    const transactions: BankTransaction[] = [];
    let continuationKey: string | undefined;
    do {
      if (continuationKey !== undefined) {
        beforeNextPage?.();
      }
      const page = this.transactionsPage(accountUid, { ...received, continuationKey });
      transactions.push(...page.transactions);
      continuationKey = page.continuationKey ?? undefined;
    } while (continuationKey !== undefined);
    return transactions;
  }

  async getBalances(accountUid: string, options: AccountRequestOptions = {}): Promise<BankBalance[]> {
    this.receive({ operation: "getBalances", accountUid, ...options });
    return this.account(accountUid).balances;
  }

  async getAccountDetails(
    accountUid: string,
    options: AccountRequestOptions = {},
  ): Promise<ProviderAccount> {
    this.receive({ operation: "getAccountDetails", accountUid, ...options });
    return providerAccount(accountUid, this.account(accountUid));
  }
}

/**
 * A booked outflow of a made-up transaction, with `fields` over it: the
 * shorthand of the scenarios and the tests.
 */
export function fakeTransaction(fields: Partial<BankTransaction> = {}): BankTransaction {
  return {
    entryReference: "fake-entry-1",
    amount: { currency: "PLN", amount: "10.00" },
    creditDebit: "DBIT",
    status: "BOOK",
    bookingDate: "2025-03-03",
    valueDate: null,
    transactionDate: null,
    remittanceInformation: [],
    creditorName: null,
    debtorName: null,
    referenceNumber: null,
    merchantCategoryCode: null,
    ...fields,
  };
}

/** A closing booked balance of `amount`. */
function fakeBalance(amount: string, currency = "PLN"): BankBalance {
  return {
    name: "saldo",
    amount: { currency, amount },
    balanceType: "CLBD",
    referenceDate: "2025-03-31",
    lastChangeDateTime: null,
  };
}

/** 180 days, the longest consent of most banks. */
const CONSENT_180_DAYS = 180 * 24 * 60 * 60;
/** 90 days. */
const CONSENT_90_DAYS = 90 * 24 * 60 * 60;

/**
 * The session of the connection to "bank 1" that the fixtures of the browser
 * tests write (`e2e/fixtures/banking.ts`), with the IDs of its accounts in
 * that session: a scenario that downloads from that connection knows them.
 */
export const FIXTURE_BANK_1_SESSION_ID = "00000000-0000-4000-8000-00000000f001";
export const FIXTURE_BANK_1_ACCOUNT_UID = "00000000-0000-4000-8000-00000000f101";
/** The ID in that session of the business account of "bank 1", which is never downloaded. */
export const FIXTURE_BANK_1_BUSINESS_ACCOUNT_UID = "00000000-0000-4000-8000-00000000f102";

/**
 * Bank 1 asks for the headers about the user present and has a private and a
 * business account; bank 2 asks for none and has accounts in PLN and EUR. The
 * transactions are booked in March 2025, a month no other browser test books
 * in. Each account gives a made-up closing booked balance. The connection of
 * the fixtures to "bank 1" is known to the fake from the start, so "Pobierz
 * teraz" on it downloads the two operations of "konto 1" and its balance.
 */
function defaultScenario(): FakeBankData {
  const data: FakeBankData = {
    banks: [
      {
        name: "bank 1",
        country: "PL",
        maximumConsentValiditySeconds: CONSENT_180_DAYS,
        requiredPsuHeaders: ["psu-ip-address", "psu-user-agent"],
        psuTypes: ["personal", "business"],
        beta: false,
        accounts: [
          {
            identificationHash: "fake-bank-1-account-1",
            name: "konto 1",
            accountNumber: "TEST 0000 0000 0000 0001",
            currency: "PLN",
            usage: "private",
            transactions: [
              fakeTransaction({
                entryReference: "fake-bank-1-entry-1",
                amount: { currency: "PLN", amount: "42.50" },
                bookingDate: "2025-03-03",
                transactionDate: "2025-03-02",
                remittanceInformation: ["zakupy 1"],
                creditorName: "sklep 1",
              }),
              fakeTransaction({
                entryReference: "fake-bank-1-entry-2",
                amount: { currency: "PLN", amount: "1500.00" },
                creditDebit: "CRDT",
                bookingDate: "2025-03-05",
                remittanceInformation: ["wpływ 1"],
                debtorName: "nadawca 1",
              }),
              // Skipped: not booked yet, and without an ID of the entry.
              fakeTransaction({
                entryReference: "fake-bank-1-entry-3",
                status: "PDNG",
                bookingDate: null,
                transactionDate: "2025-03-07",
              }),
              fakeTransaction({
                entryReference: null,
                amount: { currency: "PLN", amount: "5.00" },
                bookingDate: "2025-03-06",
              }),
            ],
            balances: [fakeBalance("1234.56")],
          },
          {
            identificationHash: "fake-bank-1-account-2",
            name: "konto firmowe 1",
            accountNumber: "TEST 0000 0000 0000 0002",
            currency: "PLN",
            usage: "business",
            transactions: [],
            balances: [fakeBalance("100.00")],
          },
        ],
      },
      {
        name: "bank 2",
        country: "PL",
        maximumConsentValiditySeconds: CONSENT_90_DAYS,
        requiredPsuHeaders: [],
        psuTypes: ["personal"],
        beta: false,
        accounts: [
          {
            identificationHash: "fake-bank-2-account-1",
            name: "konto 2",
            accountNumber: "TEST 0000 0000 0000 0003",
            currency: "PLN",
            usage: "private",
            transactions: [
              fakeTransaction({
                entryReference: "fake-bank-2-entry-1",
                amount: { currency: "PLN", amount: "19.99" },
                bookingDate: "2025-03-10",
                remittanceInformation: ["zakupy 2"],
                creditorName: "sklep 2",
              }),
            ],
            balances: [fakeBalance("250.00")],
          },
          {
            identificationHash: "fake-bank-2-account-2",
            name: "konto 3",
            accountNumber: "TEST 0000 0000 0000 0004",
            currency: "EUR",
            usage: "unknown",
            transactions: [
              fakeTransaction({
                entryReference: "fake-bank-2-entry-2",
                amount: { currency: "EUR", amount: "7.00" },
                bookingDate: "2025-03-11",
              }),
            ],
            balances: [fakeBalance("70.00", "EUR")],
          },
        ],
      },
    ],
  };
  const bank1 = data.banks[0];
  data.sessions = [
    {
      sessionId: FIXTURE_BANK_1_SESSION_ID,
      bank: bank1.name,
      country: bank1.country,
      validUntil: new Date(Date.now() + CONSENT_180_DAYS * 1000).toISOString(),
      accountUids: {
        [bank1.accounts[0].identificationHash]: FIXTURE_BANK_1_ACCOUNT_UID,
        [bank1.accounts[1].identificationHash]: FIXTURE_BANK_1_BUSINESS_ACCOUNT_UID,
      },
    },
  ];
  return data;
}

/**
 * For the manual check of the migrated history: "bank 1" gives, for its
 * private account (assigned in the fixtures to the account "bank 1"), the two
 * operations the fixtures moved over from the old version as downloaded from
 * "bank 1" ("Duplikat z banku" and "Faktura firmowa"), with the same IDs of
 * the entry, data and description, three new ones booked after them, one not
 * booked yet and one without an ID. The connection of the fixtures is known
 * to the fake from the start, as in the default scenario. The first
 * download gives 7 transactions: 3 new, 2 already there, 0 to decide, 2
 * skipped (1 pending, 1 without an ID).
 * A second one asks only from two weeks before the day the first one ended,
 * so on any day after early May 2026 it gets none: 0 new.
 */
function migratedScenario(): FakeBankData {
  const data = defaultScenario();
  const bank1 = data.banks[0];
  bank1.accounts[0].transactions = [
    // As moved over in `e2e/fixtures/transactions.ts`.
    fakeTransaction({
      entryReference: "fake-migrated-entry-1",
      amount: { currency: "PLN", amount: "77.00" },
      bookingDate: "2026-03-03",
      remittanceInformation: ["Duplikat z banku"],
    }),
    fakeTransaction({
      entryReference: "fake-migrated-entry-2",
      amount: { currency: "PLN", amount: "500.00" },
      bookingDate: "2026-03-08",
      transactionDate: "2026-03-07",
      remittanceInformation: ["Faktura firmowa"],
    }),
    // New, after the last migrated one.
    fakeTransaction({
      entryReference: "fake-new-entry-1",
      amount: { currency: "PLN", amount: "35.20" },
      bookingDate: "2026-04-20",
      remittanceInformation: ["zakupy 3"],
      creditorName: "sklep 3",
    }),
    fakeTransaction({
      entryReference: "fake-new-entry-2",
      amount: { currency: "PLN", amount: "2000.00" },
      creditDebit: "CRDT",
      bookingDate: "2026-04-22",
      remittanceInformation: ["wpływ 2"],
      debtorName: "nadawca 2",
    }),
    fakeTransaction({
      entryReference: "fake-new-entry-3",
      amount: { currency: "PLN", amount: "12.99" },
      bookingDate: "2026-05-02",
      remittanceInformation: ["zakupy 4"],
    }),
    // Skipped: not booked yet, and without an ID of the entry.
    fakeTransaction({
      entryReference: "fake-new-entry-4",
      status: "PDNG",
      bookingDate: null,
      transactionDate: "2026-05-03",
    }),
    fakeTransaction({
      entryReference: null,
      amount: { currency: "PLN", amount: "5.00" },
      bookingDate: "2026-05-01",
    }),
  ];
  return data;
}

/**
 * For the manual check of the operations to decide on: "bank 1" gives, for
 * the private account of the connection of the fixtures (assigned to the
 * account "bank 1"), three operations the download puts aside for a decision,
 * one of each reason, and gives every operation whatever dates are asked, so
 * a later download sees them again:
 *
 * - changed: "Duplikat z banku" (`fake-migrated-entry-1`), moved over from the
 *   old version at 77,00 zł, now 79,00 zł;
 * - uncertain: "zakupy 5" (`fake-held-entry-1`), 15,00 zł booked on
 *   05.03.2026, unknown, and not later than the last operation the old
 *   version downloaded from "bank 1" (08.03.2026);
 * - like one added by hand: "zakupy 6" (`fake-held-entry-2`), 64,30 zł booked
 *   on 15.04.2026, which waits only once the tester has added by hand, before
 *   the download, an expense of 64,30 zł booked on 14.04.2026 on the account
 *   "bank 1"; without it the download adds it as new.
 *
 * "Faktura firmowa" (`fake-migrated-entry-2`) comes as moved over, so it is
 * already there. The first download gives 4 transactions: 0 new, 1 already
 * there, 3 to decide (2 without the transaction added by hand: 1 new).
 */
function heldScenario(): FakeBankData {
  const data = migratedScenario();
  const account = data.banks[0].accounts[0];
  account.wholeHistory = true;
  account.transactions = [
    fakeTransaction({
      entryReference: "fake-migrated-entry-1",
      amount: { currency: "PLN", amount: "79.00" },
      bookingDate: "2026-03-03",
      remittanceInformation: ["Duplikat z banku"],
    }),
    fakeTransaction({
      entryReference: "fake-migrated-entry-2",
      amount: { currency: "PLN", amount: "500.00" },
      bookingDate: "2026-03-08",
      transactionDate: "2026-03-07",
      remittanceInformation: ["Faktura firmowa"],
    }),
    fakeTransaction({
      entryReference: "fake-held-entry-1",
      amount: { currency: "PLN", amount: "15.00" },
      bookingDate: "2026-03-05",
      remittanceInformation: ["zakupy 5"],
    }),
    fakeTransaction({
      entryReference: "fake-held-entry-2",
      amount: { currency: "PLN", amount: "64.30" },
      bookingDate: "2026-04-15",
      transactionDate: "2026-04-14",
      remittanceInformation: ["zakupy 6"],
      creditorName: "sklep 6",
    }),
  ];
  return data;
}

/** 10 days: within the warning before the end of a consent (14 days). */
const CONSENT_10_DAYS = 10 * 24 * 60 * 60;

/**
 * For the manual check of a consent that ends soon: "bank 2" gives a consent
 * of 10 days only, so a connection to it shows the warning before the end of
 * its consent at once, and "Połącz ponownie" renews it for 10 days again.
 * Everything else is the default scenario.
 */
function expiringScenario(): FakeBankData {
  const data = defaultScenario();
  data.banks[1].maximumConsentValiditySeconds = CONSENT_10_DAYS;
  return data;
}

/**
 * The scenarios of made-up data by name, each a function so every fake starts
 * from its own copy. `FAKE_BANK_SCENARIO` of the fake HTTP intermediary picks
 * one; `default` without it.
 */
export const FAKE_BANK_SCENARIOS = {
  default: defaultScenario,
  migrated: migratedScenario,
  held: heldScenario,
  expiring: expiringScenario,
} satisfies Record<string, () => FakeBankData>;

export type FakeBankScenarioName = keyof typeof FAKE_BANK_SCENARIOS;

export function isFakeBankScenarioName(value: string): value is FakeBankScenarioName {
  return Object.hasOwn(FAKE_BANK_SCENARIOS, value);
}
