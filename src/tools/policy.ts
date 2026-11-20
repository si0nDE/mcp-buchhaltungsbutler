import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { defineTool, OBJECT_OUTPUT_SHAPE, ok, type ToolDef } from "./types.js";

// Hausregeln der Geschäftsführung für Rechtsfragen ohne eindeutige Antwort. Sie werden einmal festgelegt und vom Audit respektiert,
// statt in jeder Prüfung neu diskutiert zu werden. Bewusst nicht in den allgemeinen Server-Instruktionen: die Regel gilt je Mandant.
// Gespeichert als JSON-Datei (BHB_POLICY_FILE, Standard ~/.mcp-buchhaltungsbutler/policy.json); im Container ein Volume einhängen,
// sonst ist sie nach einem Neustart weg.

export const FOREIGN_SUPPLIER_RULES = ["ask", "as_invoiced", "reverse_charge_strict"] as const;
export type ForeignSupplierRule = (typeof FOREIGN_SUPPLIER_RULES)[number];

export const DEBITOREN_KREDITOREN_VALUES = ["aktiv", "aus"] as const;
export type DebitorenKreditoren = (typeof DEBITOREN_KREDITOREN_VALUES)[number];

export interface Policy {
  vat_policy: { foreign_supplier_domestic_vat_no_rc_hint: ForeignSupplierRule };
  // Kleinunternehmer nach § 19 UStG: true, false oder null (nicht festgelegt). Die BHB-API liefert den Status nicht.
  // Debitoren/Kreditoren: "aktiv" (BHB-Einstellung 'Debitoren und Kreditoren aktivieren', Modi Selektiv und Sammelkonto zählen als aktiv),
  // "aus" oder null (nicht festgelegt). Wird nie aus Buchungen abgeleitet.
  tax_profile: { kleinunternehmer: boolean | null; debitoren_kreditoren: DebitorenKreditoren | null };
  // E-Mail-Eingang für Belege: Adresse der Firma und die Absenderkonten, von denen aus gesendet werden darf. Nie die BHB-Adresse direkt.
  receipt_intake: { email: string | null; allowed_senders: string[] };
  // Hosts, von denen der Konnektor Belegdateien per Link laden darf (bill_urls, file_url): "host" oder "*.domain" für Subdomains.
  // Leer = Downloads per Link sind aus.
  download_hosts: string[];
  history: Array<{ at: string; change: Record<string, unknown>; reason: string }>;
}

export const DEFAULT_POLICY: Policy = {
  vat_policy: { foreign_supplier_domestic_vat_no_rc_hint: "ask" },
  tax_profile: { kleinunternehmer: null, debitoren_kreditoren: null },
  receipt_intake: { email: null, allowed_senders: [] },
  download_hosts: [],
  history: [],
};

export const policyFilePath = () => process.env.BHB_POLICY_FILE?.trim() || join(homedir(), ".mcp-buchhaltungsbutler", "policy.json");

