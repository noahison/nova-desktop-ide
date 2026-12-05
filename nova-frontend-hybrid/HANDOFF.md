---
cursor:
  subagentId: "bc-0fce24ff-aa96-5e9b-bcbc-4569f02c9384"
---

# Handoff: black-screen / boot-hardening

## SHA

| | |
| --- | --- |
| **Artifacts** | `84c2298f03c8d1349daa200c193eeaaa24cbf934` (`v2-hybrid`) |
| Folder | `hybrid-84c2298` |
| Prior | `45a5936` |
| Node | **v22.23.5** |

## Black-screen root cause (frontend)

After first paint (~0.5s), Dashboard fetched `GET /logs`. The **real desktop backend** returns `{ time, message }[]`, but the UI treated entries as strings and put the **objects into React children** → `Objects are not valid as a React child` → uncaught render crash → empty/#root black screen (no ErrorBoundary before this change).

Secondary hardening: `news?.items.map` without optional `items`, non-array list responses, Windows path truncation `C:C:\`.

## Fixes

1. Safe log/array coercion (`src/lib/safe.ts` + normalize `/logs`)
2. React `ErrorBoundary` + `window.onerror` / `unhandledrejection` → light recovery UI (reload / demo)
3. Inline `index.html` boot fallback (timeout + script error) — never pure black
4. Titlebar `Hybrid Build <id>` via `window.__NOVA_BUILD_ID__` → `VITE_NOVA_API`/`VITE_NOVA_BUILD_ID` → `dev`
5. Fake backend serves **real** InferenceSnapshot / `{nodes}` / log objects / `C:\\…` workspace; `npm run test:e2e-blackscreen`

## Build

```bash
npm ci
VITE_NOVA_BUILD_ID=84c2298 npm run build   # stamped in this dist.tar.gz
```

Electron may inject `window.__NOVA_BUILD_ID__` before load (preferred).

## Dist files

```
assets/index-CStCHjBz.js
assets/style-kxzr3P5Z.css
favicon.svg
index.html
```

## Verify

- typecheck / test (22) / build / audit:demo / file:// / e2e-blackscreen green
