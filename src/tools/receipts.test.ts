import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import type { BBClient } from "../bb-client/client.js";
import { createReceiptsTools } from "./receipts.js";

function mockClient(result: unknown): BBClient {
  return { call: vi.fn().mockResolvedValue(result) };
}

function receipt(id: string, counterparty: string): Record<string, unknown> {
  return {
    id_by_customer: id,
    type: "invoice inbound",
    date: "2026-01-01",
    counterparty,
    amount: "10.00",
    invoicenumber: `R-${id}`,
    due_date: null,
    deleted: "0",
  };
}

describe("receipts tools", () => {
  it("list_receipts trims fields and defaults limit to 20", async () => {
    const client = mockClient({
      success: true,
      rows: 1,
      data: [
        {
          id_by_customer: "1",
          type: "invoice inbound",
          date: "2026-01-01",
          counterparty: "ACME",
          amount: "10.00",
          invoicenumber: "R-1",
          due_date: "2026-01-15",
          deleted: "0",
          filename: "x.pdf",
        },
      ],
    });
    const [listReceipts] = createReceiptsTools(client);

    const result = await listReceipts.handler({ list_direction: "inbound" });

    expect(client.call).toHaveBeenCalledWith("receiptsGet", {
      list_direction: "inbound",
      limit: 20,
      offset: 0,
    });
    expect(JSON.parse(result.content[0].text)).toEqual([
      {
        display_ref: "Rg. R-1 · ACME · 01.01.2026 · 10,00 €",
        id_by_customer: "1",
        type: "invoice inbound",
        date: "2026-01-01",
        counterparty: "ACME",
        amount: "10.00",
        invoicenumber: "R-1",
        due_date: "2026-01-15",
        deleted: "0",
      },
    ]);
  });

  it("list_receipts passes order through to receiptsGet", async () => {
    const client = mockClient({ success: true, rows: 0, data: [] });
    const [listReceipts] = createReceiptsTools(client);

    await listReceipts.handler({
      list_direction: "inbound",
      order: { date: "ASC", amount: "DESC" },
    });

    expect(client.call).toHaveBeenCalledWith("receiptsGet", {
      list_direction: "inbound",
      order: { date: "ASC", amount: "DESC" },
      limit: 20,
      offset: 0,
    });
  });

  it("list_receipts filters counterparty as a case-insensitive substring, client-side", async () => {
    const client: BBClient = {
      call: vi.fn().mockResolvedValue({
        success: true,
        rows: 2,
        data: [receipt("1", "Musterfirma GmbH"), receipt("2", "ACME Corp")],
      }),
    };
    const [listReceipts] = createReceiptsTools(client);

    const result = await listReceipts.handler({ list_direction: "inbound", counterparty: "muster" });

    // counterparty must not be sent to the API — it only matches exactly there.
    expect(client.call).toHaveBeenCalledWith("receiptsGet", {
      list_direction: "inbound",
      limit: 500,
      offset: 0,
    });
    expect(JSON.parse(result.content[0].text)).toEqual([
      expect.objectContaining({ id_by_customer: "1", counterparty: "Musterfirma GmbH" }),
    ]);
  });

  it("list_receipts filters id_by_customer_from/to locally (exclusive bounds) and does not send them to the API", async () => {
    const client: BBClient = {
      call: vi.fn().mockResolvedValue({
        success: true,
        rows: 5,
        data: [receipt("100", "A"), receipt("101", "B"), receipt("102", "C"), receipt("103", "D"), receipt("104", "E")],
      }),
    };
    const [listReceipts] = createReceiptsTools(client);

    const result = await listReceipts.handler({
      list_direction: "inbound",
      id_by_customer_from: 100,
      id_by_customer_to: 104,
    });

    expect(client.call).toHaveBeenCalledWith("receiptsGet", { list_direction: "inbound", limit: 500, offset: 0 });
    expect(JSON.parse(result.content[0].text).map((r: { id_by_customer: string }) => r.id_by_customer)).toEqual(["101", "102", "103"]);
  });

  it("list_receipts order id_by_customer DESC sorts newest first locally and keeps it out of the API call", async () => {
    const client: BBClient = {
      call: vi.fn().mockResolvedValue({ success: true, rows: 3, data: [receipt("9", "A"), receipt("10", "B"), receipt("8", "C")] }),
    };
    const [listReceipts] = createReceiptsTools(client);

    const result = await listReceipts.handler({ list_direction: "inbound", order: { id_by_customer: "DESC" } });

    expect(client.call).toHaveBeenCalledWith("receiptsGet", expect.not.objectContaining({ order: expect.anything() }));
    expect(JSON.parse(result.content[0].text).map((r: { id_by_customer: string }) => r.id_by_customer)).toEqual(["10", "9", "8"]);
  });

  it("list_receipts sweeps multiple pages for counterparty and applies limit/offset after filtering", async () => {
    const page0 = Array.from({ length: 500 }, (_, i) => receipt(`p0-${i}`, "ACME Corp"));
    const page1 = [receipt("match-1", "Musterfirma GmbH"), receipt("match-2", "Musterfirma GmbH")];
    const call = vi.fn().mockResolvedValueOnce({ success: true, rows: 500, data: page0 }).mockResolvedValueOnce({
      success: true,
      rows: page1.length,
      data: page1,
    });
    const client: BBClient = { call };
    const [listReceipts] = createReceiptsTools(client);

    const result = await listReceipts.handler({
      list_direction: "inbound",
      counterparty: "muster",
      limit: 1,
      offset: 1,
    });

    expect(call).toHaveBeenCalledTimes(2);
    expect(call).toHaveBeenNthCalledWith(1, "receiptsGet", { list_direction: "inbound", limit: 500, offset: 0 });
    expect(call).toHaveBeenNthCalledWith(2, "receiptsGet", { list_direction: "inbound", limit: 500, offset: 500 });
    expect(JSON.parse(result.content[0].text)).toEqual([
      expect.objectContaining({ id_by_customer: "match-2" }),
    ]);
    expect(result.structuredContent?.truncated).toBeUndefined();
  });

  it("list_receipts reports truncated when the counterparty sweep hits the page cap", async () => {
    const fullPage = { success: true, rows: 500, data: Array.from({ length: 500 }, (_, i) => receipt(`x-${i}`, "ACME")) };
    const client: BBClient = { call: vi.fn().mockResolvedValue(fullPage) };
    const [listReceipts] = createReceiptsTools(client);

    const result = await listReceipts.handler({ list_direction: "inbound", counterparty: "acme" });

    expect(client.call).toHaveBeenCalledTimes(20);
    expect(result.structuredContent?.truncated).toBe(true);
  });

  it("get_receipt calls receiptsGetIdByCustomer with idSuffix", async () => {
    const client = mockClient({ success: true, data: { id_by_customer: "42" } });
    const [, getReceipt] = createReceiptsTools(client);

    await getReceipt.handler({ id_by_customer: 42 });

    expect(client.call).toHaveBeenCalledWith("receiptsGetIdByCustomer", {}, { idSuffix: 42 });
  });

  it("get_receipt with extract_text forces get_file: true in the request regardless of the caller's get_file", async () => {
    const client = mockClient({ success: true, data: { id_by_customer: "42", file_type: "xml" } });
    const [, getReceipt] = createReceiptsTools(client);

    await getReceipt.handler({ id_by_customer: 42, get_file: false, extract_text: true });

    expect(client.call).toHaveBeenCalledWith(
      "receiptsGetIdByCustomer",
      { get_file: true },
      { idSuffix: 42 }
    );
  });

  it("get_receipt with extract_text replaces file_content with extracted file_text for a text PDF", async () => {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([300, 100]);
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    page.drawText("Rechnung Nr. 92119", { x: 50, y: 50, size: 12, font });
    const fileContent = Buffer.from(await pdfDoc.save()).toString("base64");

    const client = mockClient({
      success: true,
      data: { id_by_customer: "42", file_type: "pdf", file_content: fileContent },
    });
    const [, getReceipt] = createReceiptsTools(client);

    const result = await getReceipt.handler({ id_by_customer: 42, extract_text: true });

    const data = result.structuredContent!.data as { data: { file_text?: string; file_content?: string } };
    expect(data.data.file_text).toBe("Rechnung Nr. 92119");
    expect(data.data).not.toHaveProperty("file_content");
  });

  it("get_receipt with extract_text reports not_a_pdf instead of silently returning the file", async () => {
    const client = mockClient({
      success: true,
      data: { id_by_customer: "42", file_type: "xml", file_content: "PHhtbC8+" },
    });
    const [, getReceipt] = createReceiptsTools(client);

    const result = await getReceipt.handler({ id_by_customer: 42, extract_text: true });

    const data = result.structuredContent!.data as { data: Record<string, unknown>; warnings?: string[] };
    expect(data.data).not.toHaveProperty("file_content");
    expect(data.data.file_text).toBeNull();
    expect(data.data.reason).toBe("not_a_pdf");
    expect(data.warnings).toHaveLength(1);
  });

  it("get_receipt with extract_text and explicit get_file: true still returns the file when there is no text", async () => {
    const client = mockClient({
      success: true,
      data: { id_by_customer: "42", file_type: "xml", file_content: "PHhtbC8+" },
    });
    const [, getReceipt] = createReceiptsTools(client);

    const result = await getReceipt.handler({ id_by_customer: 42, extract_text: true, get_file: true });

    const data = result.structuredContent!.data as { data: Record<string, unknown> };
    expect(data.data.file_content).toBe("PHhtbC8+");
  });

  it("get_receipt with extract_text reports no_text_layer with page count for a scan, without base64", async () => {
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage([200, 200]);
    pdfDoc.addPage([200, 200]);
    const fileContent = Buffer.from(await pdfDoc.save()).toString("base64");

    const client = mockClient({
      success: true,
      data: { id_by_customer: "42", file_type: "pdf", file_content: fileContent },
    });
    const [, getReceipt] = createReceiptsTools(client);

    const result = await getReceipt.handler({ id_by_customer: 42, extract_text: true });

    const data = result.structuredContent!.data as { data: Record<string, unknown> };
    expect(data.data).not.toHaveProperty("file_content");
    expect(data.data.file_text).toBeNull();
    expect(data.data.reason).toBe("no_text_layer");
    expect(data.data.pages).toBe(2);
    expect(data.data.file_size_base64_chars).toBe(fileContent.length);
  });

  it("get_receipt with page_count_only returns metadata and pages without file content", async () => {
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage([200, 200]);
    pdfDoc.addPage([200, 200]);
    pdfDoc.addPage([200, 200]);
    const fileContent = Buffer.from(await pdfDoc.save()).toString("base64");
    const client = mockClient({
      success: true,
      data: { id_by_customer: "42", file_type: "pdf", file_content: fileContent, invoicenumber: "R-1", counterparty: "Muster GmbH", date: "2026-07-05", amount: "11.90" },
    });
    const [, getReceipt] = createReceiptsTools(client);

    const result = await getReceipt.handler({ id_by_customer: 42, page_count_only: true });

    expect(client.call).toHaveBeenCalledWith("receiptsGetIdByCustomer", { get_file: true }, { idSuffix: 42 });
    const data = result.structuredContent!.data as { data: Record<string, unknown>; display_ref?: string };
    expect(data.data.pages).toBe(3);
    expect(data.data).not.toHaveProperty("file_content");
    expect(data.display_ref).toBe("Rg. R-1 · Muster GmbH · 05.07.2026 · 11,90 €");
  });

  it("get_receipt adds display_ref", async () => {
    const client = mockClient({ success: true, data: { id_by_customer: "42", invoicenumber: "R-1", counterparty: "Muster GmbH", date: "2026-07-05", amount: "11.90" } });
    const [, getReceipt] = createReceiptsTools(client);
    const result = await getReceipt.handler({ id_by_customer: 42 });
    expect((result.structuredContent!.data as { display_ref?: string }).display_ref).toBe("Rg. R-1 · Muster GmbH · 05.07.2026 · 11,90 €");
  });

  it("create_receipts calls receiptsAddBatch with a receipts array", async () => {
    const client = mockClient({ success: true });
    const [, , createReceipts] = createReceiptsTools(client);

    await createReceipts.handler({
      receipts: [
        {
          type: "invoice inbound",
          counterparty: "ACME",
          invoice_number: "R-1",
          date: "2026-01-01",
          amount: 10,
          currency: "EUR",
        },
      ],
    });

    expect(client.call).toHaveBeenCalledWith("receiptsAddBatch", {
      receipts: [
        {
          type: "invoice inbound",
          counterparty: "ACME",
          invoice_number: "R-1",
          date: "2026-01-01",
          amount: 10,
          currency: "EUR",
        },
      ],
    });
  });

  it("upload_receipt calls receiptsUpload", async () => {
    const client = mockClient({ success: true, id_by_customer: "9" });
    const [, , , uploadReceipt] = createReceiptsTools(client);

    await uploadReceipt.handler({ file: "base64...", type: "invoice inbound" });

    expect(client.call).toHaveBeenCalledWith("receiptsUpload", { file: "base64...", type: "invoice inbound" });
  });

  it("upload_receipt description points to BHB's own channels for large or many files", () => {
    const [, , , uploadReceipt] = createReceiptsTools(mockClient({ success: true }));

    expect(uploadReceipt.description).toContain("receipt e-mail addresses");
    expect(uploadReceipt.description).toContain("remaining quota");
  });

  it("set_receipt_deleted true calls receiptsDeleteIdByCustomer", async () => {
    const client = mockClient({ success: true });
    const [, , , , setReceiptDeleted] = createReceiptsTools(client);

    await setReceiptDeleted.handler({ id_by_customer: 42, deleted: true });

    expect(client.call).toHaveBeenCalledWith("receiptsDeleteIdByCustomer", {}, { idSuffix: 42 });
  });

  it("set_receipt_deleted false calls receiptsRestoreIdByCustomer", async () => {
    const client = mockClient({ success: true });
    const [, , , , setReceiptDeleted] = createReceiptsTools(client);

    await setReceiptDeleted.handler({ id_by_customer: 42, deleted: false });

    expect(client.call).toHaveBeenCalledWith("receiptsRestoreIdByCustomer", {}, { idSuffix: 42 });
  });

  it("get_receipt_transactions calls receiptsAssignedTransactionsGet", async () => {
    const client = mockClient({ success: true, rows: 0, data: [] });
    const [, , , , , getReceiptTransactions] = createReceiptsTools(client);

    await getReceiptTransactions.handler({ receipt_id_by_customer: 42, confirmed_only: true });

    expect(client.call).toHaveBeenCalledWith("receiptsAssignedTransactionsGet", {
      receipt_id_by_customer: 42,
      confirmed_only: true,
    });
  });

  it("list_receipts passes include_offers through to receiptsGet", async () => {
    const client = mockClient({ success: true, rows: 0, data: [] });
    const [listReceipts] = createReceiptsTools(client);

    await listReceipts.handler({ list_direction: "outbound", include_offers: true });

    expect(client.call).toHaveBeenCalledWith("receiptsGet", {
      list_direction: "outbound",
      include_offers: true,
      limit: 20,
      offset: 0,
    });
  });

  it("get_receipt with extract_text adds date_candidates and warns when the text names several dates", async () => {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([300, 100]);
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    page.drawText("Datum 08.10.2026", { x: 10, y: 70, size: 10, font });
    page.drawText("Faellig 22.10.2026", { x: 10, y: 50, size: 10, font });
    const fileContent = Buffer.from(await pdfDoc.save()).toString("base64");

    const client = mockClient({ success: true, data: { id_by_customer: "42", file_type: "pdf", file_content: fileContent } });
    const [, getReceipt] = createReceiptsTools(client);
    const result = await getReceipt.handler({ id_by_customer: 42, extract_text: true });

    const out = result.structuredContent!.data as { date_candidates: string[]; warnings?: string[] };
    expect(out.date_candidates).toEqual(["2026-10-08", "2026-10-22"]);
    expect(out.warnings?.join(" ")).toContain("mehrere");
  });

  it("get_receipt with extract_text has no date warning for a single date", async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    pdfDoc.addPage([300, 100]).drawText("Datum 08.10.2026", { x: 10, y: 50, size: 10, font });
    const fileContent = Buffer.from(await pdfDoc.save()).toString("base64");

    const client = mockClient({ success: true, data: { id_by_customer: "42", file_type: "pdf", file_content: fileContent } });
    const [, getReceipt] = createReceiptsTools(client);
    const result = await getReceipt.handler({ id_by_customer: 42, extract_text: true });

    const out = result.structuredContent!.data as { date_candidates: string[]; warnings?: string[] };
    expect(out.date_candidates).toEqual(["2026-10-08"]);
    expect(out.warnings).toBeUndefined();
  });
});