export async function loadPolicy(path = policyFilePath()): Promise<Policy> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return structuredClone(DEFAULT_POLICY);
    throw new Error(`Policy-Datei ${path} nicht lesbar: ${(e as Error).message}`);
  }
  let parsed: Partial<Policy>;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Policy-Datei ${path} ist kein gültiges JSON. Nicht überschrieben; Datei prüfen oder löschen.`);
  }
  const rule = parsed.vat_policy?.foreign_supplier_domestic_vat_no_rc_hint;
  if (rule !== undefined && !FOREIGN_SUPPLIER_RULES.includes(rule)) {
    throw new Error(`Policy-Datei ${path}: unbekannter Wert "${String(rule)}" (erlaubt: ${FOREIGN_SUPPLIER_RULES.join(", ")}).`);
  }
  const ku = parsed.tax_profile?.kleinunternehmer;
  if (ku !== undefined && ku !== null && typeof ku !== "boolean") {
    throw new Error(`Policy-Datei ${path}: tax_profile.kleinunternehmer muss true, false oder null sein, ist "${String(ku)}".`);
  }
  // ein altes Feld "gewinnermittlung" (nie ausgeliefert) wird ignoriert
  const dk = parsed.tax_profile?.debitoren_kreditoren;
  if (dk !== undefined && dk !== null && !DEBITOREN_KREDITOREN_VALUES.includes(dk)) {
    throw new Error(`Policy-Datei ${path}: tax_profile.debitoren_kreditoren muss "aktiv", "aus" oder null sein, ist "${String(dk)}".`);
  }
  const intake = parsed.receipt_intake;
  if (intake !== undefined && intake !== null) {
    const emailOk = intake.email === null || typeof intake.email === "string";
    const sendersOk = Array.isArray(intake.allowed_senders) && intake.allowed_senders.every((a) => typeof a === "string");
    if (!emailOk || !sendersOk) {
      throw new Error(`Policy-Datei ${path}: receipt_intake braucht email (Text oder null) und allowed_senders (Liste von Texten).`);
    }
  }
  const hosts = parsed.download_hosts;
  if (hosts !== undefined && !(Array.isArray(hosts) && hosts.every((h) => typeof h === "string"))) {
    throw new Error(`Policy-Datei ${path}: download_hosts muss eine Liste von Texten sein.`);
  }
  return {
    vat_policy: { foreign_supplier_domestic_vat_no_rc_hint: rule ?? "ask" },
    tax_profile: { kleinunternehmer: ku ?? null, debitoren_kreditoren: dk ?? null },
    receipt_intake: { email: intake?.email ?? null, allowed_senders: intake?.allowed_senders ?? [] },
    download_hosts: hosts ?? [],
    history: Array.isArray(parsed.history) ? parsed.history : [],
  };
}

const kuText = (ku: boolean | null) =>
  ku === true
    ? "Kleinunternehmer nach § 19 UStG: create_invoice lehnt Steuerausweis ab (§ 14c UStG) und prüft den Hinweis auf die Steuerbefreiung, Buchungen mit Vorsteuer oder Umsatzsteuer werden gemeldet (get_booking_guide kleinunternehmer)."
    : ku === false
      ? "Regelbesteuerung (kein Kleinunternehmer)."
      : "Nicht festgelegt: keine Kleinunternehmer-Prüfung. Den Nutzer fragen, wenn es darauf ankommt.";

const dkText = (dk: DebitorenKreditoren | null) =>
  dk === "aktiv"
    ? "Debitoren/Kreditoren aktiv: gebucht wird der Beleg auf den Kreditor (add_receipt_postings), die Zahlung gleicht ihn nur aus (0_none). Der Buchungsvorschlag für gemischte Belege richtet sich danach; das Auslagenkonto wird beim Upload nicht mitgegeben."
    : dk === "aus"
      ? "Debitoren/Kreditoren aus: es gibt keine Beleg-Buchung, gebucht wird die Zahlung (add_transaction_postings). Der Buchungsvorschlag für gemischte Belege richtet sich danach."
      : "Nicht festgelegt: der Buchungsvorschlag für gemischte Belege entscheidet nichts und beschreibt beide Wege. Den Nutzer fragen (BHB-Einstellung 'Debitoren und Kreditoren aktivieren').";

const intakeText = (intake: Policy["receipt_intake"]) =>
  intake.email
    ? `Belege nur an ${intake.email} mailen, nie direkt an die BuchhaltungsButler-Adresse, immer mit explizitem Absenderkonto` +
      (intake.allowed_senders.length > 0 ? ` aus: ${intake.allowed_senders.join(", ")}` : " (allowed_senders ist leer: den Nutzer nach dem Absenderkonto fragen)") +
      " und erst nach Bestätigung von Empfänger, Absender, Betreff und Anhang."
    : "Nicht festgelegt: Eingangsadresse und Absenderkonten beim Nutzer erfragen und mit set_policy festlegen, bevor ein Beleg per Mail verschickt wird.";

const hostsText = (hosts: string[]) =>
  hosts.length > 0
    ? `Belegdateien dürfen per Link nur von diesen Hosts geladen werden: ${hosts.join(", ")} (bill_urls, file_url; Weiterleitungen werden je Schritt geprüft).`
    : "Leer: Downloads per Link (bill_urls, file_url) sind aus. Den Nutzer fragen, von welchen Hosts Belege kommen (z. B. *.sharepoint.com), und mit set_policy festlegen.";

const RULE_TEXT: Record<ForeignSupplierRule, string> = {
  ask: "Jeder Fall wird als Entscheidung gemeldet.",
  as_invoiced: "Ausländischer Anbieter, deutsche USt ausgewiesen, kein Reverse-Charge-Hinweis: wie ausgewiesen buchen (Vorsteuer), kein § 13b.",
  reverse_charge_strict:
    "Ausländischer Anbieter, deutsche USt ausgewiesen, kein Hinweis: § 13b kraft Gesetzes anwenden, die ausgewiesene Steuer ist nicht als Vorsteuer abziehbar.",
};

export function createPolicyTools(): [ToolDef, ToolDef] {
  const getPolicy = defineTool({
    name: "get_policy",
    description:
      "Read the house rules (Hausregeln) of this client for legal questions without a clear answer, e.g. foreign suppliers that show German VAT without a " +
      "reverse-charge note (audit_vat_period respects it; default 'ask' = report every case as a decision), and the tax profile: kleinunternehmer " +
      "(§ 19 UStG; true, false or null = not set; the BHB API does not expose it) and debitoren_kreditoren ('aktiv', 'aus' or null = not set; whether the Debitoren-/Kreditorenbuchhaltung " +
      "is active in BuchhaltungsButler; steers the booking proposal after a mixed receipt). Read-only.",
    annotations: { readOnlyHint: true, destructiveHint: false },
    outputSchema: OBJECT_OUTPUT_SHAPE,
    inputSchema: {},
    async handler() {
      const policy = await loadPolicy();
      return ok({
        file: policyFilePath(),
        vat_policy: policy.vat_policy,
        meaning: RULE_TEXT[policy.vat_policy.foreign_supplier_domestic_vat_no_rc_hint],
        tax_profile: policy.tax_profile,
        tax_profile_meaning: kuText(policy.tax_profile.kleinunternehmer),
        debitoren_kreditoren_meaning: dkText(policy.tax_profile.debitoren_kreditoren),
        receipt_intake: { ...policy.receipt_intake, forward_only: true },
        receipt_intake_meaning: intakeText(policy.receipt_intake),
        download_hosts: policy.download_hosts,
        download_hosts_meaning: hostsText(policy.download_hosts),
        allowed_values: {
          foreign_supplier_domestic_vat_no_rc_hint: FOREIGN_SUPPLIER_RULES,
          kleinunternehmer: [true, false, null],
          debitoren_kreditoren: [...DEBITOREN_KREDITOREN_VALUES, null],
        },
        history: policy.history.slice(-10),
      });
    },
  });

  const setPolicy = defineTool({
    name: "set_policy",
    description:
      "Change a house rule. Only after the user decided it explicitly, never on your own judgment: confirm must be true, reason says who decided what " +
      "(it goes into the change history). Give at least one of: foreign_supplier_domestic_vat_no_rc_hint: 'ask' (default), 'as_invoiced' (book as invoiced, " +
      "Vorsteuer, no § 13b) or 'reverse_charge_strict' (§ 13b by law, invoiced VAT not deductible); kleinunternehmer: true (§ 19 UStG applies), false " +
      "(Regelbesteuerung) or null (unknown). Set kleinunternehmer only from the user's or Steuerberater's statement, never from the bookings; when the limit " +
      "is exceeded mid-year or the user waived § 19 (Verzicht), set it to false. debitoren_kreditoren: 'aktiv', 'aus' or null; it mirrors the BuchhaltungsButler setting 'Debitoren und Kreditoren aktivieren' " +
      "(the modes Selektiv and Sammelkonto count as 'aktiv'); set it only from the user's statement or the BHB settings they read out, never infer it from the bookings. Writes the policy file (BHB_POLICY_FILE); the file must persist (volume in a container).",
    annotations: { readOnlyHint: false, destructiveHint: false },
    outputSchema: OBJECT_OUTPUT_SHAPE,
    inputSchema: {
      foreign_supplier_domestic_vat_no_rc_hint: z.enum(FOREIGN_SUPPLIER_RULES).optional(),
      kleinunternehmer: z.boolean().nullable().optional().describe("§ 19 UStG: true = Kleinunternehmer, false = Regelbesteuerung, null = nicht festgelegt."),
      debitoren_kreditoren: z
        .enum(DEBITOREN_KREDITOREN_VALUES)
        .nullable()
        .optional()
        .describe("'aktiv' = Debitoren und Kreditoren aktiviert (auch Selektiv/Sammelkonto), 'aus' = nicht aktiviert, null = nicht festgelegt."),
      receipt_intake_email: z
        .string()
        .email()
        .nullable()
        .optional()
        .describe("Eingangsadresse der Firma für Belege per Mail (nicht die BuchhaltungsButler-Adresse selbst); null = nicht festgelegt."),
      receipt_intake_allowed_senders: z
        .array(z.string().email())
        .optional()
        .describe("Absenderkonten, von denen aus Belege an die Eingangsadresse gesendet werden dürfen. Ersetzt die bisherige Liste."),
      download_hosts: z
        .array(z.string().min(3))
        .optional()
        .describe(
          'Hosts, von denen Belegdateien per Link geladen werden dürfen ("example.com" genau, "*.example.com" alle Subdomains, nicht die Hauptdomain). ' +
            "Ersetzt die bisherige Liste, leer = aus. Nur nach Entscheidung des Nutzers; Weiterleitungsziele (z. B. bei OneDrive-Kurzlinks) müssen ebenfalls enthalten sein."
        ),
      reason: z.string().min(5).describe("Who decided what and why, e.g. 'GF 11.10.2026: wie ausgewiesen buchen, Differenz ca. 12 € je Quartal'."),
      confirm: z.boolean().describe("Must be true: the user confirmed the change."),
    },
    async handler(args) {
      if (args.confirm !== true) throw new Error("set_policy ändert eine Hausregel nur mit confirm: true nach ausdrücklicher Entscheidung des Nutzers.");
      if (
        args.foreign_supplier_domestic_vat_no_rc_hint === undefined &&
        args.kleinunternehmer === undefined &&
        args.debitoren_kreditoren === undefined &&
        args.receipt_intake_email === undefined &&
        args.receipt_intake_allowed_senders === undefined &&
        args.download_hosts === undefined
      ) {
        throw new Error(
          "set_policy braucht mindestens einen Wert: foreign_supplier_domestic_vat_no_rc_hint, kleinunternehmer, debitoren_kreditoren, receipt_intake_email, receipt_intake_allowed_senders oder download_hosts."
        );
      }
      const path = policyFilePath();
      const before = await loadPolicy(path);
      const change: Record<string, unknown> = {};
      const rule = args.foreign_supplier_domestic_vat_no_rc_hint ?? before.vat_policy.foreign_supplier_domestic_vat_no_rc_hint;
      if (args.foreign_supplier_domestic_vat_no_rc_hint !== undefined) {
        change.foreign_supplier_domestic_vat_no_rc_hint = { from: before.vat_policy.foreign_supplier_domestic_vat_no_rc_hint, to: rule };
      }
      const ku = args.kleinunternehmer === undefined ? before.tax_profile.kleinunternehmer : args.kleinunternehmer;
      if (args.kleinunternehmer !== undefined) change.kleinunternehmer = { from: before.tax_profile.kleinunternehmer, to: ku };
      const dk = args.debitoren_kreditoren === undefined ? before.tax_profile.debitoren_kreditoren : args.debitoren_kreditoren;
      if (args.debitoren_kreditoren !== undefined) change.debitoren_kreditoren = { from: before.tax_profile.debitoren_kreditoren, to: dk };
      const intake = {
        email: args.receipt_intake_email === undefined ? before.receipt_intake.email : args.receipt_intake_email,
        allowed_senders: args.receipt_intake_allowed_senders ?? before.receipt_intake.allowed_senders,
      };
      if (args.receipt_intake_email !== undefined) change.receipt_intake_email = { from: before.receipt_intake.email, to: intake.email };
      if (args.receipt_intake_allowed_senders !== undefined) {
        change.receipt_intake_allowed_senders = { from: before.receipt_intake.allowed_senders, to: intake.allowed_senders };
      }
      const downloadHosts = args.download_hosts ?? before.download_hosts;
      if (args.download_hosts !== undefined) change.download_hosts = { from: before.download_hosts, to: downloadHosts };
      const next: Policy = {
        vat_policy: { foreign_supplier_domestic_vat_no_rc_hint: rule },
        tax_profile: { kleinunternehmer: ku, debitoren_kreditoren: dk },
        receipt_intake: intake,
        download_hosts: downloadHosts,
        history: [...before.history, { at: new Date().toISOString(), change, reason: args.reason }],
      };
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, JSON.stringify(next, null, 2) + "\n", "utf8");
      return ok({
        file: path,
        vat_policy: next.vat_policy,
        tax_profile: next.tax_profile,
        previous: before.vat_policy.foreign_supplier_domestic_vat_no_rc_hint,
        change,
        meaning: RULE_TEXT[rule],
        tax_profile_meaning: kuText(ku),
        debitoren_kreditoren_meaning: dkText(dk),
        receipt_intake: { ...intake, forward_only: true },
        receipt_intake_meaning: intakeText(intake),
        download_hosts: downloadHosts,
        download_hosts_meaning: hostsText(downloadHosts),
      });
    },
  });

  return [getPolicy, setPolicy];
}
