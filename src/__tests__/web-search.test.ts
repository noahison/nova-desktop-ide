import { describe, expect, it, vi } from "vitest";
import {
  formatWebSearchPromptBlock,
  isBlockedFetchHost,
  isSafePublicHttpUrl,
  searchWebForChat,
  WEB_SEARCH_OFF_RULE,
  WEB_SEARCH_ON_RULE,
} from "../infrastructure/web/web-search.js";

describe("web search guards", () => {
  it("blocks private, local, and metadata hosts", () => {
    expect(isBlockedFetchHost("localhost")).toBe(true);
    expect(isBlockedFetchHost("127.0.0.1")).toBe(true);
    expect(isBlockedFetchHost("10.0.0.2")).toBe(true);
    expect(isBlockedFetchHost("192.168.1.1")).toBe(true);
    expect(isBlockedFetchHost("169.254.169.254")).toBe(true);
    expect(isBlockedFetchHost("100.64.1.1")).toBe(true);
    expect(isBlockedFetchHost("::1")).toBe(true);
    expect(isBlockedFetchHost("example.com")).toBe(false);
  });

  it("allows only public http(s) URLs without credentials", () => {
    expect(isSafePublicHttpUrl("https://example.com/a")).toBe(true);
    expect(isSafePublicHttpUrl("http://example.com/a")).toBe(true);
    expect(isSafePublicHttpUrl("ftp://example.com/a")).toBe(false);
    expect(isSafePublicHttpUrl("https://127.0.0.1/x")).toBe(false);
    expect(isSafePublicHttpUrl("https://user:pass@example.com/")).toBe(false);
    expect(isSafePublicHttpUrl("not a url")).toBe(false);
  });
});

describe("searchWebForChat", () => {
  it("returns sources and context from DuckDuckGo Instant Answer JSON", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("api.duckduckgo.com")) {
        return new Response(JSON.stringify({
          Heading: "Nova",
          AbstractURL: "https://example.com/nova",
          AbstractText: "Nova is a desktop IDE.",
          RelatedTopics: [{ Text: "Hybrid UI - https://example.com/hybrid", FirstURL: "https://example.com/hybrid" }],
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url === "https://example.com/nova") {
        return new Response("<html><body><p>Nova page body with enough text for context.</p></body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }
      if (url === "https://example.com/hybrid") {
        return new Response("<html><body><p>Hybrid UI page body.</p></body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }
      return new Response("missing", { status: 404 });
    });

    const result = await searchWebForChat("Was ist Nova?", { fetch: fetchImpl as typeof fetch });
    expect(result.error).toBeUndefined();
    expect(result.sources.length).toBeGreaterThan(0);
    expect(result.sources[0]).toEqual({ title: "Nova", url: "https://example.com/nova" });
    expect(result.context).toContain("https://example.com/nova");
    expect(result.context).toContain("Nova page body");
    expect(formatWebSearchPromptBlock(result.context)).toContain("Aktuelle Web-Recherche");
  });

  it("does not throw when the search endpoint fails", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("offline");
    });
    const result = await searchWebForChat("aktuelles Wetter", { fetch: fetchImpl as typeof fetch });
    expect(result.sources).toEqual([]);
    expect(result.context).toBe("");
    expect(result.error).toMatch(/Websuche fehlgeschlagen/);
  });

  it("rejects empty queries without network calls", async () => {
    const fetchImpl = vi.fn();
    const result = await searchWebForChat("   ", { fetch: fetchImpl as typeof fetch });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.error).toMatch(/Leere/);
  });
});

describe("web search prompt rules", () => {
  it("defines off/on guidance strings", () => {
    expect(WEB_SEARCH_OFF_RULE).toContain("Ohne aktive Websuche");
    expect(WEB_SEARCH_OFF_RULE).toContain("Schmiede 3000");
    expect(WEB_SEARCH_ON_RULE).toContain("Websuche ist aktiv");
  });
});
