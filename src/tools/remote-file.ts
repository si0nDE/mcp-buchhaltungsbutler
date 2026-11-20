// Server-side download of a receipt file from a link (e.g. a SharePoint/OneDrive share link), so the file never passes through the
// model as base64. The URL comes from the model/user, so the fetch is guarded against SSRF: https only, no private, loopback or
// link-local targets (checked on every redirect hop), a size cap while streaming and a timeout. Residual risk: DNS rebinding between
// the address check and the connection cannot be excluded with the platform fetch.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { classifyOriginal, MAX_ORIGINAL_BYTES, type OriginalKind } from "./entertainment-receipt-append.js";

const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 20_000;

type LookupFn = (host: string) => Promise<Array<{ address: string }>>;
type FetchFn = typeof fetch;

export interface RemoteFileDeps {
  fetch?: FetchFn;
  lookup?: LookupFn;
}

function isPrivateIPv4(address: string): boolean {
  const [a, b] = address.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    a >= 224 // multicast, reserved
  );
}

export function isBlockedAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return isPrivateIPv4(address);
  if (version === 6) {
    const lower = address.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped) return isPrivateIPv4(mapped[1]);
    return lower === "::" || lower === "::1" || lower.startsWith("fe8") || lower.startsWith("fe9") || lower.startsWith("fea") || lower.startsWith("feb") || /^f[cd]/.test(lower);
  }
  return true; // not an IP at all: never reached for resolved addresses
}

async function assertPublicHttps(raw: string, resolve: LookupFn): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Ungültige URL "${raw}". Es wurde nichts hochgeladen.`);
  }
  if (url.protocol !== "https:") {
    throw new Error(`Nur https-Links sind erlaubt (erhalten: ${url.protocol}). Es wurde nichts hochgeladen.`);
  }
  if (url.username || url.password) {
    throw new Error("Links mit Benutzername/Passwort in der URL werden nicht geladen. Es wurde nichts hochgeladen.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [{ address: host }] : await resolve(host).catch(() => []);
  if (addresses.length === 0) throw new Error(`Host ${host} lässt sich nicht auflösen. Es wurde nichts hochgeladen.`);
  if (addresses.some((a) => isBlockedAddress(a.address))) {
    throw new Error(`Der Host ${host} zeigt auf ein internes oder privates Netz und wird nicht geladen. Es wurde nichts hochgeladen.`);
  }
  return url;
}

export interface RemoteFile {
  bytes: Uint8Array;
  // Only set with classify: true (PDF, PNG or JPEG by magic bytes).
  kind?: OriginalKind;
}

export async function fetchRemoteFile(rawUrl: string, options: { classify?: boolean } & RemoteFileDeps = {}): Promise<RemoteFile> {
  const doFetch = options.fetch ?? fetch;
  const resolve: LookupFn = options.lookup ?? ((host) => lookup(host, { all: true }));
  let url = await assertPublicHttps(rawUrl, resolve);

  let response: Response | undefined;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    try {
      response = await doFetch(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      throw new Error(`Download fehlgeschlagen (${error instanceof Error ? error.message : String(error)}). Es wurde nichts hochgeladen.`);
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new Error("Weiterleitung ohne Ziel. Es wurde nichts hochgeladen.");
      if (hop === MAX_REDIRECTS) throw new Error(`Mehr als ${MAX_REDIRECTS} Weiterleitungen. Es wurde nichts hochgeladen.`);
      url = await assertPublicHttps(new URL(location, url).toString(), resolve);
      continue;
    }
    break;
  }
  if (!response || !response.ok) {
    throw new Error(`Download fehlgeschlagen (HTTP ${response?.status ?? "?"}). Es wurde nichts hochgeladen.`);
  }
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_ORIGINAL_BYTES) {
    throw new Error(`Die Datei ist größer als das Limit von 15 MB. Es wurde nichts hochgeladen.`);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Leere Antwort. Es wurde nichts hochgeladen.");
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_ORIGINAL_BYTES) {
      await reader.cancel();
      throw new Error("Die Datei ist größer als das Limit von 15 MB. Es wurde nichts hochgeladen.");
    }
    chunks.push(value);
  }
  if (total === 0) throw new Error("Die heruntergeladene Datei ist leer. Es wurde nichts hochgeladen.");
  const bytes = new Uint8Array(Buffer.concat(chunks));
  return options.classify ? { bytes, kind: classifyOriginal(bytes) } : { bytes };
}
