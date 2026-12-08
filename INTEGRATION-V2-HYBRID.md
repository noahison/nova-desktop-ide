# Integration: Nova Frontend v2-hybrid UI

Additive integration of the clean-sheet hybrid UI into the Electron desktop app. The classic `nova-frontend/` tree is unchanged. This branch defaults to the hybrid UI.

## Source

| Field | Value |
| --- | --- |
| Repo | https://github.com/noahison/nova-frontend-v2 |
| Branch | `v2-hybrid` |
| **Artifact SHA** | `5cde9257526d2fb8f92165df751147a623ac02c5` |
| Prior vendored | `84c2298` → … → `042ffa6` |
| Why `5cde925` | Colibri panel: `plan.hardware`, `tierMode`, `estimatedTokPerSec`, budgets |
| Handoff | Project store `internal/hybrid-5cde925/{dist.tar.gz,src.tar.gz,HANDOFF.md}` |
| FE notes | `internal/colibri-contract.md` (JustVugg@3f367b9); selection = `localEngine`, sidecar health stays `engine: { missing, message }` |

## What was vendored from nova-frontend-v2

| Path in this repo | Origin |
| --- | --- |
| `nova-frontend-hybrid/dist/` | `dist.tar.gz` from SHA `5cde925` (`index.html`, `assets/index-MUZx255N.js`, `assets/style-Bp2MT3WQ.css`, `favicon.svg`) |
| `nova-frontend-hybrid/source/` | `src.tar.gz` git archive of SHA `5cde925` |
| `nova-frontend-hybrid/HANDOFF.md` | Copy of builder handoff |
| `nova-frontend-hybrid/SOURCE.txt` | SHA / branch pointers |

## UI switch (`NOVA_UI`)

| Value | Static files served |
| --- | --- |
| `hybrid` (default on this branch) | `nova-frontend-hybrid/dist` |
| `classic` / `legacy` / `v1` | `nova-frontend/dist` |

Resolution: `resolveFrontendDir()` in `src/desktop-server.ts`. Electron forks the backend with `NOVA_UI` (`electron/backend-process.ts`). Desktop smoke forces `classic`.

```bash
pnpm run desktop:hybrid          # cross-platform (scripts/run-desktop-hybrid.mjs)
NOVA_UI=classic pnpm run desktop # classic (Unix env form; use set NOVA_UI=classic on cmd.exe)
```

Window URL: `http://127.0.0.1:${port}/${token}/` (trailing slash). Hybrid probes `GET /${token}/api/status` → **Verbunden**.

## Build id contract

1. `scripts/copy-preload.mjs` embeds `git rev-parse --short HEAD` into `desktop-dist/preload.cjs` and writes `desktop-dist/build-id.txt`
2. Preload exposes `window.__NOVA_BUILD_ID__` via `contextBridge`
3. Backend also stamps HTML via `NOVA_BUILD_ID` / `serveFrontend({ buildId })`
4. Frontend reads: `window.__NOVA_BUILD_ID__` → `import.meta.env.VITE_NOVA_BUILD_ID` → `dev`
5. Do **not** bake the frontend SHA into Electron builds — inject the **nova-desktop-ide** short hash

## Preload

Electron loads **`desktop-dist/preload.cjs`** (copied by `node scripts/copy-preload.mjs`). Source: `electron/preload.cjs`.

Exposes: `window.novaDesktop`, `window.electronAPI`, `window.__NOVA_BUILD_ID__`.

## Desktop hardening (this branch)

- Main: `did-fail-load` / `render-process-gone` / `unresponsive` logging + visible error page (not black)
- CSP: `serveFrontend` injects script nonces so inline boot fallback runs
- Windows scripts: no raw `cp` / `NOVA_UI=…` / `rm -rf` in packaging path
- Git LFS: `LICENSE*` removed from LFS filter (remote LFS objects 404’d)
- Inference: CI fetches real win-vulkan `llama-server` (rejects LFS pointer stubs)

## Chat: Websuche + Titel (Backend-Vertrag)

Contract for FE (bc-0fce): Project store `internal/web-search-contract.md`. Live diagnosis: `internal/web-search-live-test.md`.

| Feld / Mechanismus | Verhalten |
| --- | --- |
| `POST /api/chat` Body `webSearch?: boolean` | `true` → DDG HTML → Lite → Bing (+ optional Brave/Tavily/SearXNG); `false`/fehlt → kein Such-Netzzugriff |
| Treffer | Grounding-Prompt + `sources`; `activity.webResults` / detail „N Webseiten gefunden…“ |
| 0 Treffer / Block | **Kein** LLM; `answer` = `Websuche konnte keine Ergebnisse abrufen: …`; `sources: []` |
| `GET /api/inference` → `activity` | `phase`, `detail`, **`webResults?: number`** |
| Chat-Titel | `assignChatTitle` (3–4 Wörter); FE via `GET /chats` |
| Lokal GGUF | `repeat_penalty: 1.15` |

Live smoke: `NOVA_WEB_SEARCH_LIVE=1 pnpm exec tsx scripts/web-search-live-smoke.mjs`.

## Packaging

```bash
pnpm run build:desktop:hybrid
pnpm run build:desktop:win:hybrid   # windows-2022 Actions
```

Artifact: `${productName}-hybrid-${version}-${os}-${arch}.${ext}`

## Verification

| Check | Result |
| --- | --- |
| `pnpm run typecheck` | see latest commit |
| Electron `--hybrid-verify` | Verbunden |
| `origin/main` | untouched |
| Windows CI | `windows-2022` workflow |

## Branch

- https://github.com/noahison/nova-desktop-ide/tree/feat/v2-hybrid-ui
