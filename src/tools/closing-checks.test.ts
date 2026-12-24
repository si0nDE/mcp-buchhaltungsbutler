import { describe, expect, it, vi } from "vitest";
import {
  directInputVat,
  duplicatePostings,
  euVatIdLooksValid,
  overdueReceipts,
  partlyPaidReceipts,
  receiptsOnPersonalAccounts,
  paymentsWithoutReceipt,
  payrollBalances,
  runClosingChecks,
  zmPostings,
  zmVatIds,
} from "./closing-checks.js";
import type { BBClient } from "../bb-client/client.js";
import type { MonthEndResult } from "./month-end.js";

// Fiktive Beispieldaten.
type Raw = MonthEndResult["rohdaten"];
const FROM = "2026-10-01";
const TO = "2026-10-31";
const raw = (over: Partial<Raw> = {}): Raw => ({
  belege_ohne_buchung_eingang: [],
  belege_ohne_buchung_ausgang: [],
  belege: [],
  zahlungen: [],
  konten: [],
  buchungen_ab_jahresanfang: [],
  buchungen_ab: "2026-01-01",
  ...over,
});
const P = (id: number, soll: number, haben: number, amount: string, over: Record<string, unknown> = {}) => ({
  id_by_customer: String(id),
  date: "2026-10-10 00:00:00",
  amount,
  debit_postingaccount_number: String(soll),
  credit_postingaccount_number: String(haben),
  receipt_id_by_customer: "",
  transaction_id_by_customer: "",
  receipts_assigned_ids_by_customer: "",
  ...over,
});
const T = (id: number) => ({ id_by_customer: String(id), to_from: "Muster", amount: "-10.00", booking_date: "2026-10-10 00:00:00" });
const K = (nr: number, name: string) => ({ postingaccount_number: String(nr), name });

describe("paymentsWithoutReceipt (A2)", () => {
  it("lists payments without a receipt, skips transfers between own accounts and assigned receipts", () => {
    const r = paymentsWithoutReceipt(
      raw({
        zahlungen: [T(1), T(2), T(3), T(4)],
        buchungen_ab_jahresanfang: [
          P(1, 4930, 1200, "10.00", { transaction_id_by_customer: "1", receipts_assigned_ids_by_customer: "77" }),
          P(2, 1360, 1200, "10.00", { transaction_id_by_customer: "2" }),
          P(3, 4970, 1200, "10.00", { transaction_id_by_customer: "3" }),
        ],
      }),
      new Set([1200, 1360])
    );
    expect(r.status).toBe("offen");
    expect(r.detail).toMatchObject({ anzahl: 2, umbuchungen_ausgenommen: 1 });
    expect(r.detail.liste).toMatchObject([{ id_by_customer: "3", gebucht: true, buchungskonten: [4970, 1200] }, { id_by_customer: "4", gebucht: false }]);
  });

  it("skips carry-forwards and transfers between shareholder accounts, but keeps a bank payment to a shareholder", () => {
    const tx = (id: string) => ({ transaction_id_by_customer: id });
    const r = paymentsWithoutReceipt(
      raw({
        zahlungen: [T(1), T(2), T(3)],
        konten: [K(730, "Verbindlichkeiten gegenüber Gesellschaftern"), K(731, "Auslagen Gesellschafter Muster")],
        buchungen_ab_jahresanfang: [P(1, 731, 730, "10.00", tx("1")), P(2, 1200, 9000, "10.00", tx("2")), P(3, 731, 1200, "10.00", tx("3"))],
      }),
      new Set([1200, 1360, 730]),
      new Set([1200])
    );
    expect(r.detail).toMatchObject({ anzahl: 1, umbuchungen_ausgenommen: 1, vortraege_ausgenommen: 1, liste: [{ id_by_customer: "3" }] });
  });

  it("has nothing to say without payments", () => {
    expect(paymentsWithoutReceipt(raw(), new Set()).status).toBe("keine_daten");
  });
});

