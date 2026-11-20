import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import type { BBClient } from "../bb-client/client.js";
import { createEntertainmentReceiptTools } from "./entertainment-receipt.js";
import { sha256Hex } from "./entertainment-receipt-append.js";

// All data below is invented.
async function scanPart(text: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([300, 200]).drawText(text, { x: 10, y: 100, size: 9, font });
  return doc.save();
}

const args = {
  date: "2026-03-14",
  location: "Beispiel-Restaurant, Musterstadt",
  occasion: "Gespräch mit Netzwerkpartnern zur Planung einer gemeinsamen Veranstaltung",
  host_name: "Max Mustermann",
  host_role: "Geschäftsführer",
  participants: [{ name: "Max Mustermann" }, { name: "Erika Beispiel" }],
  company_name: "Beispiel Consulting GmbH",
  food_net: 30,
  food_vat: 2.1,
  drinks_net: 10,
  drinks_vat: 1.9,
  tip: 0,
  kleinunternehmer: false,
};

async function setup(parts: Record<number, { bytes: Uint8Array; data?: Record<string, unknown> }>) {
  const calls: Array<{ key: string; params: Record<string, any> }> = [];
  const call = vi.fn(async (key: string, params: Record<string, any>, opts?: { idSuffix?: number }) => {
    calls.push({ key, params });
    if (key === "receiptsGetIdByCustomer") {
      const part = parts[opts!.idSuffix!];
      return {
        data: {
          id_by_customer: String(opts!.idSuffix),
          filename: `scan${opts!.idSuffix}`,
          date: "2026-03-14",
          type: "invoice inbound",
          file_content: Buffer.from(part.bytes).toString("base64"),
          ...part.data,
        },
      };
    }
    if (key === "receiptsUpload") return { success: true, id_by_customer: "2000", filename: "receipt2000" };
    if (key === "receiptsGet") return { data: [] };
    throw new Error(`unexpected call ${key}`);
  });
  const [, tool] = createEntertainmentReceiptTools({ call } as unknown as BBClient);
  return { tool, calls };
}

describe("source_receipt_ids_by_customer: mehrteiliger Scan", () => {
  it("merges two scan parts into ONE original, appends the page and uploads one receipt", async () => {
    const top = await scanPart("Kassenbon oben");
    const bottom = await scanPart("Kassenbon unten Gesamt 44,00");
    const { tool, calls } = await setup({
      1001: { bytes: top, data: { counterparty: "Beispiel-Restaurant GmbH" } },
      1002: { bytes: bottom, data: { amount: "44.00", invoicenumber: "000001" } },
    });

    const result = await tool.handler({ ...args, source_receipt_ids_by_customer: [1001, 1002] } as never);
    const data = result.structuredContent!.data as Record<string, any>;

    const uploads = calls.filter((c) => c.key === "receiptsUpload");
    expect(uploads).toHaveLength(1);
    expect(calls.map((c) => c.key)).not.toContain("receiptsDeleteIdByCustomer");
    const merged = await PDFDocument.load(Buffer.from(uploads[0].params.file, "base64"));
    expect(merged.getPageCount()).toBe(3); // 2 scan parts + Bewirtungsangaben
    expect(data.pages_before).toBe(2);
    expect(data.original_receipt_ids_by_customer).toEqual([1001, 1002]);
    expect(data.original_deleted).toBe(false);
    // metadata from the first part that has the value
    expect(uploads[0].params).toMatchObject({ amount: 44, counterparty: "Beispiel-Restaurant GmbH", invoice_number: "000001" });
    // the hash is over the merged original, not over one part
    expect(data.original_sha256).not.toBe(sha256Hex(top));
    expect(data.original_sha256).not.toBe(sha256Hex(bottom));
    expect(String(data.warnings)).toContain("zusammengeführt");
  });

  it("rejects ids together with source_receipt_id_by_customer and fewer than two parts", async () => {
    const { tool } = await setup({});
    await expect(
      tool.handler({ ...args, source_receipt_id_by_customer: 1001, source_receipt_ids_by_customer: [1001, 1002] } as never)
    ).rejects.toThrow(/nur eines von beiden/);
  });

  it("aborts without any upload when a part cannot be loaded", async () => {
    const { tool, calls } = await setup({ 1001: { bytes: await scanPart("oben") } });
    await expect(tool.handler({ ...args, source_receipt_ids_by_customer: [1001, 1002] } as never)).rejects.toThrow();
    expect(calls.filter((c) => c.key === "receiptsUpload")).toHaveLength(0);
  });
});

describe("bill_urls: Original per Link, serverseitig geladen", () => {
  const publicLookup = async () => [{ address: "93.184.216.34" }];

  async function setupUrl(files: Record<string, Uint8Array>) {
    const calls: Array<{ key: string; params: Record<string, any> }> = [];
    const call = vi.fn(async (key: string, params: Record<string, any>) => {
      calls.push({ key, params });
      if (key === "receiptsUpload") return { success: true, id_by_customer: "3000", filename: "receipt3000" };
      throw new Error(`unexpected call ${key}`);
    });
    const fetchMock = vi.fn(async (url: URL) => ({
      status: 200,
      headers: {},
      body: (async function* () {
        yield files[url.toString()];
      })(),
      destroy: () => {},
    }));
    const [, tool] = createEntertainmentReceiptTools({ call } as unknown as BBClient, undefined, { get: fetchMock as never, lookup: publicLookup, allowedHosts: async () => ["beispiel.example"] });
    return { tool, calls, fetchMock };
  }

  it("downloads two parts, merges them and uploads ONE receipt without base64 from the model", async () => {
    const { tool, calls, fetchMock } = await setupUrl({
      "https://beispiel.example/oben.pdf": await scanPart("Kassenbon oben"),
      "https://beispiel.example/unten.pdf": await scanPart("Kassenbon unten Gesamt 44,00"),
    });
    const result = await tool.handler({
      ...args,
      counterparty: "Beispiel-Restaurant GmbH",
      bill_urls: ["https://beispiel.example/oben.pdf", "https://beispiel.example/unten.pdf"],
    } as never);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const uploads = calls.filter((c) => c.key === "receiptsUpload");
    expect(uploads).toHaveLength(1);
    const merged = await PDFDocument.load(Buffer.from(uploads[0].params.file, "base64"));
    expect(merged.getPageCount()).toBe(3); // Bewirtungsangaben + 2 Teile
    expect((result.structuredContent!.data as Record<string, any>).id_by_customer).toBe("3000");
  });

  it("refuses an internal link and combines no other original path with bill_urls", async () => {
    const { tool, calls } = await setupUrl({});
    await expect(
      tool.handler({ ...args, counterparty: "X", bill_urls: ["https://intern.example/latest"] } as never)
    ).rejects.toThrow(/steht nicht in der Hausregel download_hosts/);
    await expect(
      tool.handler({ ...args, counterparty: "X", bill_urls: ["https://beispiel.example/a.pdf"], source_receipt_id_by_customer: 1 } as never)
    ).rejects.toThrow(/schließt .* aus/);
    expect(calls.filter((c) => c.key === "receiptsUpload")).toHaveLength(0);
  });
});
