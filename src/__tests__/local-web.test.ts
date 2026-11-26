import { describe, expect, it, vi } from "vitest";
import {
  executeLocalWebTool,
  fetchLocalWebText,
  LOCAL_WEB_MAX_RESPONSE_BYTES,
  LOCAL_WEB_TIMEOUT_MS,
  LOCAL_WEB_TOOLS,
} from "../local-web.js";
import type { LocalWebAddress, LocalWebDependencies, LocalWebRequestOptions, LocalWebResponse } from "../local-web.js";

const publicAddress: LocalWebAddress = { address: "93.184.216.34", family: 4 };
function response(status: number, body: string, headers: Record<string, string | undefined> = { "content-type": "text/plain; charset=utf-8" }): LocalWebResponse {
  return { status, headers, body: Buffer.from(body, "utf8") };
}
function mocks(result: LocalWebResponse = response(200, "ok")) {
  const resolveAll = vi.fn(async (_host: string) => [publicAddress]);
  const request = vi.fn(async (_url: URL, _options: LocalWebRequestOptions) => result);
  return { dependencies: { resolveAll, request } satisfies LocalWebDependencies, resolveAll, request };
}

describe("bounded public read-only web research", () => {
  it("exposes exactly one GET-only public web tool and fixed safety limits", () => {
    expect(LOCAL_WEB_TOOLS.map((tool) => tool.function.name)).toEqual(["web_get"]);
    expect(LOCAL_WEB_TIMEOUT_MS).toBe(12_000);
    expect(LOCAL_WEB_MAX_RESPONSE_BYTES).toBe(512 * 1024);
  });

  it.each([
    "file:///C:/Windows/win.ini",
    "ftp://example.com/resource",
    "gopher://example.com/",
    "not a URL",
  ])("rejects non-HTTP protocols or malformed URLs before request: %s", async (target) => {
    const { dependencies, request, resolveAll } = mocks();
    await expect(fetchLocalWebText(target, dependencies)).rejects.toThrow();
    expect(resolveAll).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    "http://localhost/",
    "https://service.localhost/data",
    "http://127.0.0.1/",
    "http://0.0.0.0/",
    "http://10.2.3.4/",
    "http://172.16.0.1/",
    "http://172.31.255.254/",
    "http://192.168.1.5/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/",
    "http://[fc00::1]/",
    "http://[fe80::1]/",
    "http://[2001:db8::1]/",
  ])("blocks local, private, link-local, or reserved literal hosts: %s", async (target) => {
    const { dependencies, request, resolveAll } = mocks();
    await expect(fetchLocalWebText(target, dependencies)).rejects.toThrow();
    expect(resolveAll).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it.each(["172.32.0.1", "8.8.8.8"]) ("allows a public IPv4 literal through validation: %s", async (ip) => {
    const { dependencies, request } = mocks();
    await fetchLocalWebText(`https://${ip}/`, dependencies);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[1].addresses[0]?.address).toBe(ip);
  });

  it("blocks a public-looking hostname when any DNS answer is private", async () => {
    const request = vi.fn(async () => response(200, "should not be fetched"));
    const dependencies: LocalWebDependencies = {
      resolveAll: async () => [publicAddress, { address: "192.168.1.12", family: 4 }],
      request,
    };
    await expect(fetchLocalWebText("https://public.example.com/", dependencies)).rejects.toThrow(/resolves to a private/);
    expect(request).not.toHaveBeenCalled();
  });

  it("sends a single bounded request with a user agent and extracts readable HTML", async () => {
    const html = `<html><head><title>Hidden title</title><style>.x{color:red}</style></head><body><nav>Menu noise</nav><main><h1>Market opportunity</h1><p>Useful &amp; readable.</p><a href="https://example.org/source">Source</a><script>secret()</script></main></body></html>`;
    const { dependencies, request } = mocks(response(200, html, { "content-type": "text/html; charset=utf-8" }));
    const output = JSON.parse(await fetchLocalWebText("https://public.example.com/research", dependencies)) as { text: string; url: string; contentType: string; truncated: boolean };
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[0].protocol).toBe("https:");
    expect(request.mock.calls[0]?.[1].userAgent).toMatch(/LocalAgentCommandCenter/);
    expect(request.mock.calls[0]?.[1].timeoutMs).toBe(LOCAL_WEB_TIMEOUT_MS);
    expect(request.mock.calls[0]?.[1].maxResponseBytes).toBe(LOCAL_WEB_MAX_RESPONSE_BYTES);
    expect(output.url).toBe("https://public.example.com/research");
    expect(output.contentType).toBe("text/html");
    expect(output.text).toContain("# Market opportunity");
    expect(output.text).toContain("Useful & readable.");
    expect(output.text).toContain("Source (https://example.org/source)");
    expect(output.text).not.toMatch(/Menu noise|secret\(\)|color:red/);
    expect(output.truncated).toBe(false);
  });

  it("revalidates every redirect and refuses a redirect to localhost", async () => {
    const request = vi.fn(async () => response(302, "", { location: "https://127.0.0.1/private" }));
    const dependencies: LocalWebDependencies = { resolveAll: async () => [publicAddress], request };
    await expect(fetchLocalWebText("https://public.example.com/", dependencies)).rejects.toThrow(/Private|Local/);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("blocks HTTPS downgrade redirects and bounds redirect count", async () => {
    const downgrade: LocalWebDependencies = {
      resolveAll: async () => [publicAddress],
      request: async () => response(301, "", { location: "http://public.example.com/next" }),
    };
    await expect(fetchLocalWebText("https://public.example.com/", downgrade)).rejects.toThrow(/downgrade/);
    let calls = 0;
    const loop: LocalWebDependencies = {
      resolveAll: async () => [publicAddress],
      request: async () => { calls++; return response(302, "", { location: "/again" }); },
    };
    await expect(fetchLocalWebText("https://public.example.com/", loop)).rejects.toThrow(/Too many redirects/);
    expect(calls).toBe(4);
  });

  it("rejects oversized and non-text responses", async () => {
    const tooLarge = mocks(response(200, "x".repeat(LOCAL_WEB_MAX_RESPONSE_BYTES + 1)));
    await expect(fetchLocalWebText("https://public.example.com/", tooLarge.dependencies)).rejects.toThrow(/512 KiB/);
    const binary = mocks(response(200, "\u0000\u0001", { "content-type": "application/octet-stream" }));
    await expect(fetchLocalWebText("https://public.example.com/file", binary.dependencies)).rejects.toThrow(/not a supported text/);
  });

  it("returns JSON text unchanged and caps text passed to the model", async () => {
    const json = mocks(response(200, `{"result":"ok"}`, { "content-type": "application/json" }));
    expect(JSON.parse(await fetchLocalWebText("https://public.example.com/api", json.dependencies)).text).toBe(`{"result":"ok"}`);
    const long = mocks(response(200, "a".repeat(LOCAL_WEB_MAX_RESPONSE_BYTES), { "content-type": "text/plain" }));
    const limited = JSON.parse(await fetchLocalWebText("https://public.example.com/long", long.dependencies)) as { text: string; truncated: boolean };
    expect(limited.text.length).toBeLessThanOrEqual(24_000);
    expect(limited.truncated).toBe(true);
  });

  it("keeps the tool surface closed and handles malformed tool arguments", async () => {
    expect(await executeLocalWebTool("arbitrary_request", "{}", mocks().dependencies)).toMatch(/not available/);
    expect(await executeLocalWebTool("web_get", "[]", mocks().dependencies)).toMatch(/JSON object/);
    expect(await executeLocalWebTool("web_get", '{"url":"http://10.0.0.1"}', mocks().dependencies)).toMatch(/blocked|not allowed/i);
  });
});