describe("list_receipts warnings", () => {
  const row = (id: string, date: string | null) => ({ id_by_customer: id, type: "invoice inbound", date, counterparty: "ACME", amount: "10.00" });

  it("warns about receipts without a date and keeps the list unchanged", async () => {
    const client = mockClient({ success: true, rows: 2, data: [row("1", "2026-01-01"), row("2", null)] });
    const [listReceipts] = createReceiptsTools(client);
    const result = await listReceipts.handler({ list_direction: "inbound", date_from: "2026-01-01" });
    expect(JSON.parse(result.content[0].text)).toHaveLength(2);
    expect(result.structuredContent?.warnings).toHaveLength(1);
    expect((result.structuredContent?.warnings as string[])[0]).toMatch(/1 Beleg\(e\) ohne Datum.*: 2/);
  });

  it("warns that date_since_last_modified is not reliable for 'what is new'", async () => {
    const client = mockClient({ success: true, rows: 1, data: [row("1", "2026-01-01")] });
    const [listReceipts] = createReceiptsTools(client);
    const result = await listReceipts.handler({ list_direction: "inbound", date_since_last_modified: "2026-10-01" });
    expect((result.structuredContent?.warnings as string[])[0]).toMatch(/nicht verlässlich.*13 neue/);
  });

  it("stays silent for a normal list", async () => {
    const client = mockClient({ success: true, rows: 1, data: [row("1", "2026-01-01")] });
    const [listReceipts] = createReceiptsTools(client);
    const result = await listReceipts.handler({ list_direction: "inbound", date_from: "2026-01-01" });
    expect(result.structuredContent?.warnings).toBeUndefined();
    expect(result.content).toHaveLength(1);
  });
});

