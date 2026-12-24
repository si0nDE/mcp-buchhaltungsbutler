import type { BBClient } from "../bb-client/client.js";
import { openReceiptRows, type OpenReceipt } from "./liquidity.js";
import { PERSONENKONTO_MIN } from "./bhb-systematik.js";
import { accountBalance, cents, readAll, type MonthEndResult } from "./month-end.js";
import { UST_VA_ACCOUNTS } from "./ustva-mapping.js";
import { analyzeReceiptsAndPostings } from "./vat-audit.js";

// Zusätzliche Prüfungen für get_closing_checklist, soweit sie sich aus API-Daten ableiten lassen (nur lesend). Grundlage sind die
// Hinweise des Cockpits zu den Aufgaben (gelesen am 24.12.2026 an einem Testkonto mit Debitoren und Kreditoren). Konten werden über
// ihren Namen im Kontenplan gefunden, nicht über feste Nummern: dieselbe Nummer bedeutet in SKR03 und SKR04 Verschiedenes.
// Alle Befunde hier sind "zu klären" und sperren das Festschreiben nicht: ein Restsaldo oder eine überfällige Rechnung ist kein Buchungsfehler.

type Row = Record<string, unknown>;
type Raw = MonthEndResult["rohdaten"];

export type CheckKey =
  | "zahlungen_ohne_beleg"
  | "ueberfaellig_ausgang"
  | "ueberfaellig_eingang"
  | "anzahlungen"
  | "lohnkonten"
  | "doppelbuchungen"
  | "vorsteuer_direkt"
  | "zm_ust_idnr";

export interface CheckOutcome {
  status: "geprueft_ok" | "auffaellig" | "offen" | "keine_daten";
  detail: Record<string, unknown>;
}

const DETAIL_CAP = 50;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
const day = (v: unknown) => str(v).slice(0, 10);
const debit = (p: Row) => Number(p.debit_postingaccount_number);
const credit = (p: Row) => Number(p.credit_postingaccount_number);
const touches = (p: Row, accounts: Set<number>) => accounts.has(debit(p)) || accounts.has(credit(p));
const receiptIds = (p: Row) => [p.receipt_id_by_customer, ...str(p.receipts_assigned_ids_by_customer).split(",")].map(str).filter((x) => x !== "" && x !== "0");
const list = <T>(rows: T[]) => ({ anzahl: rows.length, liste: rows.slice(0, DETAIL_CAP) });

// Ohne Datum (in der Praxis nicht gesehen) zählt eine Zeile mit, statt still zu fehlen.
export const inRange = (v: unknown, from: string, to: string) => {
  const d = day(v);
  return d === "" || (d >= from && d <= to);
};

export function accountsByName(accounts: Row[], pattern: RegExp): Array<{ konto: number; name: string }> {
  return accounts
    .map((a) => ({ konto: Number(a.postingaccount_number), name: str(a.name) }))
    .filter((a) => Number.isFinite(a.konto) && pattern.test(a.name));
}

const ANZAHLUNGEN = /^erhaltene anzahlungen/i;
const LOHNKONTEN =
  /^(verbindlichkeiten (aus lohn|im rahmen der sozialen sicherheit|aus vermögensbildung)|voraussichtliche beitragsschuld|verrechnungskonto lohn|lohn- und gehaltsverrechnung|lohnverrechnung)/i;
const GESELLSCHAFTER = /gesellschafter/i;
const VORSTEUER = /vorsteuer/i;
const ZM_ERLOESE = /^(umsätze|erlöse|erlösschmälerungen|gewährte skonti|steuerfreie)/i;
const ZM_KENNZIFFERN = new Set([21, 41, 42]);

