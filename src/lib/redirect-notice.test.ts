import { describe, expect, it } from "vitest";

import type { Answer } from "@/lib/answer-toast";
import {
  fitRedirectNotice,
  NOTICE_NAME_MAX_LENGTH,
  noticeName,
  parseRedirectNotice,
  REDIRECT_NOTICE_COOKIE,
  type RedirectNotice,
  RedirectNoticeSchema,
  redirectNoticeAnswer,
  redirectNoticeDeleteCookie,
  redirectNoticeKey,
  redirectNoticeSetCookie,
  serializeRedirectNotice,
} from "@/lib/redirect-notice";

const AT = 1_767_225_600_000;

/** Every kind with made-up names and counts, and the toast it gives. */
const CASES: [RedirectNotice, Answer][] = [
  [{ kind: "account-created", name: "konto 1" }, { tone: "success", message: "Dodano konto „konto 1”." }],
  [{ kind: "account-saved", name: "konto 1" }, { tone: "success", message: "Zapisano konto „konto 1”." }],
  [{ kind: "account-deleted", name: "konto 1" }, { tone: "success", message: "Usunięto konto „konto 1”." }],
  [
    { kind: "accounts-merged", source: "konto 1", target: "konto 2" },
    { tone: "success", message: "Połączono konto „konto 1” z „konto 2”." },
  ],
  [{ kind: "person-saved", name: "osoba A" }, { tone: "success", message: "Zapisano osobę „osoba A”." }],
  [{ kind: "person-deleted", name: "osoba A" }, { tone: "success", message: "Usunięto osobę „osoba A”." }],
  [{ kind: "tag-saved", name: "wyjazd A" }, { tone: "success", message: "Zapisano tag „wyjazd A”." }],
  [
    { kind: "tag-deleted", name: "wyjazd A", count: 3 },
    { tone: "success", message: "Usunięto tag „wyjazd A” z 3 transakcji." },
  ],
  [
    { kind: "tag-deleted", name: "remont", count: 0 },
    { tone: "success", message: "Usunięto tag „remont”." },
  ],
  [{ kind: "unchanged" }, { tone: "success", message: "Nic się nie zmieniło." }],
  [{ kind: "label-renamed", label: "Paliwo" }, { tone: "success", message: "Zmieniono etykietę na „Paliwo”." }],
  [{ kind: "category-suggestions-updated" }, { tone: "success", message: "Podpowiedzi zaktualizowane." }],
  [
    { kind: "category-suggestions-failed" },
    {
      tone: "warning",
      message:
        "Kategorie zapisane, ale podpowiedzi nie udało się policzyć. Użyj „Zastosuj reguły” na stronie reguł.",
    },
  ],
  [{ kind: "rule-created" }, { tone: "success", message: "Dodano regułę." }],
  [
    { kind: "rule-suggestions-failed" },
    {
      tone: "warning",
      message: "Reguła zapisana, podpowiedzi nie udało się policzyć. Użyj „Zastosuj reguły”.",
    },
  ],
  [
    { kind: "rule-proposal-accepted", created: 3, conflicts: 1 },
    { tone: "success", message: "Utworzono regułę, nowe podpowiedzi: 3, sprzeczne reguły: 1." },
  ],
  [
    { kind: "rule-proposal-suggestions-failed" },
    {
      tone: "warning",
      message:
        "Utworzono regułę, ale podpowiedzi nie udało się policzyć. Użyj „Zastosuj reguły” na stronie reguł.",
    },
  ],
  [
    { kind: "fixed-item-created", name: "czynsz" },
    { tone: "success", message: "Dodano stałą pozycję „czynsz”." },
  ],
  [
    { kind: "fixed-item-deleted", name: "czynsz" },
    { tone: "success", message: "Usunięto stałą pozycję „czynsz”." },
  ],
  [{ kind: "transaction-created" }, { tone: "success", message: "Dodano transakcję." }],
  [{ kind: "transaction-deleted" }, { tone: "success", message: "Usunięto transakcję." }],
  [
    { kind: "transactions-moved", moved: 2, alreadyThere: 0, accountName: "Dom" },
    { tone: "success", message: "Przeniesiono 2 transakcje na konto „Dom”." },
  ],
  [
    { kind: "transactions-moved", moved: 12, alreadyThere: 1, accountName: null },
    { tone: "success", message: "Przeniesiono 12 transakcji. Pominięto 1 transakcję już na tym koncie." },
  ],
  [
    { kind: "transactions-tagged", change: "add", changed: 2, unchanged: 0 },
    { tone: "success", message: "Dodano tagi do 2 transakcji." },
  ],
  [
    { kind: "transactions-tagged", change: "add", changed: 1, unchanged: 3 },
    {
      tone: "success",
      message: "Dodano tagi do 1 transakcji. Pominięto 3 transakcje już z tymi tagami.",
    },
  ],
  [
    { kind: "transactions-tagged", change: "add", changed: 0, unchanged: 3 },
    {
      tone: "success",
      message: "Nic się nie zmieniło: wybrane transakcje mają już te tagi.",
    },
  ],
  [
    { kind: "transactions-tagged", change: "remove", changed: 5, unchanged: 1 },
    {
      tone: "success",
      message: "Zdjęto tagi z 5 transakcji. Pominięto 1 transakcję bez tych tagów.",
    },
  ],
  [
    { kind: "transactions-tagged", change: "remove", changed: 0, unchanged: 1 },
    {
      tone: "success",
      message: "Nic się nie zmieniło: wybrane transakcje nie mają już tych tagów.",
    },
  ],
  [
    { kind: "suggestions-decided", decision: "approve", count: 2 },
    { tone: "success", message: "Zatwierdzono 2 podpowiedzi." },
  ],
  [
    { kind: "suggestions-decided", decision: "reject", count: 1 },
    { tone: "success", message: "Odrzucono 1 podpowiedź. Te same podpowiedzi nie wrócą." },
  ],
  [{ kind: "proposal-refreshed" }, { tone: "success", message: "Odświeżono propozycję." }],
  [{ kind: "proposal-deleted" }, { tone: "success", message: "Usunięto propozycję." }],
  [{ kind: "bank-connected", bank: "bank 1" }, { tone: "success", message: "Połączono z bankiem „bank 1”." }],
  [
    { kind: "bank-disconnected", bank: "bank 1" },
    { tone: "success", message: "Usunięto połączenie z bankiem „bank 1”." },
  ],
  [
    { kind: "bank-authorization-failed", reason: "bank-denied" },
    { tone: "error", message: "Bank nie potwierdził połączenia." },
  ],
];

