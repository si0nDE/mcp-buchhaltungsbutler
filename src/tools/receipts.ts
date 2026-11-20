import { z } from "zod";
import type { BBClient, BBListResult } from "../bb-client/client.js";
import { receiptDisplayRef } from "../formatting/display-ref.js";
import { trimList } from "../formatting/trim.js";
import { assertDeliveryDate, DATE_DELIVERY_GUIDE } from "./bhb-systematik.js";
import { extractDateCandidates } from "./bewirtung-plausibility.js";
import { downloadFile, type RemoteFileDeps } from "./remote-file.js";
import { countPdfPages, extractReceiptText } from "./receipt-text-extraction.js";
import { defineTool, OBJECT_OUTPUT_SHAPE, ok, type CallToolResult, type ToolDef } from "./types.js";

interface ReceiptGetResult {
  data?: {
    file_content?: string;
    file_type?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

// The API's counterparty filter matches exactly, not as a substring, so a
// caller searching for "Musterfirma" by typing "Muster" gets zero results
// even though matching receipts exist. When counterparty is given, we instead
// sweep every page (dropping counterparty from the request), filter locally,
// and only then apply the caller's limit/offset — otherwise results past the
// first server-side page would be silently missed.
const COUNTERPARTY_SWEEP_PAGE_SIZE = 500;
const COUNTERPARTY_SWEEP_MAX_PAGES = 20;

const LIST_RECEIPTS_OUTPUT_SHAPE = {
  data: z.array(z.record(z.string(), z.unknown())),
  truncated: z
    .boolean()
    .optional()
    .describe(
      `True if the counterparty sweep hit its ${COUNTERPARTY_SWEEP_MAX_PAGES}-page cap before scanning ` +
        "all receipts in range — matches may have been missed. Narrow date_from/date_to and retry."
    ),
};

const SUMMARY_FIELDS = [
  "id_by_customer",
  "type",
  "date",
  "counterparty",
  "amount",
  "invoicenumber",
  "due_date",
  "deleted",
] as const;

const RECEIPT_TYPE = z.enum(["invoice inbound", "invoice outbound", "credit inbound", "credit outbound"]);

const MAX_LISTED_IDS = 10;

// Zwei stille Fehlerquellen beim Auflisten: Belege ohne Datum und date_since_last_modified (in der Praxis fehlten damit neue Belege, Ursache unklar). Nur Hinweise, die Liste bleibt unverändert.
function listReceiptWarnings(
  rows: Array<Record<string, unknown>>,
  filters: { date_since_last_modified?: string }
): string[] {
  const warnings: string[] = [];
  const undated = rows.filter((r) => r.date === null || r.date === undefined || String(r.date).trim() === "");
  if (undated.length > 0) {
    const ids = undated.slice(0, MAX_LISTED_IDS).map((r) => String(r.id_by_customer)).join(", ");
    warnings.push(
      `${undated.length} Beleg(e) ohne Datum in dieser Liste (id_by_customer: ${ids}${undated.length > MAX_LISTED_IDS ? ", ..." : ""}). ` +
        "Vor dem Buchen melden und klären; sie nicht über Datumsfilter suchen."
    );
  }
  if (filters.date_since_last_modified) {
    warnings.push(
      "date_since_last_modified ist für 'was ist neu' nicht verlässlich: beobachtet wurden alte Belege in der Liste, aber 13 neue fehlten " +
        "(Ursache unklar). Neue Belege zusätzlich über counterparty/invoicenumber oder einen ID-Bereich suchen und beide Abfragen vergleichen. " +
        "0 oder auffällig wenige Treffer zuerst als Abfrageproblem behandeln."
    );
  }
  return warnings;
}

// display_ref wird aus den ungekürzten Zeilen gebildet und auch bei der Kurzfassung mitgeliefert.
function withDisplayRefs(rows: Array<Record<string, unknown>>, trimmed: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return trimmed.map((t, i) => ({ display_ref: receiptDisplayRef(rows[i]), ...t }));
}

function withListWarnings(result: CallToolResult, warnings: string[]): CallToolResult {
  if (warnings.length === 0) return result;
  return {
    ...result,
    content: [...result.content, ...warnings.map((text) => ({ type: "text" as const, text: `Warnung: ${text}` }))],
    structuredContent: { ...result.structuredContent, warnings },
  };
}

export function createReceiptsTools(client: BBClient, remote: RemoteFileDeps = {}): [ToolDef, ToolDef, ToolDef, ToolDef, ToolDef, ToolDef, ToolDef] {
  const listShape = {
    list_direction: z
      .enum(["inbound", "outbound", "both"])
      .describe('"both" runs inbound and outbound in one call; every row then carries its direction in list_direction.'),
    payment_status: z.enum(["paid", "unpaid"]).optional(),
    counterparty: z.string().optional(),
    invoicenumber: z.string().optional().describe("Exact invoice number: the duplicate check before creating or uploading a receipt."),
    invoicenumbers: z
      .array(z.string())
      .max(20)
      .optional()
      .describe(
        "Several exact invoice numbers in one call (one lookup per number and direction, run in parallel); rows carry list_direction. " +
          "Numbers without a hit are named in the answer. Overrides invoicenumber, limit/offset do not apply."
      ),
    due_date: z.string().optional().describe("YYYY-MM-DD, receipts with this due date."),
    date_from: z.string().optional(),
    date_to: z.string().optional(),
    id_by_customer_from: z
      .number()
      .int()
      .optional()
      .describe(
        "Exclusive lower bound on id_by_customer (like list_transactions). The BHB API has no such filter for receipts: it is applied " +
          "locally after sweeping all pages of the date window, so combine it with date_from/date_to. Use it to find freshly uploaded " +
          "receipts without date_since_last_modified."
      ),
    id_by_customer_to: z.number().int().optional().describe("Exclusive upper bound, see id_by_customer_from."),
    limit: z.number().int().max(500).default(20),
    offset: z.number().int().default(0),
    deleted: z.boolean().optional(),
    date_since_last_modified: z
      .string()
      .optional()
      .describe("'YYYY-MM-DD HH:MM:SS' (date only = 23:59:59): only receipts changed after that moment - for incremental sync."),
    include_offers: z.boolean().optional().describe("Also include offers (Angebote). Default false."),
    full: z.boolean().default(false),
    order: z
      .object({
        date: z.enum(["ASC", "DESC"]).optional(),
        amount: z.enum(["ASC", "DESC"]).optional(),
        invoicenumber: z.enum(["ASC", "DESC"]).optional(),
        invoicingparty: z.enum(["ASC", "DESC"]).optional(),
        id_by_customer: z
          .enum(["ASC", "DESC"])
          .optional()
          .describe("Local sort after sweeping all pages (not an API sort): DESC lists the newest uploads first. Cannot be combined with the other keys."),
      })
      .optional()
      .describe('Sort order, e.g. {"date": "ASC"} or {"date": "ASC", "amount": "DESC"}.'),
  };

  type ListFilters = Omit<z.infer<z.ZodObject<typeof listShape>>, "list_direction" | "full" | "limit" | "offset" | "counterparty">;

  async function fetchDirection(
    direction: "inbound" | "outbound",
    args: ListFilters & { counterparty?: string; limit?: number; offset?: number }
  ): Promise<{ rows: Record<string, unknown>[]; truncated: boolean }> {
    const { counterparty, limit, offset, id_by_customer_from, id_by_customer_to, ...apiFilters } = args;
    // id_by_customer has no API filter or sort for receipts: both are applied locally on a full sweep.
    const idSort = apiFilters.order?.id_by_customer;
    const filters = idSort && apiFilters.order ? { ...apiFilters, order: undefined } : apiFilters;
    const localId = id_by_customer_from !== undefined || id_by_customer_to !== undefined || idSort !== undefined;
    if (counterparty === undefined && !localId) {
      const result = await client.call<BBListResult>("receiptsGet", {
        ...filters,
        list_direction: direction,
        limit: limit ?? 20,
        offset: offset ?? 0,
      });
      return { rows: result.data, truncated: false };
    }
    const needle = counterparty?.toLowerCase();
    const allRows: Record<string, unknown>[] = [];
    let truncated = false;
    for (let page = 0; page < COUNTERPARTY_SWEEP_MAX_PAGES; page++) {
      const result = await client.call<BBListResult>("receiptsGet", {
        ...filters,
        list_direction: direction,
        limit: COUNTERPARTY_SWEEP_PAGE_SIZE,
        offset: page * COUNTERPARTY_SWEEP_PAGE_SIZE,
      });
      allRows.push(...result.data);
      if (result.data.length < COUNTERPARTY_SWEEP_PAGE_SIZE) break;
      if (page === COUNTERPARTY_SWEEP_MAX_PAGES - 1) truncated = true;
    }
    const idOf = (r: Record<string, unknown>) => Number(r.id_by_customer);
    const matched = allRows
      .filter((r) => needle === undefined || (typeof r.counterparty === "string" && r.counterparty.toLowerCase().includes(needle)))
      .filter((r) => id_by_customer_from === undefined || idOf(r) > id_by_customer_from)
      .filter((r) => id_by_customer_to === undefined || idOf(r) < id_by_customer_to);
    if (idSort) matched.sort((a, b) => (idSort === "DESC" ? idOf(b) - idOf(a) : idOf(a) - idOf(b)));
    return { rows: matched.slice(offset ?? 0, (offset ?? 0) + (limit ?? 20)), truncated };
  }

  async function listOneDirection(
    direction: "inbound" | "outbound",
    args: ListFilters & { counterparty?: string; limit?: number; offset?: number; full?: boolean }
  ) {
    const { full, ...rest } = args;
    const { rows, truncated } = await fetchDirection(direction, rest);
    return withListWarnings(
      ok(withDisplayRefs(rows, trimList(rows, SUMMARY_FIELDS, full ?? false)), truncated ? { truncated } : undefined),
      listReceiptWarnings(rows, rest)
    );
  }

  const listReceipts = defineTool({
    name: "list_receipts",
    description:
      "List receipts (Belege), inbound or outbound, with optional filters. counterparty matches as a " +
      "case-insensitive substring (e.g. \"muster\" matches \"Musterfirma GmbH\"), unlike the underlying " +
      "API's exact match — this sweeps every page internally to filter, so results may take longer for " +
      "a wide date range. Receipts without a date (date null) are probably left out by date_from/date_to (not verified): " +
      "list them without a date filter before booking. The answer warns about undated rows and about date_since_last_modified " +
      "(unreliable for 'what is new').",
    annotations: { readOnlyHint: true, destructiveHint: false },
    outputSchema: LIST_RECEIPTS_OUTPUT_SHAPE,
    inputSchema: listShape,
    async handler(args) {
      const { full, limit, offset, counterparty, list_direction, invoicenumbers, ...filters } = args;
      if (invoicenumbers && invoicenumbers.length > 0) {
        const dirs = list_direction === "both" ? (["inbound", "outbound"] as const) : ([list_direction] as const);
        const lookups = await Promise.all(
          invoicenumbers.flatMap((n) =>
            dirs.map(async (dir) => ({
              n,
              dir,
              rows: (await fetchDirection(dir, { ...filters, invoicenumber: n, counterparty, limit: 50, offset: 0 })).rows,
            }))
          )
        );
        const rows = lookups.flatMap((l) => l.rows.map((r) => ({ ...r, list_direction: l.dir })));
        const missing = invoicenumbers.filter((n) => !lookups.some((l) => l.n === n && l.rows.length > 0));
        const response = withListWarnings(
          ok(withDisplayRefs(rows, trimList(rows, [...SUMMARY_FIELDS, "list_direction"], full ?? false)), { missing_invoicenumbers: missing }),
          listReceiptWarnings(rows, filters)
        );
        if (missing.length > 0) response.content.push({ type: "text", text: `No receipt found for: ${missing.join(", ")}.` });
        return response;
      }
      if (list_direction !== "both") {
        return listOneDirection(list_direction, { ...filters, full, limit, offset, counterparty });
      }
      // Without a counterparty filter, offset/limit apply to the merged list: fetch limit+offset
      // from each direction, merge by date and cut afterwards.
      const win = (offset ?? 0) + (limit ?? 20);
      const [inbound, outbound] = await Promise.all(
        (["inbound", "outbound"] as const).map((dir) =>
          fetchDirection(dir, { ...filters, counterparty, limit: win, offset: 0 })
        )
      );
      const tag = (rows: Record<string, unknown>[], dir: string): Record<string, unknown>[] =>
        rows.map((r) => ({ ...r, list_direction: dir }));
      const merged = [...tag(inbound.rows, "inbound"), ...tag(outbound.rows, "outbound")].sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
      const paged = merged.slice(offset ?? 0, win);
      const truncated = inbound.truncated || outbound.truncated;
      return withListWarnings(
        ok(withDisplayRefs(paged, trimList(paged, [...SUMMARY_FIELDS, "list_direction"], full ?? false)), truncated ? { truncated } : undefined),
        listReceiptWarnings(paged, filters)
      );
    },
  });

  const getShape = {
    id_by_customer: z.number().int(),
    get_file: z.boolean().optional(),
    extract_text: z
      .boolean()
      .optional()
      .describe(
        "For a text-based PDF receipt, return the extracted text as file_text instead of the raw base64 " +
          "file_content - much cheaper on context than get_file alone. Implies fetching the file regardless " +
          "of get_file. Without a text layer (scan, image, XML) the answer carries file_text: null, reason (no_text_layer / not_a_pdf), " +
          "pages and file_size_base64_chars instead of the file; the base64 comes back only if get_file: true is set explicitly " +
          "(can be several MB: render or inspect the receipt in the BHB UI instead)."
      ),
    page_count_only: z
      .boolean()
      .optional()
      .describe("Return the receipt metadata plus the page count of a PDF (pages) and no file content. Cheap check before reading a long receipt."),
  };

  const getReceipt = defineTool({
    name: "get_receipt",
    description:
      "Get a single receipt by its id_by_customer. The answer carries display_ref (\"Rg. <number> · <counterparty> · <date> · <amount>\"): name receipts " +
      "that way to the user, who searches the BHB UI by invoice number, never by id_by_customer. get_file: true returns the raw base64 file " +
      "(can be 7 MB for a photo scan); for reading use extract_text, for the page count page_count_only.",
    annotations: { readOnlyHint: true, destructiveHint: false },
    outputSchema: OBJECT_OUTPUT_SHAPE,
    inputSchema: getShape,
    async handler(args) {
      const { id_by_customer, extract_text, page_count_only, ...rest } = args;
      const params = extract_text || page_count_only ? { ...rest, get_file: true } : rest;
      const result = await client.call<ReceiptGetResult>("receiptsGetIdByCustomer", params, {
        idSuffix: id_by_customer,
      });
      const display_ref = result.data ? receiptDisplayRef(result.data) : "";
      const withRef = (extra: Record<string, unknown>) => ({ ...extra, ...(display_ref ? { display_ref } : {}) });

      if ((extract_text || page_count_only) && result.data) {
        const { file_content, ...restData } = result.data;
        const isPdf = result.data.file_type === "pdf" && typeof file_content === "string" && file_content.length > 0;
        const pages = isPdf ? await countPdfPages(file_content as string) : undefined;

        if (page_count_only) {
          return ok(withRef({ ...result, data: { ...restData, ...(pages !== undefined ? { pages } : {}) } }));
        }

        const text = isPdf ? await extractReceiptText(file_content as string) : undefined;
        if (text !== undefined) {
          const dates = extractDateCandidates(text);
          return ok(
            withRef({
              ...result,
              data: { ...restData, file_text: text, ...(pages !== undefined ? { pages } : {}) },
              date_candidates: dates,
              ...(dates.length > 1
                ? {
                    warnings: [
                      `Der Belegtext nennt mehrere verschiedene Daten (${dates.join(", ")}): Rechnungs-, Leistungs- oder Kassendatum anhand ` +
                        "des gerenderten Belegbilds prüfen, bevor eine Unstimmigkeit gemeldet wird.",
                    ],
                  }
                : {}),
            })
          );
        }

        // Kein Text: nie stillschweigend das Base64 liefern (kann mehrere MB sein), außer get_file: true wurde ausdrücklich gesetzt.
        const reason = isPdf ? "no_text_layer" : "not_a_pdf";
        if (args.get_file === true) {
          return ok(withRef({ ...result, data: { ...result.data, file_text: null, reason } }));
        }
        return ok(
          withRef({
            ...result,
            data: {
              ...restData,
              file_text: null,
              reason,
              ...(pages !== undefined ? { pages } : {}),
              file_size_base64_chars: typeof file_content === "string" ? file_content.length : 0,
            },
            warnings: [
              reason === "no_text_layer"
                ? "Der PDF-Beleg hat keine Textebene (Scan oder Foto): Inhalt nicht lesbar, nichts geprüft. Beleg in der BHB-Oberfläche ansehen oder get_file: true setzen (Base64, kann mehrere MB groß sein)."
                : "Der Beleg ist kein PDF: kein Text extrahierbar. Mit get_file: true bekommst du die Datei als Base64.",
            ],
          })
        );
      }

      return ok(withRef({ ...result }));
    },
  });

  const receiptEntryShape = z.object({
    type: RECEIPT_TYPE,
    counterparty: z.string(),
    invoice_number: z.string(),
    date: z.string(),
    amount: z.number(),
    currency: z
      .string()
      .describe("API accepts only USD, GBP and CHF here (EUR amounts: see get_booking_guide topic fremdwaehrung); never an empty string."),
    vat_rate: z.number().optional(),
    account: z.number().int().optional(),
    creditor_debtor: z.number().int().optional(),
    payment_reference: z
      .string()
      .optional()
      .describe(
        "Zahlungsreferenz for matching with the payment (PayPal/Amazon/Stripe/eBay orders). Must also be on the payment. " +
          "On a PDF it is only read when it follows a signal word (Referenz, Reference, Zahlungsreferenz, Transaction-id, Zahlungs-ID, Verwendungszweck, Purpose, ...) plus colon/space."
      ),
    date_delivery: z.string().optional().describe(DATE_DELIVERY_GUIDE),
    date_payment_due: z.string().optional(),
    link_to_receipt_id_by_customer: z.number().int().optional(),
  });

  const createShape = {
    receipts: z.array(receiptEntryShape).min(1).max(50),
  };

  const createReceipts = defineTool({
    name: "create_receipts",
    description:
      "Create one or more receipts in a single batch call (up to 50). Not idempotent — calling again " +
      "with the same details creates duplicates, and BuchhaltungsButler does not warn about them: check list_receipts " +
      "(counterparty, invoicenumber) first. date_delivery must not be after date (checked before sending). Every receipt counts " +
      "against the monthly upload quota (500, 1000 for E-Commerce Premium); deleting does not give it back. Pass payment_reference " +
      "for e-commerce receipts so the receipt matches the payment.",
    annotations: { readOnlyHint: false, destructiveHint: false },
    outputSchema: OBJECT_OUTPUT_SHAPE,
    inputSchema: createShape,
    async handler(args) {
      args.receipts.forEach((r, i) => assertDeliveryDate(r, `Beleg ${i + 1} (${r.invoice_number})`));
      const result = await client.call("receiptsAddBatch", { receipts: args.receipts });
      return ok(result);
    },
  });

  const uploadShape = {
    file: z.string().optional().describe("Base64 of the file. Give exactly one of file or file_url."),
    file_url: z
      .string()
      .url()
      .optional()
      .describe(
        "https link of the file (e.g. a SharePoint/OneDrive share link with direct download): the connector downloads it server-side " +
          "(https only, only hosts from get_policy download_hosts, no internal addresses, max 15 MB) and uploads it, so no base64 passes through the model. Give exactly one of file or file_url."
      ),
    type: RECEIPT_TYPE,
    file_name: z.string().optional(),
    account: z.number().int().optional(),
    creditor_debtor: z.number().int().optional(),
    counterparty: z.string().optional(),
    invoice_number: z.string().optional(),
    date: z.string().optional(),
    amount: z.number().optional(),
    currency: z.string().optional().describe("Only 'EUR' is accepted on upload; a foreign currency is chosen on the receipt in the UI."),
    vat_rate: z.number().optional(),
    payment_reference: z
      .string()
      .optional()
      .describe(
        "Zahlungsreferenz for matching with the payment (PayPal/Amazon/Stripe/eBay orders). Must also be on the payment. " +
          "On a PDF it is only read when it follows a signal word (Referenz, Reference, Zahlungsreferenz, Transaction-id, Zahlungs-ID, Verwendungszweck, Purpose, ...) plus colon/space."
      ),
    date_delivery: z.string().optional().describe(DATE_DELIVERY_GUIDE),
    date_payment_due: z.string().optional(),
    link_to_receipt_id_by_customer: z.number().int().optional(),
  };

  const uploadReceipt = defineTool({
    name: "upload_receipt",
    description:
      "Upload a receipt file (base64-encoded PDF/XML/image) for OCR-assisted processing, with optional known metadata. " +
      "Prefer pointing the user to BHB's own channels over uploading yourself when the file is not already base64 in this conversation, " +
      "is larger than a few KB, or there are several files: a PDF as base64 is about 1.3x its size in the call (a typical invoice PDF is 100,000+ tokens and one wrong character corrupts it). " +
      "Those channels are the receipt e-mail addresses (inbound and outbound, sender must be authorised, 10 MB per mail), Dropbox/Google Drive/OneDrive, GetMyInvoices and the BuchhaltungsButler scan app (get_booking_guide belegupload). " +
      "They probably count against the quota too (not verified), so ask the user for the remaining quota first. " +
      "Accepted: PDF, JPEG, PNG, TIFF, BMP, GIF, ZUGFeRD (PDF with embedded XML), XRechnung (XML); at most 50 pages and 20 MB. " +
      "OCR only reads the first pages (none from page 4 on: then pass counterparty/date/amount yourself); an abweichendes " +
      "Leistungsdatum is never recognised. On credit notes (Gutschriften, Provisionsabrechnungen) OCR often takes the own company as counterparty " +
      "and a customer number as invoice number: pass counterparty and invoice_number yourself. Receipt fields cannot be changed or marked as checked " +
      "via the API afterwards (get_booking_guide topic belegpruefung). A write-protected PDF fails with 'Datei kann nicht verarbeitet werden': print it to a new PDF. " +
      "Every upload counts against the monthly quota and deleting does not give it back, so do not upload test files. " +
      "BuchhaltungsButler does not warn about a duplicate upload: check list_receipts (counterparty, invoicenumber) first. " +
      "For automatic matching of e-commerce receipts pass payment_reference (the same value must be on the payment).",
    annotations: { readOnlyHint: false, destructiveHint: false },
    outputSchema: OBJECT_OUTPUT_SHAPE,
    inputSchema: uploadShape,
    async handler(args) {
      assertDeliveryDate(args, "Upload");
      const { file_url, ...rest } = args;
      if ((rest.file === undefined) === (file_url === undefined)) {
        throw new Error("upload_receipt braucht genau eines von file (Base64) oder file_url (https-Link). Es wurde nichts hochgeladen.");
      }
      const file = file_url !== undefined ? Buffer.from((await downloadFile(file_url, remote, false)).bytes).toString("base64") : rest.file;
      const result = await client.call("receiptsUpload", { ...rest, file });
      return ok(result);
    },
  });

  const setDeletedShape = {
    id_by_customer: z.number().int(),
    deleted: z.boolean(),
  };

  const setReceiptDeleted = defineTool({
    name: "set_receipt_deleted",
    description:
      "Mark a receipt as deleted (deleted: true) or restore it (deleted: false). Nothing is deleted physically (GoBD): a deleted " +
      "receipt stays in the archive, is listed with list_receipts deleted: true and can be restored. The upload quota used " +
      "(500 receipts per month, 1000 for E-Commerce Premium) is NOT given back by deleting. A receipt with a fixed " +
"Debitor/Kreditor booking or a booked assigned payment cannot be deleted before that booking is undone " +
      "(get_booking_guide festgeschriebene_loeschen). For an outbound invoice this is the direct \"Stornieren\" of the BHB UI (checked " +
      "2026-10-29: the invoice then shows deleted: 1, no counter-document); its invoice number stays used. The alternative with a " +
      "counter-document is create_invoice_correction; ask the user which one they want.",
    annotations: { readOnlyHint: false, destructiveHint: true },
    outputSchema: OBJECT_OUTPUT_SHAPE,
    inputSchema: setDeletedShape,
    async handler(args) {
      const endpointKey = args.deleted ? "receiptsDeleteIdByCustomer" : "receiptsRestoreIdByCustomer";
      const result = await client.call(endpointKey, {}, { idSuffix: args.id_by_customer });
      return ok(result);
    },
  });

  const assignedShape = {
    receipt_id_by_customer: z.number().int(),
    confirmed_only: z.boolean().optional(),
  };

  const getReceiptTransactions = defineTool({
    name: "get_receipt_transactions",
    description:
      "Get all transactions assigned to a specific receipt. For the reverse lookup (transactions -> " +
      "their assigned receipts), use get_transaction_receipts instead.",
    annotations: { readOnlyHint: true, destructiveHint: false },
    outputSchema: OBJECT_OUTPUT_SHAPE,
    inputSchema: assignedShape,
    async handler(args) {
      const result = await client.call("receiptsAssignedTransactionsGet", args);
      return ok(result);
    },
  });

  const overviewShape = {
    receipt_id_by_customer: z.number().int(),
    date_from: z
      .string()
      .optional()
      .describe("YYYY-MM-DD, start of the posting search. Default: 1 January of the receipt's year (a free posting may predate the receipt)."),
    date_to: z.string().optional().describe("YYYY-MM-DD, end of the posting search. Default: 31 December of the year after the receipt."),
  };

  const OVERVIEW_PAGE = 1000;
  const OVERVIEW_MAX_PAGES = 5;

  const getReceiptOverview = defineTool({
    name: "get_receipt_overview",
    description:
      "One answer for 'what is the state of this receipt': metadata (no file), assigned bank transactions, the postings that " +
      "reference it (kind receipt/transaction/free), paid_by_transactions, paid_by_free_postings and open_amount. Replaces " +
      "get_receipt + get_receipt_transactions + a posting search. Postings are searched by period (date_from/date_to, " +
      "up to " + OVERVIEW_MAX_PAGES * OVERVIEW_PAGE + " postings; postings_search_truncated says if that cap was hit). " +
      "Free postings with a receipt do NOT count as payment in BuchhaltungsButler (amount_paid stays 0, the receipt stays " +
      "'teilausgeglichen'). open_amount is BHB's own figure (amount - amount_paid); with Sammelzahlung, Skonto or provider " +
      "fees it is misleading - compare the transaction amounts yourself.",
    annotations: { readOnlyHint: true, destructiveHint: false },
    outputSchema: OBJECT_OUTPUT_SHAPE,
    inputSchema: overviewShape,
    async handler(args) {
      const receiptRes = await client.call<{ data?: Record<string, unknown> }>(
        "receiptsGetIdByCustomer",
        {},
        { idSuffix: args.receipt_id_by_customer }
      );
      // The live API nests the record one level deeper than the spec; accept both.
      const raw = (receiptRes.data as { data?: Record<string, unknown> } | undefined)?.data ?? receiptRes.data ?? {};
      const { file_content, file_type, ...receipt } = raw as Record<string, unknown>;
      const year = Number(String(receipt.date ?? "").slice(0, 4)) || new Date().getFullYear();
      const date_from = args.date_from ?? `${year}-01-01`;
      const date_to = args.date_to ?? `${year + 1}-12-31`;

      const txRes = await client.call<{ data?: Array<Record<string, unknown>> }>("receiptsAssignedTransactionsGet", {
        receipt_id_by_customer: args.receipt_id_by_customer,
      });
      const transactions = txRes.data ?? [];

      const rows: Array<Record<string, unknown>> = [];
      let truncated = false;
      for (let page = 0; page < OVERVIEW_MAX_PAGES; page++) {
        const res = await client.call<{ data?: Array<Record<string, unknown>> }>("postingsGet", {
          date_from,
          date_to,
          posting_status: "all",
          limit: OVERVIEW_PAGE,
          offset: page * OVERVIEW_PAGE,
        });
        const batch = res.data ?? [];
        rows.push(...batch);
        if (batch.length < OVERVIEW_PAGE) break;
        if (page === OVERVIEW_MAX_PAGES - 1) truncated = true;
      }
      const id = String(args.receipt_id_by_customer);
      const blank = (v: unknown) => v === undefined || v === null || String(v).trim() === "";
      const postings = rows
        .filter(
          (p) =>
            String(p.receipt_id_by_customer) === id ||
            String(p.receipts_assigned_ids_by_customer ?? "")
              .split(",")
              .map((x) => x.trim())
              .includes(id)
        )
        .map((p) => ({
          id_by_customer: p.id_by_customer,
          kind: !blank(p.transaction_id_by_customer) ? "transaction" : String(p.receipt_id_by_customer) === id ? "receipt" : "free",
          date: String(p.date ?? "").slice(0, 10),
          postingtext: p.postingtext,
          amount: p.amount,
          debit: p.debit_postingaccount_number,
          credit: p.credit_postingaccount_number,
          vat: p.vat,
          fixed: p.fixed,
        }));

      const sum = (xs: unknown[]) => xs.reduce<number>((a, v) => a + Math.abs(Number(v) || 0), 0);
      const round = (n: number) => Math.round(n * 100) / 100;
      const amount = Number(receipt.amount);
      const paidByTransactions = round(sum(transactions.map((t) => t.amount)));
      const paidByFree = round(sum(postings.filter((p) => p.kind === "free").map((p) => p.amount)));
      const openAmount = Number.isFinite(amount) ? round(Math.abs(amount) - Math.abs(Number(receipt.amount_paid) || 0)) : undefined;
      const notes: string[] = [];
      if (paidByFree > 0) {
        notes.push("Freie Buchungen mit Beleg zählen in BHB nicht als Zahlung: amount_paid und open_amount berücksichtigen sie nicht.");
      }
      if (transactions.length > 0 && Number.isFinite(amount) && Math.abs(paidByTransactions - Math.abs(amount)) > 0.005) {
        notes.push(
          "Die zugeordneten Zahlungen weichen vom Belegbetrag ab (Sammelzahlung, Skonto oder Gebühren?): die Anzeige 'unter-/überzahlt' kann dann falsch sein."
        );
      }
      const display_ref = receiptDisplayRef(receipt);
      return ok({
        ...(display_ref ? { display_ref } : {}),
        receipt,
        transactions,
        postings,
        paid_by_transactions: paidByTransactions,
        paid_by_free_postings: paidByFree,
        amount_paid_bhb: receipt.amount_paid,
        open_amount: openAmount,
        postings_period: { date_from, date_to },
        ...(truncated ? { postings_search_truncated: true } : {}),
        ...(notes.length ? { notes } : {}),
      });
    },
  });

  return [listReceipts, getReceipt, createReceipts, uploadReceipt, setReceiptDeleted, getReceiptTransactions, getReceiptOverview];
}
