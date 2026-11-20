// Server-side download of a receipt file from a link (e.g. a SharePoint/OneDrive share link), so the file never passes through the
// model as base64. The URL comes from the model/user, so the fetch is guarded against SSRF: https only, no private, loopback or
// link-local targets (checked on every redirect hop), a size cap while streaming and a timeout. Residual risk: DNS rebinding between
// the address check and the connection cannot be excluded with the platform fetch.
import { lookup } from "node:dns/promises";
import net from "node:net";
import { classifyOriginal, MAX_ORIGINAL_BYTES, type OriginalKind } from "./entertainment-receipt-append.js";

const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 20_000;

type LookupFn = (host: string) => Promise<Array<{ address: string }>>;
type FetchFn = typeof fetch;

export interface RemoteFileDeps {
  fetch?: FetchFn;
  lookup?: LookupFn;
}

// Blocked ranges, checked with net.BlockList so every notation of an address (also the hex form of IPv4-mapped IPv6 that the URL
// parser produces, e.g. ::ffff:a00:1) is compared as bytes. IPv4-mapped IPv6 is matched against the IPv4 ranges by BlockList itself
// (a ::ffff:0:0/96 entry would block every IPv4 address).
const blocked = new net.BlockList();
for (const [net4, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(net4, prefix, "ipv4");
}
for (const [net6, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["::", 96], // IPv4-compatible
  ["64:ff9b::", 96], // NAT64
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
  ["2001:db8::", 32],
] as const) {
  blocked.addSubnet(net6, prefix, "ipv6");
}

export function isBlockedAddress(address: string): boolean {
  const version = net.isIP(address);
  if (version === 0) return true; // not an IP at all: never allowed
  return blocked.check(address, version === 6 ? "ipv6" : "ipv4");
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
  const addresses = net.isIP(host) ? [{ address: host }] : await resolve(host).catch(() => []);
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
