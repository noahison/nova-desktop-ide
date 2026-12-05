---
cursor:
  subagentId: "bc-0fce24ff-aa96-5e9b-bcbc-4569f02c9384"
---

# Handoff: Dashboard Web toggle + page-count status

## SHA

| | |
| --- | --- |
| **Artifacts** | `502803d7c438a6132b506e6ca96e8fa0b0d23eb4` (`v2-hybrid`) |
| Short | `502803d` |
| Folder | `hybrid-502803d` |
| Prior | `cbf9545` |
| Contract | `internal/web-search-contract.md` (updated) |
| FE notes | `internal/web-search-fe-assumptions.md` |
| Node | **v22.23.5** |

## What changed

1. **Shared Web toggle** — `WebSearchToggle` on Dashboard (by prompt) and Chat; `webSearchEnabled` in app-store + `nova.chat.webSearch`. **Default true** when unset; saved `0`/`1` honored.
2. **Status line** — polls `GET /inference` → `activity.webResults` / `detail`; shows `N Webseiten gefunden, werte Ergebnisse aus…` when `webResults >= 1`.
3. **Hard-fail UI** — assistant answer starting with `Websuche konnte keine Ergebnisse abrufen:` rendered as warning bubble; spinner ends (`sources: []`). Mock simulates count + fail path.

## Build

```bash
npm ci
VITE_NOVA_BUILD_ID=502803d npm run build
```

Prefer `window.__NOVA_BUILD_ID__`.

## Dist files

```
assets/index-ERapShop.js
assets/style-BwUtWS2X.css
favicon.svg
index.html
```

## Verify

- typecheck / test (42) / build / audit:demo / file:// / e2e-blackscreen green
