// The made-up connection to a bank that the E2E global setup writes to the
// `_e2e` database: "bank 1" of the default scenario of the fake intermediary
// (`src/lib/banking/fake-provider.ts`), active, with its private account
// assigned to the fixture account "bank 1" and its business account not
// downloaded. Nothing waits for a decision, so the month overview and its
// screenshots do not change. The consent is counted from the moment the setup
// runs (`consentDays`), never a fixed date, which would one day come within
// the warning before its end and change the screenshots. The session and the
// IDs of both accounts in it are those every scenario of the fake knows, so
// the manual checks can download from this connection. No balance from the
// bank is stored for it, so its page shows none until a download started by
// the user reads one. Both accounts have their ID, as in a real
// session: an account without one is shown as "Brak w banku".

import {
  FIXTURE_BANK_1_ACCOUNT_UID,
  FIXTURE_BANK_1_BUSINESS_ACCOUNT_UID,
  FIXTURE_BANK_1_SESSION_ID,
} from "../../src/lib/banking/fake-provider.ts";

export type FixtureBankAccount = {
  /** As the fake bank gives it. */
  identificationHash: string;
  name: string;
  maskedNumber: string;
  currency: string;
  usage: "private" | "business" | "unknown";
  /** Its ID in the session of the connection; none when left out. */
  providerAccountUid?: string;
  /** A fixture account it downloads into; not downloaded when left out. */
  account?: string;
};

export type FixtureBankConnection = {
  bank: string;
  country: string;
  requiredPsuHeaders: string[];
  sessionId: string;
  /** Days from the setup to the end of the consent. */
  consentDays: number;
  accounts: FixtureBankAccount[];
};

export const fixtureBankConnections: FixtureBankConnection[] = [
  {
    bank: "bank 1",
    country: "PL",
    requiredPsuHeaders: ["psu-ip-address", "psu-user-agent"],
    sessionId: FIXTURE_BANK_1_SESSION_ID,
    consentDays: 180,
    accounts: [
      {
        identificationHash: "fake-bank-1-account-1",
        name: "konto 1",
        maskedNumber: "**** **** **** 0001",
        currency: "PLN",
        usage: "private",
        providerAccountUid: FIXTURE_BANK_1_ACCOUNT_UID,
        account: "bank 1",
      },
      {
        identificationHash: "fake-bank-1-account-2",
        name: "konto firmowe 1",
        maskedNumber: "**** **** **** 0002",
        currency: "PLN",
        usage: "business",
        providerAccountUid: FIXTURE_BANK_1_BUSINESS_ACCOUNT_UID,
      },
    ],
  },
];