describe("overdueReceipts (C6, B7, H0)", () => {
  const R = (id: number, due_date: string | null, amount = "50.00") => ({ id_by_customer: String(id), date: "2026-10-01", due_date, counterparty: "Muster", invoicenumber: `R-${id}`, amount });
  it("measures the due date against the end of the month and ignores credit notes", () => {
    const r = overdueReceipts([R(1, "2026-10-30"), R(2, "2026-10-31"), R(3, "2026-10-02", "-50.00")], TO);
    expect(r.status).toBe("auffaellig");
    expect(r.detail).toMatchObject({ offen: 2, summe_offen: 100, ueberfaellig: { anzahl: 1, summe: 50 } });
  });

  it("adds the open rest of partly paid receipts and keeps small rests apart", () => {
    const all = [
      { ...R(1, "2026-10-02", "100.00"), amount_paid: "40.00" },
      { ...R(2, "2026-10-02", "100.00"), amount_paid: "98.00" },
      { ...R(3, "2026-10-02", "100.00"), amount_paid: "0.00", payment_date: "2026-10-05" },
      { ...R(4, "2026-10-02", "100.00"), amount_paid: "100.00" },
    ];
    const partly = partlyPaidReceipts(all, []);
    expect(partly.map((r) => r.id_by_customer)).toEqual(["1", "2"]);
    const booked = receiptsOnPersonalAccounts([P(1, 10001, 8400, "100.00", { receipt_id_by_customer: "1" }), P(2, 10001, 8400, "100.00", { receipt_id_by_customer: "2" })]);
    const r = overdueReceipts([], TO, partly, booked);
    expect(r.status).toBe("auffaellig");
    expect(r.detail).toMatchObject({ teilbezahlt: 1, ueberfaellig: { anzahl: 1, summe: 60 }, reste_zu_pruefen: { anzahl: 1 } });
    expect(overdueReceipts([], TO, partly.slice(1), booked).status).toBe("offen");
    // Ohne Personenkonto kann der Rest mit einer Gutschrift verrechnet sein: listen, aber nicht als überfällig werten.
    expect(overdueReceipts([], TO, partly)).toMatchObject({ status: "offen", detail: { teilbezahlt: 0, reste_zu_pruefen: { anzahl: 2 } } });
    expect(partlyPaidReceipts(all, [all[0]]).map((r) => r.id_by_customer)).toEqual(["2"]);
  });

  it("measures the running month against today, not against its end", async () => {
    const call = vi.fn((_key: string, params: Record<string, unknown>) =>
      Promise.resolve({ data: params.payment_status === "unpaid" && params.list_direction === "inbound" ? [R(1, "2026-10-20")] : [] })
    );
    const status = async (today: string) =>
      (
        await runClosingChecks({ call } as unknown as BBClient, raw(), { date_from: FROM, date_to: TO }, { openItems: true, payrollExpected: false, transferAccounts: new Set(), cashAccounts: new Set(), today })
      ).results.get("ueberfaellig_eingang")?.status;
    expect(await status("2026-10-15")).toBe("geprueft_ok");
    expect(await status("2026-10-25")).toBe("auffaellig");
    expect(await status("2026-12-01")).toBe("auffaellig");
  });

  it("stays open when the due date is missing or unusable, and passes otherwise", () => {
    expect(overdueReceipts([R(1, null)], TO).status).toBe("offen");
    expect(overdueReceipts([R(1, "0000-00-00")], TO).status).toBe("offen");
    expect(overdueReceipts([R(1, "2026-11-14")], TO).status).toBe("geprueft_ok");
    expect(overdueReceipts([], TO).status).toBe("geprueft_ok");
  });
});

describe("payrollBalances (F4)", () => {
  const konten = [K(1740, "Verbindlichkeiten aus Lohn und Gehalt"), K(1741, "Verbindlichkeiten aus Lohn- und Kirchensteuer"), K(1700, "Sonstige Verbindlichkeiten")];
  it("passes when the accounts are settled and flags a rest", () => {
    const lohn = P(1, 4120, 1740, "2000.00");
    const paid = P(2, 1740, 1200, "2000.00");
    expect(payrollBalances(raw({ konten, buchungen_ab_jahresanfang: [lohn, paid] }), TO, false).status).toBe("geprueft_ok");
    const rest = payrollBalances(raw({ konten, buchungen_ab_jahresanfang: [lohn] }), TO, false);
    expect(rest.status).toBe("auffaellig");
    expect(rest.detail.salden).toMatchObject([{ konto: 1740, saldo: -2000 }, { konto: 1741, saldo: 0 }]);
  });

  it("includes the payroll clearing accounts", () => {
    const clearing = [...konten, K(1755, "Verrechnungskonto Lohn und Gehalt"), K(1756, "Lohn- und Gehaltsverrechnung Muster")];
    for (const nr of [1755, 1756]) {
      const r = payrollBalances(raw({ konten: clearing, buchungen_ab_jahresanfang: [P(1, 4120, 1740, "9.00"), P(2, 1740, 1200, "9.00"), P(3, nr, 1200, "5.00")] }), TO, false);
      expect(r.status).toBe("auffaellig");
    }
  });

  it("ignores postings after the closing month", () => {
    const r = payrollBalances(raw({ konten, buchungen_ab_jahresanfang: [P(1, 4120, 1740, "5.00"), P(2, 1740, 1200, "5.00", { date: "2026-11-02" })] }), TO, false);
    expect(r.status).toBe("auffaellig");
  });

  it("reports a missing payroll import only when there is payroll", () => {
    expect(payrollBalances(raw({ konten }), TO, false).status).toBe("keine_daten");
    expect(payrollBalances(raw({ konten }), TO, true).status).toBe("auffaellig");
  });
});

