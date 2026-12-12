#!/usr/bin/env node
/**
 * Optional live smoke for chat web search (needs network).
 * Usage: NOVA_WEB_SEARCH_LIVE=1 pnpm exec tsx scripts/web-search-live-smoke.mjs [query]
 *
 * This file is executed via tsx so it can import TypeScript sources directly.
 */
import { searchWebForChat } from "../src/infrastructure/web/web-search.ts";

if (process.env.NOVA_WEB_SEARCH_LIVE !== "1") {
  console.error("Set NOVA_WEB_SEARCH_LIVE=1 to run the live web-search smoke.");
  process.exit(2);
}

const query = process.argv.slice(2).join(" ").trim()
  || "Was empfiehlst du mir für einen Plattenspieler?";

const result = await searchWebForChat(query);
console.log(JSON.stringify({
  query,
  provider: result.provider ?? null,
  hitCount: result.hitCount ?? result.sources.length,
  error: result.error ?? null,
  sources: result.sources,
  contextPreview: (result.context || "").slice(0, 500),
}, null, 2));

if (!result.sources.length || result.error) process.exit(1);
