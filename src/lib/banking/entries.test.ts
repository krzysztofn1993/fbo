import { describe, expect, it } from "vitest";

import {
  amountMinor,
  bookingDate,
  classifyEntry,
  composeDescription,
  counterpartyName,
  entryHash,
  FALLBACK_DESCRIPTION,
  maskAccountNumber,
  operationDate,
  pickBalance,
  SKIP_REASONS,
  unreadableVersionHash,
  versionHash,
  withoutControls,
} from "@/lib/banking/entries";
import { fakeTransaction } from "@/lib/banking/fake-provider";
import type { BankBalance } from "@/lib/banking/provider";
import { BankProviderError } from "@/lib/banking/provider-errors";

/** The error `run` throws. */
function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("expected an error");
}

describe("entryHash", () => {
  it("is the SHA-256 of the prefix of the old version, a zero byte and the ID of the entry", () => {
    // sha256("enable-banking-entry-v1\0fake-entry-0001"), computed outside the app.
    expect(entryHash("fake-entry-0001")).toBe(
      "e1a48dd9ee3569b6548d17f1d1d387889c873803ee9447d23f5ad8cda2e24127",
    );
    expect(entryHash("fake-entry-0002")).not.toBe(entryHash("fake-entry-0001"));
  });
});

describe("composeDescription", () => {
  it("joins the remittance information, creditor, debtor and reference number that are not blank", () => {
    expect(
      composeDescription(
        fakeTransaction({
          remittanceInformation: ["zakupy 1", "  ", "linia 2"],
          creditorName: "sklep 1",
          debtorName: " ",
          referenceNumber: "ref-1",
        }),
      ),
    ).toBe("zakupy 1 · linia 2 · sklep 1 · ref-1");
  });

  it("keeps the parts as the bank gives them, untrimmed, as the old version did", () => {
    expect(composeDescription(fakeTransaction({ remittanceInformation: [" zakupy 1 "] }))).toBe(
      " zakupy 1 ",
    );
  });

  it("gives the description of the old version, char for char, when nothing is left", () => {
    expect(composeDescription(fakeTransaction())).toBe("Operacja bankowa");
    expect(FALLBACK_DESCRIPTION).toBe("Operacja bankowa");
    expect(composeDescription(fakeTransaction({ remittanceInformation: ["", "   "] }))).toBe(
      "Operacja bankowa",
    );
  });

  it("cuts the description at 2000 characters", () => {
    const description = composeDescription(
      fakeTransaction({ remittanceInformation: ["x".repeat(1995)], creditorName: "sklep 1" }),
    );
    expect(description).toHaveLength(2000);
    expect(description).toBe(`${"x".repeat(1995)} · sk`);
  });
});

describe("bookingDate and operationDate", () => {
  const dates = { bookingDate: "2025-03-03", valueDate: "2025-03-02", transactionDate: "2025-03-01" };

  it("books on the booking date, else the value date, else the transaction date", () => {
    expect(bookingDate(fakeTransaction(dates))).toBe("2025-03-03");
    expect(bookingDate(fakeTransaction({ ...dates, bookingDate: null }))).toBe("2025-03-02");
    expect(bookingDate(fakeTransaction({ ...dates, bookingDate: null, valueDate: null }))).toBe(
      "2025-03-01",
    );
    expect(
      bookingDate(fakeTransaction({ bookingDate: null, valueDate: null, transactionDate: null })),
    ).toBeNull();
  });

  it("takes the transaction date as the date of the operation, else the value date", () => {
    expect(operationDate(fakeTransaction(dates))).toBe("2025-03-01");
    expect(operationDate(fakeTransaction({ ...dates, transactionDate: null }))).toBe("2025-03-02");
    expect(operationDate(fakeTransaction({ bookingDate: "2025-03-03" }))).toBeNull();
  });
});

