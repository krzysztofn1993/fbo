// The bank intermediary as the app uses it: one interface for the pages, the
// downloads and the fakes of the tests, with the data in the shape the app
// needs. The client of Enable Banking (`enable-banking.ts`) checks every
// response with Zod and maps it to these types; the fake (`fake-provider.ts`)
// gives them directly.
//
// IDs of the intermediary (session, account `uid`) are plain strings: they
// are never stored as IDs of the app and never shown. Account numbers are
// here in full only to be masked (`maskAccountNumber` in `entries.ts`).
//
// Loaded by plain `node`, so it imports only relative `.ts` paths and uses
// erasable syntax only.

/** The type of the user at the bank; the app connects private accounts. */
export type PsuType = "personal" | "business";

/**
 * Headers that tell the bank the user is present (`psu-ip-address`,
 * `psu-user-agent`...), passed to the intermediary as they are. A download
 * started by the user sends every header the bank requires or none.
 */
export type PsuHeaders = Readonly<Record<string, string>>;

/** A bank as the intermediary names it. */
export type BankRef = { name: string; country: string };

/** A bank in the list of the intermediary. */
export type BankListing = BankRef & {
  /** The longest consent the bank gives, in seconds (`maximum_consent_validity`). */
  maximumConsentValiditySeconds: number;
  /** The headers about the user present the bank requires; empty when none. */
  requiredPsuHeaders: string[];
  psuTypes: PsuType[];
  beta: boolean;
};

/** Whom an account is for, in the values of the database. */
export type BankAccountUsageValue = "private" | "business" | "unknown";

/** An account of a bank, from a new session or from the details of the account. */
export type ProviderAccount = {
  /** The ID of the account within the current session; null when the bank gives none. */
  uid: string | null;
  /** Stays the same for the account across sessions. */
  identificationHash: string;
  name: string | null;
  /** The IBAN or other number of the account, in full: only to be masked. */
  accountNumber: string | null;
  /** ISO 4217 code in capitals. */
  currency: string;
  usage: BankAccountUsageValue;
};

/** The state of a session of the intermediary. */
export type SessionStatus =
  | "INVALID"
  | "PENDING_AUTHORIZATION"
  | "RETURNED_FROM_BANK"
  | "AUTHORIZED"
  | "EXPIRED"
  | "CLOSED"
  | "REVOKED"
  | "CANCELLED";

/** A session created from the code the bank returned. */
export type CreatedSession = {
  sessionId: string;
  bank: BankRef;
  psuType: PsuType;
  /** ISO date-time with offset: the end of the consent. */
  validUntil: string;
  accounts: ProviderAccount[];
};

/** A session as the intermediary reports it later. */
export type SessionInfo = {
  status: SessionStatus;
  bank: BankRef;
  psuType: PsuType;
  validUntil: string;
  accounts: { uid: string; identificationHash: string }[];
};

/** An amount as the bank gives it: a decimal string, unsigned for a transaction. */
export type BankAmount = { currency: string; amount: string };

/** Whether money came in (`CRDT`) or went out (`DBIT`). */
export type CreditDebit = "CRDT" | "DBIT";

/** A transaction of an account as the bank gives it. */
export type BankTransaction = {
  /** The ID of the entry at the bank; null when the bank gives none. */
  entryReference: string | null;
  amount: BankAmount;
  creditDebit: CreditDebit;
  /** `BOOK` for a booked transaction; others (`PDNG`...) are skipped. */
  status: string;
  /** `YYYY-MM-DD` dates, each null when the bank gives none. */
  bookingDate: string | null;
  valueDate: string | null;
  transactionDate: string | null;
  remittanceInformation: string[];
  creditorName: string | null;
  debtorName: string | null;
  referenceNumber: string | null;
  merchantCategoryCode: string | null;
};

/** A balance of an account as the bank gives it; the amount may be negative. */
export type BankBalance = {
  name: string;
  amount: BankAmount;
  /** As the bank names it, for example `CLBD` or `ITAV`. */
  balanceType: string;
  referenceDate: string | null;
  lastChangeDateTime: string | null;
};

export type StartAuthorizationInput = {
  bank: BankRef;
  /** ISO date-time with offset, at most now + the longest consent of the bank. */
  validUntil: string;
  /** Random, returned by the bank with the code; kept by the app as a hash only. */
  state: string;
  redirectUrl: string;
};

export type AccountRequestOptions = { psuHeaders?: PsuHeaders };

export type ListTransactionsOptions = AccountRequestOptions & {
  /** `YYYY-MM-DD`; without it the bank gives what it has. */
  dateFrom?: string;
  dateTo?: string;
  /**
   * Called before each page after the first; whatever it throws ends the
   * listing there (the time budget of a download, which must not wait for
   * the last of up to `MAX_TRANSACTION_PAGES` pages).
   */
  beforeNextPage?: () => void;
};

/** Every page of the transactions of an account is fetched, up to these limits. */
export const MAX_TRANSACTION_PAGES = 100;
export const MAX_TRANSACTIONS = 20_000;

/**
 * The bank intermediary. Every method throws `BankProviderError`
 * (`provider-errors.ts`) when the intermediary refuses or fails.
 */
export interface BankProvider {
  /** The banks of `country` (ISO 3166 code in capitals). */
  listBanks(country: string): Promise<BankListing[]>;
  /** Starts a sign-in at the bank; the user is sent to `url`. */
  startAuthorization(input: StartAuthorizationInput): Promise<{ url: string }>;
  /** Creates a session from the code the bank returned. */
  createSession(code: string): Promise<CreatedSession>;
  getSession(sessionId: string): Promise<SessionInfo>;
  /** Ends the session and with it the consent. */
  deleteSession(sessionId: string): Promise<void>;
  /**
   * The booked transactions of the account, every page (at most
   * `MAX_TRANSACTION_PAGES` pages and `MAX_TRANSACTIONS` transactions).
   */
  listTransactions(accountUid: string, options?: ListTransactionsOptions): Promise<BankTransaction[]>;
  getBalances(accountUid: string, options?: AccountRequestOptions): Promise<BankBalance[]>;
  getAccountDetails(accountUid: string, options?: AccountRequestOptions): Promise<ProviderAccount>;
}

/**
 * The end of the longest consent the bank gives, from `now`: the consent
 * asked for is always the longest one.
 */
export function longestConsentValidUntil(now: Date, maximumConsentValiditySeconds: number): Date {
  return new Date(now.getTime() + maximumConsentValiditySeconds * 1000);
}
