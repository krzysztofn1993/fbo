// The made-up connection to a bank that the E2E global setup writes to the
// `_e2e` database: "bank 1" of the default scenario of the fake intermediary
// (`src/lib/banking/fake-provider.ts`), active, with its private account
// assigned to the fixture account "bank 1" and its business account not
// downloaded. Nothing waits for a decision, so the month overview and its
// screenshots do not change. The consent is counted from the moment the setup
// runs (`consentDays`), never a fixed date, which would one day come within
// the warning before its end and change the screenshots.

export type FixtureBankAccount = {
  /** As the fake bank gives it. */
  identificationHash: string;
  name: string;
  maskedNumber: string;
  currency: string;
  usage: "private" | "business" | "unknown";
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
    // Unknown to the fake, which gives sessions of its own.
    sessionId: "00000000-0000-4000-8000-00000000f001",
    consentDays: 180,
    accounts: [
      {
        identificationHash: "fake-bank-1-account-1",
        name: "konto 1",
        maskedNumber: "**** **** **** 0001",
        currency: "PLN",
        usage: "private",
        account: "bank 1",
      },
      {
        identificationHash: "fake-bank-1-account-2",
        name: "konto firmowe 1",
        maskedNumber: "**** **** **** 0002",
        currency: "PLN",
        usage: "business",
      },
    ],
  },
];