describe("amountMinor", () => {
  it("signs the amount by the direction, in the smallest unit of the currency", () => {
    expect(amountMinor(fakeTransaction({ amount: { currency: "PLN", amount: "42.5" } }), "PLN")).toBe(
      -4250n,
    );
    expect(
      amountMinor(
        fakeTransaction({ amount: { currency: "PLN", amount: "1500" }, creditDebit: "CRDT" }),
        "PLN",
      ),
    ).toBe(150000n);
    expect(amountMinor(fakeTransaction({ amount: { currency: "JPY", amount: "1234" } }), "JPY")).toBe(
      -1234n,
    );
    expect(amountMinor(fakeTransaction({ amount: { currency: "PLN", amount: "0.00" } }), "PLN")).toBe(
      0n,
    );
  });

  it("refuses more decimal places than the currency has, instead of rounding", () => {
    for (const [amount, currency] of [
      ["1.234", "PLN"],
      ["1.5", "JPY"],
    ]) {
      const error = thrown(() => amountMinor(fakeTransaction({ amount: { currency, amount } }), currency));
      expect(error).toBeInstanceOf(BankProviderError);
      expect(error).toMatchObject({ kind: "invalid_response", code: "amount_too_precise" });
    }
  });

  it("refuses an amount that is not an unsigned decimal, out of range or in an unknown currency", () => {
    for (const amount of ["-1.00", "1,00", "01.00", "", "1e3", " 1.00"]) {
      expect(
        thrown(() => amountMinor(fakeTransaction({ amount: { currency: "PLN", amount } }), "PLN")),
        JSON.stringify(amount),
      ).toMatchObject({ kind: "invalid_response", code: "amount_invalid" });
    }
    expect(
      thrown(() =>
        amountMinor(fakeTransaction({ amount: { currency: "PLN", amount: "10000000000000.00" } }), "PLN"),
      ),
    ).toMatchObject({ code: "amount_out_of_range" });
    expect(
      thrown(() => amountMinor(fakeTransaction({ amount: { currency: "XAU", amount: "1" } }), "XAU")),
    ).toMatchObject({ code: "amount_currency_unsupported" });
    expect(
      thrown(() => amountMinor(fakeTransaction({ amount: { currency: "EUR", amount: "1" } }), "PLN")),
    ).toMatchObject({ code: "amount_currency_mismatch" });
  });
});

describe("counterpartyName", () => {
  const parties = { creditorName: " sklep 1 ", debtorName: "nadawca 1" };

  it("is the creditor of an outflow and the debtor of an inflow, trimmed", () => {
    expect(counterpartyName(fakeTransaction({ ...parties, creditDebit: "DBIT" }))).toBe("sklep 1");
    expect(counterpartyName(fakeTransaction({ ...parties, creditDebit: "CRDT" }))).toBe("nadawca 1");
  });

  it("is null when the bank gives no name or a blank one", () => {
    expect(counterpartyName(fakeTransaction({ debtorName: "nadawca 1" }))).toBeNull();
    expect(counterpartyName(fakeTransaction({ creditorName: "   " }))).toBeNull();
  });

  it("is cut at 200 characters", () => {
    expect(counterpartyName(fakeTransaction({ creditorName: "s".repeat(250) }))).toBe(
      "s".repeat(200),
    );
  });
});

describe("maskAccountNumber", () => {
  it("keeps the last four characters of the number without spaces", () => {
    expect(maskAccountNumber("TEST 0000 0000 0000 1234")).toBe("**** **** **** 1234");
    expect(maskAccountNumber("TEST00001234")).toBe("**** **** **** 1234");
  });

  it("is null without a number", () => {
    expect(maskAccountNumber(null)).toBeNull();
    expect(maskAccountNumber(undefined)).toBeNull();
    expect(maskAccountNumber("  ")).toBeNull();
  });
});

describe("versionHash", () => {
  const data = { bookingDate: "2025-03-03", amountMinor: -4250n, description: "zakupy 1 · sklep 1" };

  it("is the SHA-256 of the prefix, the booking date, the amount and the description, separated by zero bytes", () => {
    // sha256("fbo-bank-version-v1\0" + "2025-03-03\0-4250\0zakupy 1 · sklep 1"), computed outside the app.
    expect(versionHash(data)).toBe(
      "c2299dfd847ff44ed8b5b914db2862878267655e167468bcce52d668ef2b4c67",
    );
  });

  it("counts no description as an empty one, and changes with every field", () => {
    expect(versionHash({ ...data, description: null })).toBe(versionHash({ ...data, description: "" }));
    const others = [
      versionHash({ ...data, bookingDate: "2025-03-04" }),
      versionHash({ ...data, amountMinor: 4250n }),
      versionHash({ ...data, description: "zakupy 2" }),
    ];
    expect(new Set([versionHash(data), ...others]).size).toBe(4);
  });
});

describe("unreadableVersionHash", () => {
  it("is the SHA-256 of its own prefix, the booking date, the amount as sent and the description, separated by zero bytes", () => {
    // sha256("fbo-bank-unreadable-v1\0" + "2025-03-04\0-10.505\0zakupy 2 · sklep 2"), computed outside the app.
    expect(
      unreadableVersionHash({
        bookingDate: "2025-03-04",
        amountText: "-10.505",
        description: "zakupy 2 · sklep 2",
      }),
    ).toBe("1927e0fc323ba6d457c95c7b2f7a4c976407fb4c1e916eae54545840464b4d92");
  });
});

