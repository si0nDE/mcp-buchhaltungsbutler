import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import type { BBClient } from "../bb-client/client.js";
import { createServer } from "../server.js";
import { amtlicheKennzifferHinweis, createUstVaTools } from "./ustva-mapping.js";

const [tool] = createUstVaTools();
const parse = (r: { content: Array<{ text: string }> }) => JSON.parse(r.content[0].text);

describe("get_ustva_position: Abweichungen vom amtlichen Vordruck 2026", () => {
  it("3550/5550 bleibt bei BHBs Kz 90, meldet aber, dass steuerfreie Erwerbe amtlich in Kz 91 stehen", async () => {
    for (const account of [3550, 5550]) {
      const res = parse(await tool.handler({ account }));
      expect(res.treffer[0].kennziffer).toBe(90);
      expect(res.amtlicher_vordruck).toMatch(/Kz 91/);
      expect(res.amtlicher_vordruck).toMatch(/§§ 4b, 25c UStG/);
      expect(res.amtlicher_vordruck).toMatch(/Steuersatz von 0 %/);
      expect(res.amtlicher_vordruck).toMatch(/nicht geprüft/);
    }
  });

  it("Kz 90 und Kz 91 bekommen denselben Hinweis", async () => {
    for (const kennziffer of [90, 91]) {
      const res = parse(await tool.handler({ kennziffer }));
      expect(res.amtlicher_vordruck).toMatch(/Kz 91/);
    }
  });

  it("die Namenssuche, die 3550 findet, bekommt den Hinweis auch", async () => {
    const res = parse(await tool.handler({ search: "Steuerfreier innergemeinschaftlicher Erwerb" }));
    expect(res.treffer.some((t: { skr03: number }) => t.skr03 === 3550)).toBe(true);
    expect(res.amtlicher_vordruck).toMatch(/Kz 91/);
  });

  it("Kz 87 und die 0-%-Konten 8290 und 1714 nennen Kz 87 (Zeile 15) und verweisen auf die Vorschau", async () => {
    const k = parse(await tool.handler({ kennziffer: 87 }));
    expect(k.treffer).toEqual([]);
    expect(k.amtlicher_vordruck).toMatch(/Kz 87 \(Zeile 15\)/);
    expect(k.amtlicher_vordruck).toMatch(/§ 12 Abs\. 3 UStG/);
    expect(k.amtlicher_vordruck).toMatch(/8290/);
    expect(k.amtlicher_vordruck).toMatch(/USt-VA-Vorschau/);
    for (const account of [8290, 1714]) {
      const res = parse(await tool.handler({ account }));
      expect(res.amtlicher_vordruck).toMatch(/Kz 87/);
    }
  });

  it("andere Konten und Kennziffern bekommen keinen solchen Hinweis", async () => {
    for (const args of [{ account: 8400 }, { account: 1776 }, { kennziffer: 81 }, { search: "Dreiecksgeschäft" }]) {
      const res = parse(await tool.handler(args));
      expect(res.amtlicher_vordruck).toBeUndefined();
    }
    expect(amtlicheKennzifferHinweis({ account: 8400 })).toBeUndefined();
  });

  it("die Beschreibung des Tools nennt das Feld", () => {
    expect(tool.description).toMatch(/amtlicher_vordruck/);
  });

  it("das Feld besteht die Schemaprüfung des echten MCP-Clients", async () => {
    const server = createServer({} as BBClient);
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1" });
    await Promise.all([server.connect(a), client.connect(b)]);
    await client.listTools();
    const res = await client.callTool({ name: "get_ustva_position", arguments: { account: 3550 } });
    expect(res.isError).toBeFalsy();
    const data = (res.structuredContent as { data: { amtlicher_vordruck?: string } }).data;
    expect(data.amtlicher_vordruck).toMatch(/Kz 91/);
  });
});