export function paymentsWithoutReceipt(raw: Raw, transferAccounts: Set<number>, cashAccounts: Set<number> = new Set()): CheckOutcome {
  if (raw.zahlungen.length === 0) return { status: "keine_daten", detail: { hinweis: "Im Zeitraum gibt es keine Zahlungen." } };
  const byTx = new Map<number, Row[]>();
  for (const p of raw.buchungen_ab_jahresanfang) {
    if (str(p.transaction_id_by_customer) === "") continue;
    const id = Number(p.transaction_id_by_customer);
    byTx.set(id, [...(byTx.get(id) ?? []), p]);
  }
  // Umbuchung zwischen Gesellschafterkonten: es fließt kein Geld über Bank oder Kasse, also gibt es keinen Beleg dazu. Eine Zahlung
  // von der Bank an Gesellschafter bleibt in der Liste.
  const internal = new Set([...transferAccounts, ...accountsByName(raw.konten, GESELLSCHAFTER).map((a) => a.konto)].filter((n) => !cashAccounts.has(n)));
  const isCarryForward = (p: Row) => [debit(p), credit(p)].some((n) => n >= 9000 && n <= 9099);
  let umbuchungen = 0;
  let vortraege = 0;
  const rows: Row[] = [];
  for (const t of raw.zahlungen) {
    const postings = byTx.get(Number(t.id_by_customer)) ?? [];
    if (postings.some((p) => receiptIds(p).length > 0)) continue;
    if (postings.length > 0 && postings.every(isCarryForward)) {
      vortraege++;
      continue;
    }
    // Umbuchung zwischen eigenen Konten: Soll und Haben sind beide Zahlungs- oder Geldtransitkonten.
    if (postings.length > 0 && [transferAccounts, internal].some((own) => postings.every((p) => own.has(debit(p)) && own.has(credit(p))))) {
      umbuchungen++;
      continue;
    }
    rows.push({
      id_by_customer: t.id_by_customer,
      to_from: t.to_from,
      amount: t.amount,
      booking_date: day(t.booking_date),
      gebucht: postings.length > 0,
      ...(postings.length > 0 ? { buchungskonten: [...new Set(postings.flatMap((p) => [debit(p), credit(p)]))] } : {}),
    });
  }
  return {
    status: rows.length === 0 ? "geprueft_ok" : "offen",
    detail: {
      ...list(rows),
      umbuchungen_ausgenommen: umbuchungen,
      vortraege_ausgenommen: vortraege,
      hinweis: "Bankgebühren, Zinsen, Steuern und Löhne brauchen oft keinen Beleg; das entscheidet der Nutzer. Bei ungebuchten Zahlungen (gebucht: false) kann ein Beleg schon zugeordnet sein, die Buchungsliste zeigt das nicht.",
    },
  };
}

// Bis zu diesem Anteil ist ein Rest einer bezahlten Rechnung meist Skonto oder eine Gebühr, kein offener Posten.
const KLEINER_REST = 0.05;

// Teilbezahlt laut BHB: payment_status "unpaid" enthält diese Belege nicht. amount_paid ist auch bei bezahlten Belegen teils 0
// (z. B. Ausgleich über freie Buchungen); 0 sagt deshalb nichts und zählt nicht als offen.
export function partlyPaidReceipts(receipts: Row[], unpaid: Row[]): Row[] {
  const known = new Set(unpaid.map((r) => str(r.id_by_customer)));
  return receipts.filter((r) => {
    const paid = Math.abs(cents(r.amount_paid));
    return !known.has(str(r.id_by_customer)) && paid > 0 && paid < Math.abs(cents(r.amount));
  });
}

const restOf = (r: Row): Row => {
  const paid = Math.abs(cents(r.amount_paid)) || 0;
  const amount = cents(r.amount);
  return amount > 0 && paid < amount ? { ...r, amount: (amount - paid) / 100 } : r;
};

// Belege, die auf einem Debitor oder Kreditor gebucht sind: Nur dort zeigt ein Rest sicher einen offenen Posten.
export function receiptsOnPersonalAccounts(postings: Row[]): Set<string> {
  return new Set(postings.filter((p) => debit(p) >= PERSONENKONTO_MIN || credit(p) >= PERSONENKONTO_MIN).flatMap(receiptIds));
}

