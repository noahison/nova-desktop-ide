import { describe, expect, it, vi } from "vitest";
import {
  dedupeHits,
  formatWebResultsDetail,
  formatWebSearchFailureAnswer,
  formatWebSearchPromptBlock,
  isBlockedFetchHost,
  isSafePublicHttpUrl,
  parseBingHtml,
  parseDuckDuckGoHtml,
  parseDuckDuckGoLite,
  searchWebForChat,
  unwrapRedirectUrl,
  WEB_SEARCH_GROUNDING_RULE,
  WEB_SEARCH_OFF_RULE,
  WEB_SEARCH_ON_RULE,
} from "../infrastructure/web/web-search.js";

const DDG_HTML = `
<html><body>
<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.chip.de%2Fplattenspieler&amp;rut=abc">Die besten Plattenspieler</a>
<a class="result__snippet" href="#">CHIP Test und Kaufberatung für Vinyl.</a>
<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fhifi.de%2Fbestenliste">Plattenspieler Test hifi.de</a>
</body></html>`;

const BING_HTML = `
<html><body>
<li class="b_algo"><h2><a href="https://www.zeit.de/digital/plattenspieler">ZEIT Plattenspieler</a></h2>
<div class="b_caption"><p>Einsteiger-Empfehlung.</p></div></li>
<li class="b_algo"><h2><a href="https://www.chip.de/test">CHIP Test</a></h2>
<div class="b_caption"><p>Vergleich.</p></div></li>
</body></html>`;

describe("web search guards", () => {
  it("blocks private, local, and metadata hosts", () => {
    expect(isBlockedFetchHost("localhost")).toBe(true);
    expect(isBlockedFetchHost("127.0.0.1")).toBe(true);
    expect(isBlockedFetchHost("10.0.0.2")).toBe(true);
    expect(isBlockedFetchHost("192.168.1.1")).toBe(true);
    expect(isBlockedFetchHost("169.254.169.254")).toBe(true);
    expect(isBlockedFetchHost("example.com")).toBe(false);
  });

  it("allows only public http(s) URLs without credentials", () => {
    expect(isSafePublicHttpUrl("https://example.com/a")).toBe(true);
    expect(isSafePublicHttpUrl("https://127.0.0.1/x")).toBe(false);
    expect(isSafePublicHttpUrl("https://user:pass@example.com/")).toBe(false);
  });

  it("unwraps DuckDuckGo uddg redirects", () => {
    expect(unwrapRedirectUrl("//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.chip.de%2Fx&rut=1"))
      .toBe("https://www.chip.de/x");
  });
});

describe("SERP parsers", () => {
  it("parses DuckDuckGo HTML result__a links with uddg", () => {
    const hits = parseDuckDuckGoHtml(DDG_HTML);
    expect(hits.length).toBe(2);
    expect(hits[0]).toMatchObject({ title: "Die besten Plattenspieler", url: "https://www.chip.de/plattenspieler" });
    expect(hits[1].url).toBe("https://hifi.de/bestenliste");
  });

  it("parses Bing b_algo results", () => {
    const hits = parseBingHtml(BING_HTML);
    expect(hits.map((hit) => hit.url)).toEqual([
      "https://www.zeit.de/digital/plattenspieler",
      "https://www.chip.de/test",
    ]);
  });

  it("parses DuckDuckGo Lite external links and skips chrome", () => {
    const html = `<html><a href="https://duckduckgo.com/">DuckDuckGo</a>
      <a href="https://example.com/a">Useful Result One</a>
      <a href="/settings">settings</a></html>`;
    expect(parseDuckDuckGoLite(html)).toEqual([
      { title: "Useful Result One", url: "https://example.com/a" },
    ]);
  });

  it("dedupes by URL", () => {
    expect(dedupeHits([
      { title: "A", url: "https://example.com/a" },
      { title: "A2", url: "https://example.com/a/" },
      { title: "B", url: "https://example.com/b" },
    ]).map((hit) => hit.url)).toEqual(["https://example.com/a", "https://example.com/b"]);
  });
});

describe("searchWebForChat fallback chain", () => {
  it("uses DuckDuckGo HTML when Instant-style endpoints would be empty", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("html.duckduckgo.com")) {
        return new Response(DDG_HTML, { status: 200, headers: { "content-type": "text/html" } });
      }
      if (url.includes("chip.de") || url.includes("hifi.de")) {
        return new Response("<html><body><p>Langer Testbericht über Plattenspieler und Tonabnehmer.</p></body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }
      return new Response("nope", { status: 404 });
    });
    const result = await searchWebForChat("Plattenspieler Empfehlung", { fetch: fetchImpl as typeof fetch, env: {} });
    expect(result.error).toBeUndefined();
    expect(result.provider).toBe("duckduckgo-html");
    expect(result.hitCount).toBe(2);
    expect(result.sources[0].url).toContain("chip.de");
    expect(result.context).toContain("[1]");
    expect(formatWebSearchPromptBlock(result.context)).toContain(WEB_SEARCH_GROUNDING_RULE);
  });

  it("falls back to Bing when DDG HTML and Lite fail", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("html.duckduckgo.com")) throw new Error("offline");
      if (url.includes("lite.duckduckgo.com")) return new Response("captcha anomaly challenge bot", { status: 202 });
      if (url.includes("bing.com/search")) {
        return new Response(BING_HTML, { status: 200, headers: { "content-type": "text/html" } });
      }
      if (url.includes("zeit.de") || url.includes("chip.de")) {
        return new Response("<html><body><p>Inhalt</p></body></html>", { status: 200 });
      }
      return new Response("nope", { status: 500 });
    });
    const result = await searchWebForChat("Plattenspieler", { fetch: fetchImpl as typeof fetch, env: {} });
    expect(result.provider).toBe("bing-html");
    expect(result.sources.length).toBeGreaterThan(0);
  });

  it("returns a structured error without throwing when every provider fails", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("offline");
    });
    const result = await searchWebForChat("aktuelles Wetter", { fetch: fetchImpl as typeof fetch, env: {} });
    expect(result.sources).toEqual([]);
    expect(result.context).toBe("");
    expect(result.hitCount).toBe(0);
    expect(result.error).toMatch(/duckduckgo-html/);
    expect(formatWebSearchFailureAnswer(result.error!)).toMatch(/^Websuche konnte keine Ergebnisse abrufen:/);
  });
});

describe("status / prompt helpers", () => {
  it("formats webResults detail and grounding rules", () => {
    expect(formatWebResultsDetail(3)).toBe("3 Webseiten gefunden, werte Ergebnisse aus…");
    expect(WEB_SEARCH_ON_RULE).toContain(WEB_SEARCH_GROUNDING_RULE);
    expect(WEB_SEARCH_OFF_RULE).toContain("Schmiede 3000");
  });
});
