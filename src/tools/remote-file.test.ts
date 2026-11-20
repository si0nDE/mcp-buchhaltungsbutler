import { describe, expect, it, vi } from "vitest";
import { fetchRemoteFile, isBlockedAddress } from "./remote-file.js";

const pdfBytes = new Uint8Array(Buffer.from("%PDF-1.4 beispiel"));
const publicLookup = async () => [{ address: "93.184.216.34" }];

function response(body: Uint8Array | null, init: { status?: number; headers?: Record<string, string> } = {}) {
  return new Response(body ? new Blob([body as BlobPart]) : null, { status: init.status ?? 200, headers: init.headers });
}

describe("isBlockedAddress", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "::ffff:a00:1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "64:ff9b::a00:1", "::a00:1", "0:0:0:0:0:ffff:c0a8:101"])(
    "blocks %s",
    (address) => expect(isBlockedAddress(address)).toBe(true)
  );
  it.each(["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111"])("allows %s", (address) => expect(isBlockedAddress(address)).toBe(false));
});

describe("fetchRemoteFile", () => {
  it("blocks the URL-normalised IPv4-mapped form as an IP literal host", async () => {
    const fetchMock = vi.fn();
    await expect(fetchRemoteFile("https://[::ffff:10.0.0.1]/a.pdf", { fetch: fetchMock, lookup: publicLookup })).rejects.toThrow(/internes oder privates Netz/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("downloads and classifies a public https file", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(pdfBytes));
    const file = await fetchRemoteFile("https://beispiel.example/beleg.pdf", { classify: true, fetch: fetchMock, lookup: publicLookup });
    expect(file.kind).toBe("pdf");
    expect(Buffer.from(file.bytes).toString()).toContain("%PDF");
  });

  it("rejects http, credentials in the URL and hosts that resolve to internal addresses - before any request", async () => {
    const fetchMock = vi.fn();
    const deps = { fetch: fetchMock, lookup: publicLookup };
    await expect(fetchRemoteFile("http://beispiel.example/a.pdf", deps)).rejects.toThrow(/https/);
    await expect(fetchRemoteFile("https://user:pw@beispiel.example/a.pdf", deps)).rejects.toThrow(/Benutzername/);
    await expect(fetchRemoteFile("https://169.254.169.254/latest", deps)).rejects.toThrow(/internes oder privates Netz/);
    await expect(
      fetchRemoteFile("https://intern.example/a.pdf", { fetch: fetchMock, lookup: async () => [{ address: "10.0.0.5" }] })
    ).rejects.toThrow(/internes oder privates Netz/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("re-checks every redirect hop (public -> internal is refused)", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(null, { status: 302, headers: { location: "https://metadata.example/x" } }));
    let calls = 0;
    const lookup = async () => (calls++ === 0 ? [{ address: "93.184.216.34" }] : [{ address: "169.254.169.254" }]);
    await expect(fetchRemoteFile("https://beispiel.example/a.pdf", { fetch: fetchMock, lookup })).rejects.toThrow(/internes oder privates Netz/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses files over the size limit by header and while streaming, and non-2xx answers", async () => {
    const big = vi.fn().mockResolvedValue(response(pdfBytes, { headers: { "content-length": String(16 * 1024 * 1024) } }));
    await expect(fetchRemoteFile("https://beispiel.example/a.pdf", { fetch: big, lookup: publicLookup })).rejects.toThrow(/15 MB/);
    const streamed = vi.fn().mockResolvedValue(response(new Uint8Array(16 * 1024 * 1024)));
    await expect(fetchRemoteFile("https://beispiel.example/a.pdf", { fetch: streamed, lookup: publicLookup })).rejects.toThrow(/15 MB/);
    const notFound = vi.fn().mockResolvedValue(response(null, { status: 404 }));
    await expect(fetchRemoteFile("https://beispiel.example/a.pdf", { fetch: notFound, lookup: publicLookup })).rejects.toThrow(/HTTP 404/);
  });

  it("rejects unsupported file types when classifying", async () => {
    const html = vi.fn().mockResolvedValue(response(new Uint8Array(Buffer.from("<html>Login</html>"))));
    await expect(fetchRemoteFile("https://beispiel.example/a", { classify: true, fetch: html, lookup: publicLookup })).rejects.toThrow(/XML|nicht unterstützt/);
  });
});