describe("classifyEntry", () => {
  const account = { currency: "PLN", fetchFrom: null };

  it("gives the data of a booked transaction of the account", () => {
    const tx = fakeTransaction({
      entryReference: "fake-entry-0001",
      amount: { currency: "PLN", amount: "42.50" },
      bookingDate: "2025-03-03",
      transactionDate: "2025-03-02",
      remittanceInformation: ["zakupy 1"],
      creditorName: "sklep 1",
      merchantCategoryCode: "5411",
    });

    expect(classifyEntry(tx, account)).toEqual({
      kind: "candidate",
      entry: {
        entryHash: entryHash("fake-entry-0001"),
        bookingDate: "2025-03-03",
        operationDate: "2025-03-02",
        amountMinor: -4250n,
        description: "zakupy 1 · sklep 1",
        counterpartyName: "sklep 1",
        versionHash: "c2299dfd847ff44ed8b5b914db2862878267655e167468bcce52d668ef2b4c67",
        metadata: { direction: "DBIT", status: "BOOK", merchantCategoryCode: "5411" },
      },
    });
  });

  it("skips a transaction for each reason, in the order of the reasons", () => {
    const skip = (fields: Parameters<typeof fakeTransaction>[0], fetchFrom: string | null = null) =>
      classifyEntry(fakeTransaction(fields), { currency: "PLN", fetchFrom });

    expect(skip({ status: "PDNG", entryReference: null })).toEqual({ kind: "skip", reason: "pending" });
    expect(skip({ entryReference: null })).toEqual({ kind: "skip", reason: "no_reference" });
    expect(skip({ entryReference: "  " })).toEqual({ kind: "skip", reason: "no_reference" });
    expect(skip({ bookingDate: null })).toEqual({ kind: "skip", reason: "no_date" });
    expect(skip({ amount: { currency: "EUR", amount: "0.00" } })).toEqual({
      kind: "skip",
      reason: "currency",
    });
    expect(skip({ amount: { currency: "PLN", amount: "0.00" } })).toEqual({
      kind: "skip",
      reason: "zero_amount",
    });
    expect(skip({ bookingDate: "2025-03-02" }, "2025-03-03")).toEqual({
      kind: "skip",
      reason: "before_start",
    });
    expect(skip({ bookingDate: "2025-03-03" }, "2025-03-03").kind).toBe("candidate");
    expect(SKIP_REASONS).toEqual([
      "pending",
      "no_reference",
      "no_date",
      "currency",
      "zero_amount",
      "before_start",
    ]);
  });

  it("puts an amount it cannot read aside as unreadable, with the amount as the bank sent it", () => {
    const tx = fakeTransaction({
      entryReference: "fake-entry-0002",
      amount: { currency: "PLN", amount: "10.505" },
      bookingDate: "2025-03-04",
      remittanceInformation: ["zakupy 2"],
      creditorName: "sklep 2",
    });

    expect(classifyEntry(tx, account)).toEqual({
      kind: "unreadable",
      entry: {
        entryHash: entryHash("fake-entry-0002"),
        bookingDate: "2025-03-04",
        operationDate: null,
        amountText: "-10.505",
        description: "zakupy 2 · sklep 2",
        counterpartyName: "sklep 2",
        versionHash: unreadableVersionHash({
          bookingDate: "2025-03-04",
          amountText: "-10.505",
          description: "zakupy 2 · sklep 2",
        }),
        metadata: { direction: "DBIT", status: "BOOK", merchantCategoryCode: null },
      },
    });
    // An account in a currency without known decimal places, and an amount
    // that is no decimal, alike; an inflow keeps no sign.
    expect(
      classifyEntry(
        fakeTransaction({ amount: { currency: "RON", amount: "5.00" }, creditDebit: "CRDT" }),
        { currency: "RON", fetchFrom: null },
      ),
    ).toMatchObject({ kind: "unreadable", entry: { amountText: "5.00" } });
    expect(
      classifyEntry(fakeTransaction({ amount: { currency: "PLN", amount: "1e3" } }), account),
    ).toMatchObject({ kind: "unreadable", entry: { amountText: "-1e3" } });
    // Booked before "Pobieraj od", it is skipped as any other.
    expect(
      classifyEntry(fakeTransaction({ amount: { currency: "PLN", amount: "1.234" } }), {
        currency: "PLN",
        fetchFrom: "2025-04-01",
      }),
    ).toEqual({ kind: "skip", reason: "before_start" });
  });

  it("never gives the version of a readable transaction to an unreadable one", () => {
    expect(
      unreadableVersionHash({ bookingDate: "2025-03-04", amountText: "-1050", description: "a" }),
    ).not.toBe(versionHash({ bookingDate: "2025-03-04", amountMinor: -1050n, description: "a" }));
  });
});