export function overdueReceipts(unpaid: Row[], asOf: string, partlyPaid: Row[] = [], onPersonal: Set<string> = new Set()): CheckOutcome {
  const unclear = partlyPaid.filter((r) => cents(restOf(r).amount) <= cents(r.amount) * KLEINER_REST || !onPersonal.has(str(r.id_by_customer)));
  const partly = partlyPaid.filter((r) => !unclear.includes(r));
  const open = openReceiptRows([...unpaid, ...partly].map(restOf), asOf).filter((r) => r.betrag > 0);
  const unclearRests = openReceiptRows(unclear.map(restOf), asOf).filter((r) => r.betrag > 0);
  // Ein Platzhalter wie 0000-00-00 ist keine Fälligkeit, sonst wäre der Beleg seit zweitausend Jahren überfällig.
  const hasDue = (r: OpenReceipt) => r.faellig !== null && r.faellig >= "1990" && r.tage_ueberfaellig !== null;
  const overdue = open.filter((r) => hasDue(r) && r.tage_ueberfaellig! > 0);
  const noDue = open.filter((r) => !hasDue(r));
  const sum = (rows: OpenReceipt[]) => rows.reduce((s, r) => s + cents(r.betrag), 0) / 100;
  return {
    status: overdue.length > 0 ? "auffaellig" : noDue.length > 0 || unclearRests.length > 0 ? "offen" : "geprueft_ok",
    detail: {
      offen: open.length,
      summe_offen: sum(open),
      ueberfaellig: { ...list(overdue), summe: sum(overdue) },
      ohne_faelligkeit: list(noDue),
      teilbezahlt: partly.filter((r) => cents(r.amount) > 0).length,
      reste_zu_pruefen: list(unclearRests),
      hinweis: `Belege mit Belegdatum bis ${asOf}, die heute noch ganz oder teilweise unbezahlt sind (betrag = offener Rest); Fälligkeit gemessen am ${asOf}. Seither bezahlte Belege fehlen hier. reste_zu_pruefen: Reste bis 5 % (oft Skonto oder Gebühren) und Reste ohne Buchung auf Debitor oder Kreditor im gelesenen Zeitraum (z. B. mit einer Gutschrift verrechnet). Gutschriften sind nicht enthalten.`,
    },
  };
}

export function balancesByName(raw: Raw, to: string, pattern: RegExp): { salden: Array<{ konto: number; name: string; saldo: number; buchungen: number }>; bewegt: boolean } {
  const rows = raw.buchungen_ab_jahresanfang.filter((p) => inRange(p.date, raw.buchungen_ab, to));
  const salden = accountsByName(raw.konten, pattern).map((a) => {
    const own = rows.filter((p) => debit(p) === a.konto || credit(p) === a.konto);
    return { ...a, saldo: accountBalance(own, a.konto), buchungen: own.length };
  });
  return { salden, bewegt: salden.some((s) => s.buchungen > 0) };
}

function zeroBalance(raw: Raw, to: string, pattern: RegExp, emptyMeansNoData: boolean): CheckOutcome {
  const { salden, bewegt } = balancesByName(raw, to, pattern);
  const hinweis =
    `Saldo = Soll minus Haben aus den Buchungen vom ${raw.buchungen_ab} bis ${to}. Ein Saldovortrag zählt nur, wenn er als Buchung vorliegt. ` +
    "Ein Restsaldo ist kein automatischer Fehler, muss aber erklärbar sein.";
  if (salden.length === 0) return { status: "offen", detail: { hinweis: "Keine passenden Konten im Kontenplan gefunden." } };
  if (!bewegt && emptyMeansNoData) return { status: "keine_daten", detail: { salden, hinweis: "Auf diesen Konten gibt es keine Buchungen." } };
  return { status: salden.some((s) => Math.abs(s.saldo) >= 0.005) ? "auffaellig" : "geprueft_ok", detail: { salden, hinweis } };
}

export function payrollBalances(raw: Raw, to: string, payrollExpected: boolean): CheckOutcome {
  const r = zeroBalance(raw, to, LOHNKONTEN, true);
  if (r.status === "keine_daten" && payrollExpected) {
    return { status: "auffaellig", detail: { ...r.detail, hinweis: "Laut Angabe gibt es Löhne, auf den Lohnverrechnungskonten ist aber nichts gebucht: Fehlt der Lohnimport?" } };
  }
  return r;
}

