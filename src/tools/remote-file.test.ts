import { describe, expect, it, vi } from "vitest";
import { fetchRemoteFile, hostAllowed, isBlockedAddress, type HttpAnswer } from "./remote-file.js";

const pdfBytes = new Uint8Array(Buffer.from("%PDF-1.4 beispiel"));
const publicLookup = async () => [{ address: "93.184.216.34" }];
const allowedHosts = ["beispiel.example", "*.freigabe.example"];

function answer(body: Uint8Array, init: { status?: number; headers?: Record<string, string> } = {}): HttpAnswer {
  return {
    status: init.status ?? 200,
    headers: init.headers ?? {},
    body: (async function* () {
      yield body;
    })(),
    destroy: () => {},
  };
}

describe("isBlockedAddress", () => {
  it.each([
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "::1", "fd00::1", "fe80::1",
    "::ffff:10.0.0.1", "::ffff:a00:1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "64:ff9b::a00:1", "::a00:1", "0:0:0:0:0:ffff:c0a8:101",
  ])("blocks %s", (address) => expect(isBlockedAddress(address)).toBe(true));
  it.each(["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111"])("allows %s", (address) => expect(isBlockedAddress(address)).toBe(false));
});

describe("hostAllowed", () => {
  it("matches exact hosts and *.domain subdomains only, case-insensitively", () => {
    expect(hostAllowed("Beispiel.example", allowedHosts)).toBe(true);
    expect(hostAllowed("firma.freigabe.example", allowedHosts)).toBe(true);
    expect(hostAllowed("freigabe.example", allowedHosts)).toBe(false); // apex is not covered by *.
    expect(hostAllowed("evilfreigabe.example", allowedHosts)).toBe(false);
    expect(hostAllowed("beispiel.example.evil.test", allowedHosts)).toBe(false);
    expect(hostAllowed("beispiel.example", [])).toBe(false);
  });
});

describe("fetchRemoteFile", () => {
  const base = { allowedHosts, lookup: publicLookup };

  it("downloads and classifies a file from an allowed host", async () => {
    const get = vi.fn().mockResolvedValue(answer(pdfBytes));
    const file = await fetchRemoteFile("https://beispiel.example/beleg.pdf", { ...base, classify: true, get });
    expect(file.kind).toBe("pdf");
  });

  it("refuses every host when the allowlist is empty, and hosts outside it - before any connection", async () => {
    const get = vi.fn();
    await expect(fetchRemoteFile("https://beispiel.example/a.pdf", { ...base, allowedHosts: [], get })).rejects.toThrow(/download_hosts.*leer/);
    await expect(fetchRemoteFile("https://fremd.example/a.pdf", { ...base, get })).rejects.toThrow(/steht nicht in der Hausregel download_hosts/);
    expect(get).not.toHaveBeenCalled();
  });

  it("pins the connection to the address that was checked (rebinding: a second DNS answer is never used)", async () => {
    const lookup = vi.fn().mockResolvedValueOnce([{ address: "93.184.216.34" }]).mockResolvedValue([{ address: "169.254.169.254" }]);
    const get = vi.fn().mockResolvedValue(answer(pdfBytes));
    await fetchRemoteFile("https://beispiel.example/a.pdf", { allowedHosts, lookup, get });
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(expect.any(URL), { address: "93.184.216.34", family: 4 });
  });

  it("rejects http, credentials and hosts that resolve to internal addresses - before any connection", async () => {
    const get = vi.fn();
    await expect(fetchRemoteFile("http://beispiel.example/a.pdf", { ...base, get })).rejects.toThrow(/https/);
    await expect(fetchRemoteFile("https://user:pw@beispiel.example/a.pdf", { ...base, get })).rejects.toThrow(/Benutzername/);
    await expect(
      fetchRemoteFile("https://beispiel.example/a.pdf", { allowedHosts, lookup: async () => [{ address: "10.0.0.5" }], get })
    ).rejects.toThrow(/internes oder privates Netz/);
    await expect(
      fetchRemoteFile("https://[::ffff:10.0.0.1]/a.pdf", { allowedHosts: ["::ffff:a00:1"], lookup: publicLookup, get })
    ).rejects.toThrow(/internes oder privates Netz/);
    expect(get).not.toHaveBeenCalled();
  });

  it("re-checks allowlist and address on every redirect hop", async () => {
    const toOtherHost = vi.fn().mockResolvedValueOnce(answer(new Uint8Array(), { status: 302, headers: { location: "https://fremd.example/x" } }));
    await expect(fetchRemoteFile("https://beispiel.example/a.pdf", { ...base, get: toOtherHost })).rejects.toThrow(/steht nicht in der Hausregel/);
    expect(toOtherHost).toHaveBeenCalledTimes(1);

    let calls = 0;
    const lookup = async () => (calls++ === 0 ? [{ address: "93.184.216.34" }] : [{ address: "169.254.169.254" }]);
    const toInternal = vi.fn().mockResolvedValueOnce(answer(new Uint8Array(), { status: 302, headers: { location: "https://firma.freigabe.example/x" } }));
    await expect(fetchRemoteFile("https://beispiel.example/a.pdf", { allowedHosts, lookup, get: toInternal })).rejects.toThrow(/internes oder privates Netz/);
  });

  it("follows an allowed redirect and uses that hop's own checked address", async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce(answer(new Uint8Array(), { status: 302, headers: { location: "https://firma.freigabe.example/d.pdf" } }))
      .mockResolvedValueOnce(answer(pdfBytes));
    const lookup = vi.fn().mockResolvedValueOnce([{ address: "93.184.216.34" }]).mockResolvedValueOnce([{ address: "8.8.4.4" }]);
    const file = await fetchRemoteFile("https://beispiel.example/a", { allowedHosts, lookup, get, classify: true });
    expect(file.kind).toBe("pdf");
    expect(get.mock.calls[1][1]).toEqual({ address: "8.8.4.4", family: 4 });
  });

  it("refuses files over the size limit by header and while streaming, and non-2xx answers", async () => {
    const big = vi.fn().mockResolvedValue(answer(pdfBytes, { headers: { "content-length": String(16 * 1024 * 1024) } }));
    await expect(fetchRemoteFile("https://beispiel.example/a.pdf", { ...base, get: big })).rejects.toThrow(/15 MB/);
    const streamed = vi.fn().mockResolvedValue(answer(new Uint8Array(16 * 1024 * 1024)));
    await expect(fetchRemoteFile("https://beispiel.example/a.pdf", { ...base, get: streamed })).rejects.toThrow(/15 MB/);
    const notFound = vi.fn().mockResolvedValue(answer(new Uint8Array(), { status: 404 }));
    await expect(fetchRemoteFile("https://beispiel.example/a.pdf", { ...base, get: notFound })).rejects.toThrow(/HTTP 404/);
  });

  it("rejects unsupported file types when classifying", async () => {
    const html = vi.fn().mockResolvedValue(answer(new Uint8Array(Buffer.from("<html>Login</html>"))));
    await expect(fetchRemoteFile("https://beispiel.example/a", { ...base, classify: true, get: html })).rejects.toThrow(/XML|nicht unterstützt/);
  });
});