describe("withoutControls", () => {
  it("drops control characters from the description and the other party, but not tabs or line breaks", () => {
    const tx = fakeTransaction({
      remittanceInformation: ["zakupy\u00001\u0007", "linia 1\nlinia 2\tkolumna"],
      creditorName: "\u0000sklep 1\u007F",
    });
    expect(composeDescription(tx)).toBe("zakupy1 · linia 1\nlinia 2\tkolumna · sklep 1");
    expect(counterpartyName(tx)).toBe("sklep 1");
    expect(withoutControls("\u0000")).toBe("");
    expect(
      composeDescription(fakeTransaction({ remittanceInformation: ["\u0000"], creditorName: null })),
    ).toBe(FALLBACK_DESCRIPTION);
  });
});

describe("pickBalance", () => {
  /** A made-up balance of `type` in `currency`. */
  const balance = (
    balanceType: string,
    amount: string,
    currency = "PLN",
    referenceDate: string | null = "2025-03-31",
  ): BankBalance => ({
    name: "saldo",
    amount: { currency, amount },
    balanceType,
    referenceDate,
    lastChangeDateTime: null,
  });

  it("takes the closing booked balance, else the closing available one, else the first of the list", () => {
    expect(
      pickBalance(
        [balance("ITAV", "1.00"), balance("CLAV", "2.00"), balance("CLBD", "3.00")],
        "PLN",
      ),
    ).toEqual({
      balance: { amountMinor: 300n, currency: "PLN", balanceType: "CLBD", referenceDate: "2025-03-31" },
      otherCurrencies: [],
    });
    expect(
      pickBalance([balance("ITAV", "1.00"), balance("CLAV", "2.00")], "PLN").balance,
    ).toMatchObject({ balanceType: "CLAV", amountMinor: 200n });
    expect(
      pickBalance([balance("ITAV", "1.00"), balance("XPCD", "2.00", "PLN", null)], "PLN").balance,
    ).toEqual({ amountMinor: 100n, currency: "PLN", balanceType: "ITAV", referenceDate: "2025-03-31" });
  });

  it("reads a negative balance and one without a date", () => {
    expect(pickBalance([balance("CLBD", "-12.34", "PLN", null)], "PLN").balance).toEqual({
      amountMinor: -1234n,
      currency: "PLN",
      balanceType: "CLBD",
      referenceDate: null,
    });
    expect(pickBalance([balance("CLBD", "1500")], "PLN").balance?.amountMinor).toBe(150000n);
  });

  it("skips a balance in another currency than the account, and names the currencies skipped", () => {
    // The closing booked balance is in euro: the available one in PLN is taken.
    expect(
      pickBalance(
        [balance("CLBD", "9.00", "EUR"), balance("CLAV", "2.00"), balance("CLBD", "8.00", "USD")],
        "PLN",
      ),
    ).toEqual({
      balance: { amountMinor: 200n, currency: "PLN", balanceType: "CLAV", referenceDate: "2025-03-31" },
      otherCurrencies: ["EUR", "USD"],
    });
    expect(
      pickBalance([balance("CLBD", "9.00", "EUR"), balance("CLAV", "9.00", "EUR")], "PLN"),
    ).toEqual({ balance: null, otherCurrencies: ["EUR"] });
  });

  it("has nothing to keep when the bank gives no balance", () => {
    expect(pickBalance([], "PLN")).toEqual({ balance: null, otherCurrencies: [] });
  });

  it("refuses an amount it cannot read, as for a transaction, instead of rounding", () => {
    for (const [amount, code] of [
      ["1.234", "amount_too_precise"],
      ["--1.00", "amount_invalid"],
      ["+1.00", "amount_invalid"],
      ["1,00", "amount_invalid"],
      ["-10000000000000.00", "amount_out_of_range"],
    ]) {
      const error = thrown(() => pickBalance([balance("CLBD", amount)], "PLN"));
      expect(error, amount).toBeInstanceOf(BankProviderError);
      expect(error, amount).toMatchObject({ kind: "invalid_response", code });
    }
    expect(thrown(() => pickBalance([balance("CLBD", "1", "XAU")], "XAU"))).toMatchObject({
      code: "amount_currency_unsupported",
    });
  });
});