// Vorsteuer entsteht normalerweise über den Steuerschlüssel am Aufwandskonto. Eine Buchung direkt auf ein Vorsteuerkonto braucht
// einen Beleg mit ausgewiesener Steuer. Einfuhrumsatzsteuer (Kz 62) wird immer direkt gebucht und steht deshalb getrennt.
export function directInputVat(raw: Raw, from: string, to: string): CheckOutcome {
  const month = raw.buchungen_ab_jahresanfang.filter((p) => inRange(p.date, from, to));
  if (month.length === 0) return { status: "keine_daten", detail: { hinweis: "Im Zeitraum gibt es keine Buchungen." } };
  const numbers = (kz62: boolean) => new Set(UST_VA_ACCOUNTS.filter(([, , , kz]) => (kz === 62) === kz62).flatMap(([a, b]) => [a, b]));
  const vst = new Set(accountsByName(raw.konten, VORSTEUER).map((a) => a.konto).filter((n) => numbers(false).has(n)));
  const eust = new Set(accountsByName(raw.konten, /einfuhrumsatzsteuer/i).map((a) => a.konto).filter((n) => numbers(true).has(n)));
  if (vst.size === 0) return { status: "offen", detail: { hinweis: "Keine Vorsteuerkonten im Kontenplan gefunden." } };
  const show = (p: Row) => ({
    id_by_customer: p.id_by_customer,
    date: day(p.date),
    postingtext: p.postingtext,
    amount: p.amount,
    soll: debit(p),
    haben: credit(p),
    beleg_vorhanden: receiptIds(p).length > 0,
  });
  const direct = month.filter((p) => touches(p, vst)).map(show);
  return {
    status: direct.length > 0 ? "auffaellig" : "geprueft_ok",
    detail: {
      ...list(direct),
      einfuhrumsatzsteuer: list(month.filter((p) => touches(p, eust)).map(show)),
      hinweis: "Direkt auf ein Vorsteuerkonto gebucht statt über den Steuerschlüssel am Aufwandskonto. Jede Buchung braucht einen Beleg mit ausgewiesener Steuer.",
    },
  };
}

export const euVatIdLooksValid = (v: unknown) => /^(AT|BE|BG|CY|CZ|DK|EE|EL|ES|FI|FR|HR|HU|IE|IT|LT|LU|LV|MT|NL|PL|PT|RO|SE|SI|SK|XI)[A-Z0-9+*]{2,12}$/.test(str(v).toUpperCase().replace(/[\s.-]/g, ""));

export function zmPostings(raw: Raw, from: string, to: string): Row[] {
  const numbers = new Set(UST_VA_ACCOUNTS.filter(([, , , kz]) => ZM_KENNZIFFERN.has(kz)).flatMap(([a, b]) => [a, b]));
  const accounts = new Set(accountsByName(raw.konten, ZM_ERLOESE).map((a) => a.konto).filter((n) => numbers.has(n)));
  return raw.buchungen_ab_jahresanfang.filter((p) => inRange(p.date, from, to) && touches(p, accounts));
}

// Meldepflichtige Umsätze (Kz 21, 41, 42) gegen die USt-IdNr. des Debitors. Ohne Debitor auf der Gegenseite (EÜR) kein Urteil.
export function zmVatIds(raw: Raw, relevant: Row[], debtors: Row[], from: string, to: string): CheckOutcome {
  if (!raw.buchungen_ab_jahresanfang.some((p) => inRange(p.date, from, to))) return { status: "keine_daten", detail: { hinweis: "Im Zeitraum gibt es keine Buchungen." } };
  if (relevant.length === 0) return { status: "geprueft_ok", detail: { buchungen: 0, hinweis: "Keine Buchung auf Erlöskonten für die Zusammenfassende Meldung. Falsch kontierte EU-Umsätze erkennt die Prüfung nicht." } };
  const byAccount = new Map(debtors.map((d) => [Number(d.postingaccount_number), d]));
  const missing = new Map<number, Row>();
  const withoutDebtor: Row[] = [];
  for (const p of relevant) {
    const d = byAccount.get(debit(p)) ?? byAccount.get(credit(p));
    if (!d) withoutDebtor.push({ id_by_customer: p.id_by_customer, date: day(p.date), postingtext: p.postingtext, amount: p.amount });
    else if (!euVatIdLooksValid(d.sales_tax_id_eu)) missing.set(Number(d.postingaccount_number), { konto: Number(d.postingaccount_number), name: d.name, ust_idnr: str(d.sales_tax_id_eu) || null });
  }
  return {
    status: missing.size > 0 ? "auffaellig" : withoutDebtor.length > 0 ? "offen" : "geprueft_ok",
    detail: {
      buchungen: relevant.length,
      ust_idnr_fehlt_oder_ungueltig: list([...missing.values()]),
      ohne_debitor: list(withoutDebtor),
      hinweis: "Geprüft wird nur das Format der USt-IdNr. in den Stammdaten, nicht ihre Gültigkeit beim BZSt.",
    },
  };
}

