// Server-side download of a receipt file from a link (e.g. a SharePoint/OneDrive share link), so the file never passes through the
// model as base64. The URL comes from the model/user, so the fetch is guarded against SSRF: https only, only hosts from the house
// rule download_hosts (set_policy; empty = nothing is downloaded), no private, loopback or link-local targets, the CONNECTION is pinned
// to the address that was checked (custom lookup on node:https, so there is no second DNS answer to rebind), every redirect hop is
// checked again, a size cap while streaming and a timeout.
import { lookup } from "node:dns/promises";
import https from "node:https";
import net from "node:net";
import { loadPolicy } from "./policy.js";
import { classifyOriginal, MAX_ORIGINAL_BYTES, type OriginalKind } from "./entertainment-receipt-append.js";

const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 20_000;

type LookupFn = (host: string) => Promise<Array<{ address: string }>>;

export interface HttpAnswer {
  status: number;
  headers: Record<string, string | undefined>;
  body: AsyncIterable<Uint8Array>;
  destroy(): void;
}
// Opens ONE connection to exactly the given (already checked) address; TLS name and Host header stay the URL's host.
export type GetFn = (url: URL, pin: { address: string; family: 4 | 6 }) => Promise<HttpAnswer>;

export interface RemoteFileDeps {
  get?: GetFn;
  lookup?: LookupFn;
  // Allowed hosts ("example.com" or "*.example.com" for subdomains); default: house rule download_hosts.
  allowedHosts?: () => Promise<string[]>;
}

const defaultGet: GetFn = (url, pin) =>
  new Promise((resolve, reject) => {
    const request = https.get(
      url,
      {
        signal: AbortSignal.timeout(TIMEOUT_MS),
        lookup: ((_host: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) =>
          options?.all ? callback(null, [{ address: pin.address, family: pin.family }]) : callback(null, pin.address, pin.family)) as never,
      },
      (response) =>
        resolve({
          status: response.statusCode ?? 0,
          headers: Object.fromEntries(Object.entries(response.headers).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])),
          body: response,
          destroy: () => response.destroy(),
        })
    );
    request.on("error", reject);
  });

export function hostAllowed(host: string, patterns: readonly string[]): boolean {
  const h = host.toLowerCase();
  return patterns.some((raw) => {
    const p = raw.trim().toLowerCase();
    return p.startsWith("*.") ? h.endsWith(p.slice(1)) && h.length > p.length - 1 : h === p;
  });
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

async function assertAllowedPublicHttps(
  raw: string,
  resolve: LookupFn,
  allowed: readonly string[]
): Promise<{ url: URL; pin: { address: string; family: 4 | 6 } }> {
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
  if (!hostAllowed(host, allowed)) {
    throw new Error(
      `Der Host ${host} steht nicht in der Hausregel download_hosts` +
        (allowed.length === 0 ? " (sie ist leer: Downloads per Link sind aus)" : ` (erlaubt: ${allowed.join(", ")})`) +
        ". Den Nutzer fragen und die Hosts mit set_policy (download_hosts) festlegen, z. B. *.sharepoint.com. Es wurde nichts hochgeladen."
    );
  }
  const addresses = net.isIP(host) ? [{ address: host }] : await resolve(host).catch(() => []);
  if (addresses.length === 0) throw new Error(`Host ${host} lässt sich nicht auflösen. Es wurde nichts hochgeladen.`);
  if (addresses.some((a) => isBlockedAddress(a.address))) {
    throw new Error(`Der Host ${host} zeigt auf ein internes oder privates Netz und wird nicht geladen. Es wurde nichts hochgeladen.`);
  }
  const address = addresses[0].address;
  return { url, pin: { address, family: net.isIP(address) === 6 ? 6 : 4 } };
}

export interface RemoteFile {
  bytes: Uint8Array;
  // Only set with classify: true (PDF, PNG or JPEG by magic bytes).
  kind?: OriginalKind;
}

export async function fetchRemoteFile(
  rawUrl: string,
  options: { classify?: boolean; allowedHosts: readonly string[] } & Pick<RemoteFileDeps, "get" | "lookup">
): Promise<RemoteFile> {
  const get = options.get ?? defaultGet;
  const resolve: LookupFn = options.lookup ?? ((host) => lookup(host, { all: true }));
  let target = await assertAllowedPublicHttps(rawUrl, resolve, options.allowedHosts);

  let answer: HttpAnswer | undefined;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    try {
      answer = await get(target.url, target.pin);
    } catch (error) {
      throw new Error(`Download fehlgeschlagen (${error instanceof Error ? error.message : String(error)}). Es wurde nichts hochgeladen.`);
    }
    if (answer.status >= 300 && answer.status < 400) {
      const location = answer.headers.location;
      answer.destroy();
      if (!location) throw new Error("Weiterleitung ohne Ziel. Es wurde nichts hochgeladen.");
      if (hop === MAX_REDIRECTS) throw new Error(`Mehr als ${MAX_REDIRECTS} Weiterleitungen. Es wurde nichts hochgeladen.`);
      target = await assertAllowedPublicHttps(new URL(location, target.url).toString(), resolve, options.allowedHosts);
      continue;
    }
    break;
  }
  if (!answer || answer.status < 200 || answer.status >= 300) {
    answer?.destroy();
    throw new Error(`Download fehlgeschlagen (HTTP ${answer?.status ?? "?"}). Es wurde nichts hochgeladen.`);
  }
  const declared = Number(answer.headers["content-length"]);
  if (Number.isFinite(declared) && declared > MAX_ORIGINAL_BYTES) {
    answer.destroy();
    throw new Error("Die Datei ist größer als das Limit von 15 MB. Es wurde nichts hochgeladen.");
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of answer.body) {
    total += chunk.byteLength;
    if (total > MAX_ORIGINAL_BYTES) {
      answer.destroy();
      throw new Error("Die Datei ist größer als das Limit von 15 MB. Es wurde nichts hochgeladen.");
    }
    chunks.push(chunk);
  }
  if (total === 0) throw new Error("Die heruntergeladene Datei ist leer. Es wurde nichts hochgeladen.");
  const bytes = new Uint8Array(Buffer.concat(chunks));
  return options.classify ? { bytes, kind: classifyOriginal(bytes) } : { bytes };
}

// The entry point of the tools: allowed hosts from the injected loader or the house rule download_hosts.
export async function downloadFile(rawUrl: string, deps: RemoteFileDeps, classify: boolean): Promise<RemoteFile> {
  const allowedHosts = deps.allowedHosts ? await deps.allowedHosts() : (await loadPolicy()).download_hosts;
  return fetchRemoteFile(rawUrl, { classify, allowedHosts, get: deps.get, lookup: deps.lookup });
}
