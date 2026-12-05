---
cursor:
  subagentId: "bc-0fce24ff-aa96-5e9b-bcbc-4569f02c9384"
---

# Handoff: v2-hybrid UI → nova-desktop-ide

## Exact SHA

| Item | Value |
| --- | --- |
| **Artifacts built from** | `de10100345ae977a4e90463ab45e9254ce189316` (`v2-hybrid`) |
| Base request | `769d9a4` (adapter work) |
| Why newer SHA | `769d9a4` used Vite default `base: '/'` + ES modules — Chromium blocks those on `file://`. Follow-up commits on `v2-hybrid` (do **not** rewrite `769d9a4`): relative `base: './'`, deferred **IIFE** bundle, strip `crossorigin` / modulepreload. |
| Branch | `v2-hybrid` @ `noahison/nova-frontend-v2` |
| `main` | Untouched V2 prototype — do not use for this integration |

Artifacts in this folder:

- `src.tar.gz` — `git archive` of `de10100` (source + lockfile, no `node_modules`)
- `dist.tar.gz` — clean `npm ci && npm run build` output of that commit
- `HANDOFF.md` — this file

## Build

```bash
# From extracted src.tar.gz (prefix: nova-frontend-v2/)
npm ci
npm run build   # → dist/
```

| | |
| --- | --- |
| Node used for these artifacts | **v22.23.5** |
| Package manager | npm (`package-lock.json` included) |
| Build script | `tsc -b && vite build` |
| Dev server (browser demo) | `npm run dev` → `http://localhost:5174` |

`dist/` is Electron/`file://`-safe: relative asset URLs, classic deferred IIFE script (not `type="module"`), no `crossorigin`. View switching is in-app state (no React Router) — no HashRouter required.

Verified: Playwright opened `file:///…/dist/index.html` → UI renders, **Demo-Modus**, no console/page errors.

## Mode detection & bridge

Implementation: `src/services/mode.ts`, `src/services/bridge.ts`, `src/services/nova-api.ts`, `src/services/electron-api.ts`.

### Bridge global

1. Prefer **`window.novaDesktop`**
2. Tolerate **`window.electronAPI`** (same shape)
3. Else browser/demo (no native dialogs)

### API mode priority

1. In-memory `forceApiMode()`
2. Query: `?mock=1` / `?demo=1` → demo; `?desktop=1` / `?real=1` → desktop
3. `localStorage.nova.api.mode` = `demo` \| `desktop`
4. `VITE_NOVA_API_MODE` = `demo`\|`mock` \| `desktop`\|`electron`
5. Auto desktop when URL is `http://127.0.0.1/<64-hex-token>/` (pathname `/^\/([a-f0-9]{64})\/?$/`)
6. Else **demo**

REST base in desktop mode: **`/${token}/api`** (relative to the page origin). No SSE/WebSocket — chat/agent are JSON request/response.

UI indicator: **Demo-Modus** vs **Verbunden**. If desktop is selected but `GET /status` fails at startup → non-blocking **Backend nicht erreichbar** + Retry / Demo-Modus starten.

## Preload / IPC the UI calls

Expose via `contextBridge.exposeInMainWorld("novaDesktop", …)` (alias `electronAPI` optional):

| Method | IPC (contract) | Used for |
| --- | --- | --- |
| `setLocale(locale)` | send `nova-locale` | DE/EN |
| `pickDirectory()` | invoke `nova-pick-directory` | workspace / folder open |
| `pickModelFile()` | invoke `nova-pick-model` | GGUF import |
| `onDictationToggle(cb)` | on `nova-dictation-toggle` | start/stop |
| `reportDictation(payload)` | send `nova-dictation-report` | overlay phases |

**Not required** (UI treats as missing / „nicht verfügbar“): window minimize/maximize/close, `openAgentsWindow`, hotkey config, SSE.

## REST endpoints the UI calls

All under `http://127.0.0.1:${port}/${token}/api` …

| Area | Methods / paths |
| --- | --- |
| Probe / KPIs | `GET /status`, `GET /inference` |
| Config | `GET/POST /config` |
| Chat | `GET/POST/DELETE /chats`, `POST /chats/rename`, `GET /chats/messages`, `POST /chats/upload`, `POST /chat`, `GET /agents`, `POST /browser/task` |
| Code | `GET/POST /code/workspace`, `GET /code/tree`, `GET/POST /code/file`, `GET /code/git`, `GET /code/git/diff`, `POST /code/git/message`, `POST /code/git/commit`, `POST /code/plan`, `POST /code/exec`, `POST /code/run`, `GET/POST /code/rag`, `GET /code/index` |
| Models | `GET /inference`, `POST /inference/setup`, `POST /inference/model`, `POST /inference/models/import`, `POST /inference/byok`, `POST /inference/mode`, `POST /inference/gpu` |
| Knowledge | `GET/POST/DELETE /documents`, `GET /memory?q=`, `GET/POST /prompts`, `POST /prompts/test`, `GET /audit`, `GET /skills/quarantine` |
| Pulse | `GET /pulse/news`, `POST /pulse/generate`, `POST /pulse/settings`, `GET/POST /background`, `GET /workflows/schedule`, `POST /workflows/schedule/limit` |
| Dictation | `GET /dictation` |
| Misc | `GET /tasks`, `GET /logs` |
| Demo-only | `GET/POST /demo/settings` (ignored / 404 OK in real backend) |

Mutating calls expect JSON `Content-Type`, Origin matching `http://127.0.0.1:${port}` (per desktop contract).

## Files in `dist.tar.gz`

Archive root = contents of `dist/` (extract into your static UI folder):

```
index.html
favicon.svg
assets/index-mgJ2fstZ.js
assets/style-NWEJBIkg.css
```

## How Electron shows **Verbunden**

`file://` alone always resolves to **Demo-Modus** (no tokenized `http://127.0.0.1/<token>/` path).

For **Verbunden**, main must:

1. Start the desktop backend; wait for `{ type: "desktop-ready", port }` and the session **64-hex token**.
2. Serve (or proxy) this hybrid `dist/` as the window document **under** that origin/path — same as today’s desktop UI URL:
   - **`http://127.0.0.1:${port}/${token}/`** (page URL; no `/api` suffix)
3. Load the `BrowserWindow` with that URL (not a bare `file://` path).
4. Ensure preload exposes `window.novaDesktop` before the page runs.

Then the renderer:

- Detects desktop mode from pathname + host
- Calls `GET /${token}/api/status` on the same origin
- Shows **Verbunden** when the probe succeeds

Optional overrides inside Electron: `?mock=1` forces demo; `localStorage.nova.api.mode`; bake `VITE_NOVA_API_MODE` only if you rebuild.

## Integrator checklist

- [ ] Extract `dist.tar.gz` into the path your main/static server uses for the UI
- [ ] Or extract `src.tar.gz`, `npm ci && npm run build`, point at your own `dist/`
- [ ] Preload implements the five bridge methods above
- [ ] Window URL = `http://127.0.0.1:${port}/${token}/`
- [ ] Confirm titlebar shows **Verbunden**; with `?mock=1` shows **Demo-Modus**
- [ ] Smoke: settings save, model list, chat JSON reply, folder pick, git status
