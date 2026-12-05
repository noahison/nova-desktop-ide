---
cursor:
  subagentId: "bc-0fce24ff-aa96-5e9b-bcbc-4569f02c9384"
---

# Handoff: optimistic chat + live working status

## SHA

| | |
| --- | --- |
| **Artifacts** | `4754bacc6a04d0d177c13d29780d599c83688783` (`v2-hybrid`) |
| Short | `4754bac` |
| Folder | `hybrid-4754bac` |
| Prior | `84c2298` |
| Node | **v22.23.5** |

## What changed

1. **Optimistic send** — Enter/click shows the user bubble immediately, clears the composer, scrolls down, then talks to the backend. Failed sends keep the bubble, show error + technical detail, **Erneut senden** / restore input. Thread reload reconciles by text so the local bubble does not duplicate the server echo (`src/lib/chat-phases.ts` + `ChatView`).
2. **Working indicator + status line** — Pulsing dot (`aria-live="polite"`, respects `prefers-reduced-motion`) with phases: analyzing → preparing model (named when known) → Smart RAG (only if RAG on) → generating. Polls `GET /inference` and `GET /code/index` (no SSE). Mock delays `/chat` ~1.7s and flips status/index so polls see real phase sources. After the answer, steps collapse under **Schritte**.
3. **Tests** — `scripts/unit-chat-phases.test.mjs` (order, error-path reconcile, phases). typecheck / test (31) / build / audit:demo / file:// / e2e-blackscreen green.

## Build

```bash
npm ci
VITE_NOVA_BUILD_ID=4754bac npm run build
```

Electron may inject `window.__NOVA_BUILD_ID__` before load (preferred; not hard-coded in source).

## Dist files

```
assets/index-2BLy7wTk.js
assets/style-CC4AEfvb.css
favicon.svg
index.html
```

## Verify

- `npm run typecheck`
- `npm test`
- `npm run build`
- `npm run audit:demo`
- `node scripts/verify-file-protocol.mjs`
- `npm run test:e2e-blackscreen`