// Kein Befund heißt nicht, dass die Kontierung stimmt: ohne Doppelbuchung bleibt die Aufgabe offen.
export function duplicatePostings(raw: Raw): CheckOutcome {
  const { findings } = analyzeReceiptsAndPostings(raw.belege, raw.buchungen_ab_jahresanfang, ["DUP_POSTING"]);
  const rows = findings
    .filter((f) => raw.belege.some((r) => str(r.id_by_customer) === f.receipt_id && str(r.type).includes("inbound")))
    .map((f) => ({ beleg: f.receipt_id, bezeichnung: f.display_ref, buchungen: f.posting_ids, befund: f.fact }));
  return {
    status: rows.length > 0 ? "auffaellig" : "offen",
    detail: { doppelbuchungsverdacht: list(rows), hinweis: "Geprüft sind nur mögliche Doppelbuchungen an Eingangsbelegen. Konto und Steuerschlüssel beurteilt der Nutzer." },
  };
}

export async function runClosingChecks(
  client: BBClient,
  raw: Raw,
  args: { date_from: string; date_to: string },
  opts: { openItems: boolean; payrollExpected: boolean; transferAccounts: Set<number>; cashAccounts: Set<number>; today?: string }
): Promise<{ results: Map<CheckKey, CheckOutcome>; truncated: string[] }> {
  const results = new Map<CheckKey, CheckOutcome>();
  const truncated: string[] = [];

  results.set("zahlungen_ohne_beleg", paymentsWithoutReceipt(raw, opts.transferAccounts, opts.cashAccounts));
  results.set("anzahlungen", zeroBalance(raw, args.date_to, ANZAHLUNGEN, false));
  results.set("lohnkonten", payrollBalances(raw, args.date_to, opts.payrollExpected));
  results.set("doppelbuchungen", duplicatePostings(raw));
  results.set("vorsteuer_direkt", directInputVat(raw, args.date_from, args.date_to));

  if (opts.openItems) {
    // Im laufenden Monat liegt das Monatsende in der Zukunft: Was heute noch nicht fällig ist, ist nicht überfällig.
    const today = opts.today ?? new Date().toISOString().slice(0, 10);
    const asOf = today < args.date_to ? today : args.date_to;
    // Teilbezahlte Belege liefert nur die Abfrage ohne payment_status; gelesen wird ab Beginn des Vorjahres.
    const since = `${Number(raw.buchungen_ab.slice(0, 4)) - 1}-01-01`;
    const read = (list_direction: "inbound" | "outbound", filter: Row) =>
      readAll(client, "receiptsGet", { list_direction, deleted: false, date_to: args.date_to, ...filter }, 500);
    const [inbound, outbound, allIn, allOut] = await Promise.all([
      read("inbound", { payment_status: "unpaid" }),
      read("outbound", { payment_status: "unpaid" }),
      read("inbound", { date_from: since }),
      read("outbound", { date_from: since }),
    ]);
    if (inbound.truncated) truncated.push("Unbezahlte Eingangsbelege");
    if (outbound.truncated) truncated.push("Unbezahlte Ausgangsrechnungen");
    if (allIn.truncated) truncated.push("Teilbezahlte Eingangsbelege");
    if (allOut.truncated) truncated.push("Teilbezahlte Ausgangsrechnungen");
    const onPersonal = receiptsOnPersonalAccounts(raw.buchungen_ab_jahresanfang);
    results.set("ueberfaellig_eingang", overdueReceipts(inbound.rows, asOf, partlyPaidReceipts(allIn.rows, inbound.rows), onPersonal));
    results.set("ueberfaellig_ausgang", overdueReceipts(outbound.rows, asOf, partlyPaidReceipts(allOut.rows, outbound.rows), onPersonal));
  }

  const relevant = zmPostings(raw, args.date_from, args.date_to);
  let debtors: Row[] = [];
  if (relevant.length > 0) {
    const res = await readAll(client, "settingsGetDebtors", {}, 500);
    if (res.truncated) truncated.push("Debitoren");
    debtors = res.rows;
  }
  results.set("zm_ust_idnr", zmVatIds(raw, relevant, debtors, args.date_from, args.date_to));
  return { results, truncated };
}
