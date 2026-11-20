import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPolicyTools, loadPolicy } from "./policy.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "bhb-policy-"));
  process.env.BHB_POLICY_FILE = join(dir, "sub", "policy.json");
});
afterEach(() => {
  delete process.env.BHB_POLICY_FILE;
});

const parse = (r: { content: Array<{ text: string }> }) => JSON.parse(r.content[0].text);

describe("policy tools", () => {
  it("defaults to ask when no file exists and get_policy is read-only", async () => {
    const [get] = createPolicyTools();
    expect(get.annotations).toEqual({ readOnlyHint: true, destructiveHint: false });
    const res = parse(await get.handler({} as never));
    expect(res.vat_policy.foreign_supplier_domestic_vat_no_rc_hint).toBe("ask");
    expect(res.history).toEqual([]);
  });

  it("set_policy refuses without confirm: true and writes nothing", async () => {
    const [, set] = createPolicyTools();
    await expect(set.handler({ foreign_supplier_domestic_vat_no_rc_hint: "as_invoiced", reason: "GF-Entscheidung", confirm: false } as never)).rejects.toThrow(/confirm: true/);
    await expect(readFile(process.env.BHB_POLICY_FILE!, "utf8")).rejects.toThrow();
  });

  it("set_policy persists the rule and appends to the history", async () => {
    const [get, set] = createPolicyTools();
    await set.handler({ foreign_supplier_domestic_vat_no_rc_hint: "as_invoiced", reason: "GF 11.10.: wie ausgewiesen", confirm: true } as never);
    await set.handler({ foreign_supplier_domestic_vat_no_rc_hint: "ask", reason: "GF: wieder offen", confirm: true } as never);
    const p = await loadPolicy();
    expect(p.vat_policy.foreign_supplier_domestic_vat_no_rc_hint).toBe("ask");
    expect(p.history.map((h) => h.change)).toEqual([
      { foreign_supplier_domestic_vat_no_rc_hint: { from: "ask", to: "as_invoiced" } },
      { foreign_supplier_domestic_vat_no_rc_hint: { from: "as_invoiced", to: "ask" } },
    ]);
    expect(parse(await get.handler({} as never)).history).toHaveLength(2);
  });

  it("a broken policy file is an error and is not overwritten", async () => {
    await writeFile(join(dir, "policy.json"), "{kaputt");
    process.env.BHB_POLICY_FILE = join(dir, "policy.json");
    await expect(loadPolicy()).rejects.toThrow(/kein gültiges JSON/);
    const [, set] = createPolicyTools();
    await expect(set.handler({ foreign_supplier_domestic_vat_no_rc_hint: "as_invoiced", reason: "GF-Entscheidung", confirm: true } as never)).rejects.toThrow();
    expect(await readFile(join(dir, "policy.json"), "utf8")).toBe("{kaputt");
  });

  it("kleinunternehmer: default null, set_policy setzt ihn einzeln, ohne die Regel für ausländische Anbieter zu ändern", async () => {
    const [get, set] = createPolicyTools();
    expect(parse(await get.handler({} as never)).tax_profile).toEqual({ kleinunternehmer: null, debitoren_kreditoren: null });
    await set.handler({ foreign_supplier_domestic_vat_no_rc_hint: "as_invoiced", reason: "GF 11.10.: wie ausgewiesen", confirm: true } as never);
    await set.handler({ kleinunternehmer: true, reason: "GF 09.11.: Kleinunternehmer nach § 19 UStG, Vorjahr 18.000 €", confirm: true } as never);
    const p = await loadPolicy();
    expect(p.tax_profile.kleinunternehmer).toBe(true);
    expect(p.vat_policy.foreign_supplier_domestic_vat_no_rc_hint).toBe("as_invoiced");
    expect(p.history.at(-1)!.change).toEqual({ kleinunternehmer: { from: null, to: true } });
    const res = parse(await get.handler({} as never));
    expect(res.tax_profile_meaning).toMatch(/§ 19 UStG/);
  });

  it("set_policy ohne zu ändernden Wert ist ein Fehler", async () => {
    const [, set] = createPolicyTools();
    await expect(set.handler({ reason: "GF-Entscheidung", confirm: true } as never)).rejects.toThrow(/mindestens/);
  });

  it("alte Policy-Dateien ohne tax_profile laden mit kleinunternehmer null; ein falscher Typ ist ein Fehler", async () => {
    await writeFile(join(dir, "alt.json"), JSON.stringify({ vat_policy: { foreign_supplier_domestic_vat_no_rc_hint: "ask" }, history: [] }));
    expect((await loadPolicy(join(dir, "alt.json"))).tax_profile).toEqual({ kleinunternehmer: null, debitoren_kreditoren: null });
    await writeFile(join(dir, "falsch.json"), JSON.stringify({ tax_profile: { kleinunternehmer: "ja" } }));
    await expect(loadPolicy(join(dir, "falsch.json"))).rejects.toThrow(/kleinunternehmer/);
  });

  it("rejects an unknown rule value in the file", async () => {
    await writeFile(join(dir, "p.json"), JSON.stringify({ vat_policy: { foreign_supplier_domestic_vat_no_rc_hint: "egal" } }));
    await expect(loadPolicy(join(dir, "p.json"))).rejects.toThrow(/unbekannter Wert/);
  });

  it("debitoren_kreditoren: default null, set/get Rundlauf, Altdatei ohne Schlüssel, altes gewinnermittlung wird ignoriert, ungültiger Wert", async () => {
    const [get, set] = createPolicyTools();
    const first = parse(await get.handler({} as never));
    expect(first.tax_profile.debitoren_kreditoren).toBeNull();
    expect(first.tax_profile.gewinnermittlung).toBeUndefined();
    expect(first.allowed_values.debitoren_kreditoren).toEqual(["aktiv", "aus", null]);
    expect(first.tax_profile_meaning).toBeTypeOf("string");
    expect(first.debitoren_kreditoren_meaning).toMatch(/nicht festgelegt/i);
    await set.handler({ debitoren_kreditoren: "aktiv", reason: "GF 10.11.: Debitoren und Kreditoren aktiviert", confirm: true } as never);
    const res = parse(await get.handler({} as never));
    expect(res.tax_profile).toEqual({ kleinunternehmer: null, debitoren_kreditoren: "aktiv" });
    expect(res.debitoren_kreditoren_meaning).toMatch(/Beleg/);
    expect((await loadPolicy()).history.at(-1)!.change).toEqual({ debitoren_kreditoren: { from: null, to: "aktiv" } });
    await set.handler({ debitoren_kreditoren: "aus", reason: "GF: Debitoren und Kreditoren aus", confirm: true } as never);
    expect((await loadPolicy()).tax_profile.debitoren_kreditoren).toBe("aus");
    expect(parse(await get.handler({} as never)).debitoren_kreditoren_meaning).toMatch(/Zahlung/);
    await set.handler({ kleinunternehmer: false, reason: "GF: Regelbesteuerung", confirm: true } as never);
    expect((await loadPolicy()).tax_profile).toEqual({ kleinunternehmer: false, debitoren_kreditoren: "aus" });
    await writeFile(join(dir, "alt2.json"), JSON.stringify({ tax_profile: { kleinunternehmer: true } }));
    expect((await loadPolicy(join(dir, "alt2.json"))).tax_profile).toEqual({ kleinunternehmer: true, debitoren_kreditoren: null });
    // the never-deployed field gewinnermittlung is ignored, not migrated
    await writeFile(join(dir, "alt3.json"), JSON.stringify({ tax_profile: { kleinunternehmer: true, gewinnermittlung: "bilanz" } }));
    expect((await loadPolicy(join(dir, "alt3.json"))).tax_profile).toEqual({ kleinunternehmer: true, debitoren_kreditoren: null });
    await writeFile(join(dir, "falsch2.json"), JSON.stringify({ tax_profile: { debitoren_kreditoren: "ja" } }));
    await expect(loadPolicy(join(dir, "falsch2.json"))).rejects.toThrow(/debitoren_kreditoren/);
  });

  it("set_policy lehnt einen ungültigen debitoren_kreditoren-Wert ab und kennt gewinnermittlung nicht mehr", async () => {
    const [, set] = createPolicyTools();
    const schema = z.object(set.inputSchema as never);
    expect(schema.safeParse({ debitoren_kreditoren: "ist", reason: "GF-Entscheidung", confirm: true }).success).toBe(false);
    expect(schema.safeParse({ debitoren_kreditoren: null, reason: "GF-Entscheidung", confirm: true }).success).toBe(true);
    expect(set.inputSchema).not.toHaveProperty("gewinnermittlung");
    expect(set.description).toMatch(/Debitoren und Kreditoren aktivieren/);
  });
});