describe("list_receipts list_direction both", () => {
  it("queries both directions, tags rows and merges by date", async () => {
    const call = vi.fn((_k: string, p: { list_direction: string }) =>
      Promise.resolve({
        data: [{ id_by_customer: p.list_direction === "inbound" ? 1 : 2, date: p.list_direction === "inbound" ? "2026-01-01" : "2026-02-01" }],
      })
    );
    const [listReceipts] = createReceiptsTools({ call } as unknown as BBClient);
    const res = JSON.parse((await listReceipts.handler({ list_direction: "both", limit: 20, offset: 0, full: false })).content[0].text);
    expect(res.map((r: { id_by_customer: number; list_direction: string }) => [r.id_by_customer, r.list_direction])).toEqual([
      [2, "outbound"],
      [1, "inbound"],
    ]);
  });
});

describe("get_receipt_overview", () => {
  it("combines receipt, assigned transactions and referencing postings, and flags a free posting as no payment", async () => {
    const call = vi.fn((key: string) => {
      if (key === "receiptsGetIdByCustomer")
        return Promise.resolve({ data: { id_by_customer: "19", date: "2026-01-09", amount: "-20.00", amount_paid: "0.00", file_content: "XXX" } });
      if (key === "receiptsAssignedTransactionsGet") return Promise.resolve({ data: [] });
      return Promise.resolve({
        data: [
          { id_by_customer: "621", date: "2026-01-09 00:00:00", postingtext: "t", amount: "20.00", debit_postingaccount_number: "8400", credit_postingaccount_number: "1800", vat: "19.00", fixed: "0", receipts_assigned_ids_by_customer: "19" },
          { id_by_customer: "7", date: "2026-01-10 00:00:00", amount: "1.00", receipts_assigned_ids_by_customer: "190" },
        ],
      });
    });
    const overview = createReceiptsTools({ call } as unknown as BBClient)[6];
    const res = JSON.parse((await overview.handler({ receipt_id_by_customer: 19 })).content[0].text);
    expect(res.receipt).not.toHaveProperty("file_content");
    expect(res.postings).toHaveLength(1);
    expect(res.postings[0]).toMatchObject({ id_by_customer: "621", kind: "free", date: "2026-01-09" });
    expect(res.paid_by_free_postings).toBe(20);
    expect(res.paid_by_transactions).toBe(0);
    expect(res.open_amount).toBe(20);
    expect(res.notes[0]).toMatch(/nicht als Zahlung/);
    expect(res.postings_period).toEqual({ date_from: "2026-01-01", date_to: "2027-12-31" });
  });
});