describe("directInputVat (I2-4)", () => {
  const konten = [K(1576, "Abziehbare Vorsteuer 19%"), K(1588, "Bezahlte Einfuhrumsatzsteuer"), K(4930, "Bürobedarf")];
  it("flags direct postings and keeps Einfuhrumsatzsteuer apart", () => {
    const r = directInputVat(raw({ konten, buchungen_ab_jahresanfang: [P(1, 1576, 1200, "19.00"), P(2, 1588, 1200, "40.00"), P(3, 4930, 1200, "119.00")] }), FROM, TO);
    expect(r.status).toBe("auffaellig");
    expect(r.detail).toMatchObject({ anzahl: 1, liste: [{ id_by_customer: "1", beleg_vorhanden: false }], einfuhrumsatzsteuer: { anzahl: 1 } });
  });

  it("passes when tax only comes from tax keys", () => {
    expect(directInputVat(raw({ konten, buchungen_ab_jahresanfang: [P(3, 4930, 1200, "119.00")] }), FROM, TO).status).toBe("geprueft_ok");
  });
});

describe("zmVatIds (I2-2)", () => {
  // 4130 heißt in SKR03 "Gesetzliche soziale Aufwendungen", in SKR04 ist es ein Dreiecksgeschäft: der Name entscheidet.
  const konten = [K(8125, "Umsätze/Erlöse Lieferungen an Unternehmen in der EU"), K(4130, "Gesetzliche soziale Aufwendungen"), K(8400, "Erlöse 19% USt")];
  const check = (postings: Array<Record<string, unknown>>, debtors: Array<Record<string, unknown>>) => {
    const r = raw({ konten, buchungen_ab_jahresanfang: postings });
    return zmVatIds(r, zmPostings(r, FROM, TO), debtors, FROM, TO);
  };
  it("flags a debtor without a usable VAT id and accepts a valid one", () => {
    const sale = P(1, 10001, 8125, "500.00");
    expect(check([sale], [{ postingaccount_number: "10001", name: "Muster BV", sales_tax_id_eu: "" }]).status).toBe("auffaellig");
    expect(check([sale], [{ postingaccount_number: "10001", name: "Muster BV", sales_tax_id_eu: "NL 123456789B01" }]).status).toBe("geprueft_ok");
  });

  it("gives no verdict without a debtor, and ignores accounts that only share the number", () => {
    expect(check([P(1, 1200, 8125, "500.00")], []).status).toBe("offen");
    expect(check([P(1, 4130, 1742, "500.00")], []).detail.buchungen).toBe(0);
    expect(check([], []).status).toBe("keine_daten");
  });

  it("checks the format only", () => {
    expect(euVatIdLooksValid("ATU12345678")).toBe(true);
    expect(euVatIdLooksValid("DE123456789")).toBe(false);
    expect(euVatIdLooksValid(null)).toBe(false);
  });
});

describe("duplicatePostings (X5, B5)", () => {
  const beleg = { id_by_customer: "9", type: "invoice inbound", date: "2026-10-05", counterparty: "Muster", invoicenumber: "R-9", amount: "119.00" };
  const posting = (id: number) => P(id, 4930, 1200, "119.00", { receipt_id_by_customer: "9", tax_key: "9", vat: "19.00" });
  it("flags a receipt booked twice and otherwise leaves the task to the user", () => {
    expect(duplicatePostings(raw({ belege: [beleg], buchungen_ab_jahresanfang: [posting(1), posting(2)] })).status).toBe("auffaellig");
    expect(duplicatePostings(raw({ belege: [beleg], buchungen_ab_jahresanfang: [posting(1)] })).status).toBe("offen");
  });
});
