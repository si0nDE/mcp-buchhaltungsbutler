// Pure planning of positions WITHOUT an invoice that belong to the same Bewirtung as a bill with invoice
// (e.g. a dessert paid by a third person who holds the invoice). No API calls, no PDF.
// Risk and source remarks go to `warnings` only; the page data carries facts and the calculation.
import {
  businessNoInvoiceWarnings,
  MISSING_INVOICE_TREATMENT_HELP,
  MISSING_INVOICE_TREATMENTS,
  splitGross,
  type MissingInvoiceTreatment,
} from "./entertainment-policy.js";
import type { AdditionalItemPage } from "./entertainment-receipt-pdf.js";

export const ADDITIONAL_ITEM_STATUSES = ["held_by_third_party"] as const;
export type AdditionalItemStatus = (typeof ADDITIONAL_ITEM_STATUSES)[number];

export const HELD_BY_THIRD_PARTY_TEXT = "Rechnung liegt bei der Person, die bezahlt hat";

export interface AdditionalItemInput {
  description: string;
  gross_amount: number;
  invoice_status: AdditionalItemStatus;
  reason: string;
  price_evidence?: string;
  missing_invoice_treatment?: MissingInvoiceTreatment;
}

export interface PlannedAdditionalItems {
  pages: AdditionalItemPage[];
  gross: number;
  deductible: number;
  nonDeductible: number;
  warnings: string[];
}

const round2 = (value: number) => Math.round(value * 100) / 100;
const money = (value: number) => value.toFixed(2).replace(".", ",");

// `business` false (non-business entertainment type): no 70/30, the amount is fully deductible like the rest.
export function planAdditionalItems(items: readonly AdditionalItemInput[], business: boolean): PlannedAdditionalItems {
  const missing: string[] = [];
  const invalid: string[] = [];
  items.forEach((item, i) => {
    const where = `additional_items_without_invoice[${i}] (${item.description})`;
    if (!item.reason?.trim()) missing.push(`${where}: reason`);
    if (business && item.missing_invoice_treatment === undefined) {
      missing.push(`${where}: missing_invoice_treatment - ${MISSING_INVOICE_TREATMENT_HELP}`);
    }
    if (!(Number.isFinite(item.gross_amount) && item.gross_amount > 0)) invalid.push(`${where}: gross_amount muss größer 0 sein`);
  });
  if (missing.length > 0 || invalid.length > 0) {
    throw new Error(
      [
        missing.length > 0 ? `Pflichtangaben fehlen (alle auf einmal beim Nutzer erfragen): ${missing.join(" | ")}` : "",
        invalid.length > 0 ? `Ungültige Angaben: ${invalid.join(" | ")}` : "",
      ]
        .filter(Boolean)
        .join(" || ")
    );
  }

  const warnings: string[] = [];
  const pages: AdditionalItemPage[] = items.map((item) => {
    const treatment = item.missing_invoice_treatment;
    const split =
      business && treatment ? splitGross(item.gross_amount, treatment) : { deductible: round2(item.gross_amount), nonDeductible: 0 };
    if (business && treatment) warnings.push(...businessNoInvoiceWarnings(treatment).map((w) => `${item.description}: ${w}`));
    return {
      description: item.description,
      gross: round2(item.gross_amount),
      statusText: HELD_BY_THIRD_PARTY_TEXT,
      reason: item.reason.trim(),
      priceEvidence: item.price_evidence?.trim() || undefined,
      deductible: split.deductible,
      nonDeductible: split.nonDeductible,
      treatmentText:
        treatment === "conservative_100_nondeductible"
          ? "Behandlung ohne Rechnung: 100 % nicht abziehbar, keine Vorsteuer."
          : business
            ? "Behandlung ohne Rechnung: Aufteilung 0,70 / 0,30 vom Bruttobetrag, keine Vorsteuer."
            : "Keine Vorsteuer ohne Rechnung.",
    };
  });
  warnings.push(`Positionen ohne Rechnung (${pages.map((p) => `${p.description} ${money(p.gross)} €`).join("; ")}): keine Vorsteuer (§ 15 Abs. 1 Satz 1 Nr. 1 UStG).`);
  return {
    pages,
    gross: round2(pages.reduce((sum, p) => sum + p.gross, 0)),
    deductible: round2(pages.reduce((sum, p) => sum + p.deductible, 0)),
    nonDeductible: round2(pages.reduce((sum, p) => sum + p.nonDeductible, 0)),
    warnings,
  };
}

export { MISSING_INVOICE_TREATMENTS };