describe("list_receipts invoicenumbers", () => {
  it("looks up several numbers in both directions and names the ones without a hit", async () => {
    const client = {
      call: vi.fn(async (_k: string, p: { invoicenumber: string; list_direction: string }) => ({
        data: p.invoicenumber === "RE-1" && p.list_direction === "outbound" ? [receipt("1", "Kunde")] : [],
      })),
    } as unknown as BBClient;
    const [listReceipts] = createReceiptsTools(client);
    const result = await listReceipts.handler({ list_direction: "both", invoicenumbers: ["RE-1", "RE-X"] });
    const rows = JSON.parse(result.content[0].text);
    expect(rows).toHaveLength(1);
    expect(rows[0].list_direction).toBe("outbound");
    expect(result.structuredContent?.missing_invoicenumbers).toEqual(["RE-X"]);
    expect(client.call).toHaveBeenCalledTimes(4);
  });
});

describe("upload_receipt: file_url", () => {
  const publicLookup = async () => [{ address: "93.184.216.34" }];
  const pdf = new Uint8Array(Buffer.from("%PDF-1.4 beispiel"));

  it("downloads the link server-side and uploads the file as base64", async () => {
    const client = mockClient({ success: true });
    const fetchMock = vi.fn(async () => ({
      status: 200,
      headers: {},
      body: (async function* () {
        yield pdf;
      })(),
      destroy: () => {},
    }));
    const upload = createReceiptsTools(client, { get: fetchMock as never, lookup: publicLookup, allowedHosts: async () => ["beispiel.example"] }).find((t) => t.name === "upload_receipt")!;
    await upload.handler({ file_url: "https://beispiel.example/beleg.pdf", type: "invoice inbound" } as never);
    expect(client.call).toHaveBeenCalledWith(
      "receiptsUpload",
      expect.objectContaining({ file: Buffer.from(pdf).toString("base64"), type: "invoice inbound" })
    );
    expect((client.call as ReturnType<typeof vi.fn>).mock.calls[0][1]).not.toHaveProperty("file_url");
  });

  it("needs exactly one of file and file_url", async () => {
    const client = mockClient({ success: true });
    const upload = createReceiptsTools(client).find((t) => t.name === "upload_receipt")!;
    await expect(upload.handler({ type: "invoice inbound" } as never)).rejects.toThrow(/genau eines/);
    await expect(upload.handler({ file: "QQ==", file_url: "https://beispiel.example/a.pdf", type: "invoice inbound" } as never)).rejects.toThrow(/genau eines/);
    expect(client.call).not.toHaveBeenCalled();
  });
});