describe("receipt_intake (E-Mail-Eingang für Belege)", () => {
  it("is empty by default and shipped with forward_only in get_policy", async () => {
    const { mkdtemp } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = await mkdtemp(join(tmpdir(), "bhb-policy-"));
    process.env.BHB_POLICY_FILE = join(dir, "policy.json");
    try {
      const [getPolicy, setPolicy] = createPolicyTools();
      const before = (await getPolicy.handler({})).structuredContent!.data as Record<string, any>;
      expect(before.receipt_intake).toEqual({ email: null, allowed_senders: [], forward_only: true });
      expect(before.receipt_intake_meaning).toContain("Nicht festgelegt");

      await setPolicy.handler({
        receipt_intake_email: "belege@beispiel-firma.example",
        receipt_intake_allowed_senders: ["gf@beispiel-firma.example"],
        reason: "GF hat die Eingangsadresse festgelegt",
        confirm: true,
      } as never);
      const after = (await getPolicy.handler({})).structuredContent!.data as Record<string, any>;
      expect(after.receipt_intake).toEqual({
        email: "belege@beispiel-firma.example",
        allowed_senders: ["gf@beispiel-firma.example"],
        forward_only: true,
      });
      expect(after.receipt_intake_meaning).toContain("explizitem Absenderkonto");
    } finally {
      delete process.env.BHB_POLICY_FILE;
    }
  });
});

describe("download_hosts (Hosts für Downloads per Link)", () => {
  it("is empty by default (downloads off) and can be set via set_policy", async () => {
    const { mkdtemp } = await import("node:fs/promises");
    const dir = await mkdtemp(join(tmpdir(), "bhb-policy-"));
    process.env.BHB_POLICY_FILE = join(dir, "policy.json");
    try {
      const [getPolicy, setPolicy] = createPolicyTools();
      const before = (await getPolicy.handler({})).structuredContent!.data as Record<string, any>;
      expect(before.download_hosts).toEqual([]);
      expect(before.download_hosts_meaning).toContain("sind aus");
      await setPolicy.handler({ download_hosts: ["*.sharepoint.com"], reason: "GF hat die Hosts festgelegt", confirm: true } as never);
      const after = (await getPolicy.handler({})).structuredContent!.data as Record<string, any>;
      expect(after.download_hosts).toEqual(["*.sharepoint.com"]);
      expect(after.download_hosts_meaning).toContain("*.sharepoint.com");
    } finally {
      delete process.env.BHB_POLICY_FILE;
    }
  });
});
