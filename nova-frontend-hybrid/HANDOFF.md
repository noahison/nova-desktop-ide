---
cursor:
  subagentId: "bc-0fce24ff-aa96-5e9b-bcbc-4569f02c9384"
---

# Handoff: Web toggle + dashboard handoff + chat titles

## SHA

| | |
| --- | --- |
| **Artifacts** | `cbf95452de2823d86ba37ec1232f1cda3bb5f9d5` (`v2-hybrid`) |
| Short | `cbf9545` |
| Folder | `hybrid-cbf9545` |
| Prior | `4754bac` |
| Contract | `internal/web-search-contract.md` (+ FE notes in `internal/web-search-fe-assumptions.md`) |
| Node | **v22.23.5** |

## What changed

1. **Web toggle** next to Smart RAG (Globe + „Web“, localStorage `nova.chat.webSearch`, `role=switch`, tooltip). Active → `webSearch: true` on `POST /chat` (omit when off). Status phase + poll `GET /inference.activity.phase === "web_search"`. Sources under assistant reply; `webSearch.error` hint. Mock simulates search + `activity` + sources.
2. **Dashboard → Chat** in 0 ms: set draft + `pendingAutoSend`, switch view; ChatView optimistic send + working indicator; create thread async; retry on error.
3. **Chat titles**: placeholder „Neuer Chat“ until first reply; refresh `GET /chats` for backend `assignChatTitle`; heuristic rename only if still placeholder. Mock assigns title async after reply.

## Build

```bash
npm ci
VITE_NOVA_BUILD_ID=cbf9545 npm run build
```

Prefer Electron `window.__NOVA_BUILD_ID__` (not hard-coded in source).

## Dist files

```
assets/index-C0zkStQk.js
assets/style-DDkc8dd-.css
favicon.svg
index.html
```

## Verify

- typecheck / test (38) / build / audit:demo / file:// / e2e-blackscreen green