describe("the notice of a redirect", () => {
  it.each(CASES)("reads %o back from its cookie and builds its toast", (notice, answer) => {
    const payload = parseRedirectNotice(serializeRedirectNotice(notice, AT));
    expect(payload).toEqual({ notice, at: AT });
    expect(payload === null ? null : redirectNoticeAnswer(payload.notice)).toEqual(answer);
  });

  it("covers every kind", () => {
    const kinds = new Set(CASES.map(([notice]) => notice.kind));
    const schemaKinds = RedirectNoticeSchema.options.map((option) => option.shape.kind.value);
    expect([...kinds].sort()).toEqual([...schemaKinds].sort());
  });

  it("reads nothing from a missing, foreign or broken cookie", () => {
    const invalid = [
      undefined,
      "",
      "not json",
      "{",
      "null",
      "[]",
      JSON.stringify({ kind: "unchanged" }),
      JSON.stringify({ notice: { kind: "unchanged" } }),
      JSON.stringify({ notice: { kind: "unchanged" }, at: -1 }),
      JSON.stringify({ notice: { kind: "unchanged" }, at: 1.5 }),
      JSON.stringify({ notice: { kind: "unchanged" }, at: AT, extra: 1 }),
      JSON.stringify({ notice: { kind: "unknown" }, at: AT }),
      JSON.stringify({ notice: { kind: "unchanged", name: "konto 1" }, at: AT }),
      JSON.stringify({ notice: { kind: "account-created" }, at: AT }),
      JSON.stringify({ notice: { kind: "account-created", name: "" }, at: AT }),
      JSON.stringify({
        notice: { kind: "account-created", name: "x".repeat(NOTICE_NAME_MAX_LENGTH + 1) },
        at: AT,
      }),
      JSON.stringify({ notice: { kind: "suggestions-decided", decision: "delete", count: 1 }, at: AT }),
      JSON.stringify({ notice: { kind: "suggestions-decided", decision: "approve", count: -1 }, at: AT }),
      JSON.stringify({
        notice: { kind: "transactions-tagged", change: "replace", changed: 1, unchanged: 0 },
        at: AT,
      }),
      JSON.stringify({ notice: { kind: "bank-authorization-failed", reason: "<script>" }, at: AT }),
    ];
    for (const value of invalid) {
      expect(parseRedirectNotice(value)).toBeNull();
    }
  });

  it("keeps two equal notices set at different times apart", () => {
    const first = parseRedirectNotice(serializeRedirectNotice({ kind: "unchanged" }, AT));
    const second = parseRedirectNotice(serializeRedirectNotice({ kind: "unchanged" }, AT + 1));
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    if (first !== null && second !== null) {
      expect(redirectNoticeKey(first)).toBe(`notice-${AT}`);
      expect(redirectNoticeKey(first)).not.toBe(redirectNoticeKey(second));
    }
  });

  it("cuts a long name by whole characters and marks the cut", () => {
    expect(noticeName("bank 1")).toBe("bank 1");
    const exact = "b".repeat(NOTICE_NAME_MAX_LENGTH);
    expect(noticeName(exact)).toBe(exact);
    const cut = noticeName("b".repeat(NOTICE_NAME_MAX_LENGTH + 5));
    expect(Array.from(cut)).toHaveLength(NOTICE_NAME_MAX_LENGTH);
    expect(cut.endsWith("…")).toBe(true);
    const emoji = Array.from(noticeName("😀".repeat(NOTICE_NAME_MAX_LENGTH + 1)));
    expect(emoji).toHaveLength(NOTICE_NAME_MAX_LENGTH);
    expect(emoji.slice(0, -1).every((character) => character === "😀")).toBe(true);
  });

  it("accepts a name of the longest length in characters, emoji included", () => {
    const name = "😀".repeat(NOTICE_NAME_MAX_LENGTH);
    const value = JSON.stringify({ notice: { kind: "account-deleted", name }, at: AT });
    expect(parseRedirectNotice(value)).toEqual({ notice: { kind: "account-deleted", name }, at: AT });
  });

  it("sets a notice with long names that the page still reads, within the size of a cookie", () => {
    const long = "ą".repeat(250);
    const emoji = "😀".repeat(120);
    const notices: RedirectNotice[] = [
      { kind: "account-deleted", name: long },
      { kind: "fixed-item-created", name: emoji },
      { kind: "accounts-merged", source: emoji.repeat(2), target: emoji.repeat(2) },
      { kind: "transactions-moved", moved: 2, alreadyThere: 0, accountName: long },
      { kind: "label-renamed", label: long },
      { kind: "bank-connected", bank: long },
    ];
    for (const notice of notices) {
      const header = redirectNoticeSetCookie(notice, AT, { secure: true });
      expect(new TextEncoder().encode(header).length).toBeLessThan(4096);
      const value = decodeURIComponent(header.split("; ")[0].slice(REDIRECT_NOTICE_COOKIE.length + 1));
      const payload = parseRedirectNotice(value);
      expect(payload?.notice.kind).toBe(notice.kind);
      expect(payload?.notice).toEqual(fitRedirectNotice(notice));
    }
  });
});

describe("the cookie of a notice", () => {
  it("is set for the whole site for a minute, readable by the page, and Secure on request", () => {
    const header = redirectNoticeSetCookie({ kind: "rule-created" }, AT, { secure: true });
    const [pair, ...attributes] = header.split("; ");
    expect(pair.startsWith(`${REDIRECT_NOTICE_COOKIE}=`)).toBe(true);
    expect(parseRedirectNotice(decodeURIComponent(pair.slice(REDIRECT_NOTICE_COOKIE.length + 1)))).toEqual({
      notice: { kind: "rule-created" },
      at: AT,
    });
    expect(attributes).toEqual(["Path=/", "Max-Age=60", "SameSite=Lax", "Secure"]);
    expect(header).not.toContain("HttpOnly");
    expect(redirectNoticeSetCookie({ kind: "rule-created" }, AT, { secure: false })).not.toContain(
      "Secure",
    );
  });

  it("is deleted by the page with the same path, never as Secure", () => {
    expect(redirectNoticeDeleteCookie()).toBe(`${REDIRECT_NOTICE_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`);
  });
});
