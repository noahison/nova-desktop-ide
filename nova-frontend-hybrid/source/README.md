# NOVA Desktop IDE — Frontend v2 (hybrid)

Clean-sheet React redesign of the Nova Desktop IDE UI (`noahison/nova-frontend-v2`).

This branch (`v2-hybrid`) is the **third variant**: V2 click-prototype information architecture plus the visual calm, start hierarchy, contrast, and responsive behavior inspired by the older desktop app (see design comparison).

## Two variants (run in parallel)

| Variant | Branch / tag | Port | What it is |
| --- | --- | --- | --- |
| **V2 prototype** | `main` (tag `v2-prototype` @ `009a021`) | **5173** | Interactive browser demo — original click-prototype |
| **V2 hybrid** | `v2-hybrid` (tag `v2-hybrid-base` @ design rework) | **5174** | Same prototype + desktop-app strengths (start action, contrast, grids, sidebar, DE labels) |

### Fresh clone + both servers

From a parent directory:

```bash
git clone https://github.com/noahison/nova-frontend-v2.git
cd nova-frontend-v2
git fetch origin
git checkout main

# Second checkout of the hybrid branch beside the clone
git worktree add ../nova-frontend-v2-hybrid v2-hybrid

# Install in both trees
npm --prefix . install
npm --prefix ../nova-frontend-v2-hybrid install

# Terminal A — prototype (main) on :5173
npm --prefix . run dev

# Terminal B — hybrid on :5174
npm --prefix ../nova-frontend-v2-hybrid run dev
```

Equivalent with folder-prefix style from the parent of both trees:

```bash
npm --prefix nova-frontend-v2 run dev                 # http://localhost:5173
npm --prefix nova-frontend-v2-hybrid run dev          # http://localhost:5174
```

If you only want the hybrid branch:

```bash
git clone -b v2-hybrid https://github.com/noahison/nova-frontend-v2.git nova-frontend-v2-hybrid
npm --prefix nova-frontend-v2-hybrid install
npm --prefix nova-frontend-v2-hybrid run dev
# → http://localhost:5174
```

## API modes (hybrid)

The UI talks only through a typed **`NovaApi` adapter** (`src/services/`):

| Mode | When | Indicator |
| --- | --- | --- |
| **Demo** | No Electron session, or override | `Demo-Modus` |
| **Desktop** | Page URL `http://127.0.0.1:<port>/<64-hex>/` (real Nova Desktop) | `Verbunden` |

**Overrides (force mock even inside Electron):**

- Query: `?mock=1` or `?demo=1` (force demo); `?desktop=1` (force desktop)
- `localStorage.nova.api.mode` = `demo` \| `desktop`
- Env: `VITE_NOVA_API_MODE=demo` \| `desktop`

Bridge: prefers **`window.novaDesktop`**, tolerates `window.electronAPI`. REST under `/${token}/api` — **no SSE/WebSocket** (chat is JSON request/response; demo simulates typing client-side).

If the desktop backend is unreachable at startup: non-blocking banner **„Backend nicht erreichbar“** with Retry + **Demo-Modus starten** (never a blank app).

```bash
# Browser demo (default)
npm run dev   # http://localhost:5174

# Contract-shaped fake backend (adapter E2E helper)
npm run fake-backend   # http://127.0.0.1:3920/<token>/api
npm run test:e2e-adapter
```

Inside real **nova-desktop-ide**, open the hybrid build at the tokenized window URL; the adapter auto-selects desktop mode.

## Hybrid design notes

- Strong primary **Aufgabe starten** (solid accent, no orange) vs secondary **Chat vorbereiten**, with clear disabled states and short hints
- Secondary / meta text contrast ≥ 4.5:1; three hierarchy levels (heading → body → meta)
- Quick-access & KPI cards wrap **4 → 2 → 1** via container queries; sidebar collapses by toggle and automatically ≤960px
- German status terms (Läuft / Erledigt), **Wochenimpuls** instead of Pulse; spend labeled **Lokale Schätzung · Heute/Monat**; no duplicated spend KPIs

## Stack

- Vite + React 19 + TypeScript
- Tailwind CSS v4
- i18next (DE/EN)
- Lucide icons

## Design contract

Follows the v2 redesign spec with backend reality from the desktop contract:

- Zinc dark/light theme (no orange)
- Info popovers instead of permanent help prose
- State-based tabs (no endless settings scroll)
- Empty states with CTA
- `Ctrl/Cmd+K` command palette
- Preload bridge: **`window.novaDesktop`** (tolerates `window.electronAPI`)
- REST only under `http://127.0.0.1:${port}/${token}/api` — **no SSE/WebSocket**

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Vite on http://localhost:5174 |
| `npm run typecheck` | `tsc -b` |
| `npm test` | Contrast / markup unit checks |
| `npm run build` | Typecheck + production bundle |
| `npm run preview` | Preview `dist/` on :5174 |
| `npm run audit:demo` | Playwright click-through of all views + palette |
| `npm run check:design` | Responsive + contrast Playwright check |
| `npm run screenshots:hybrid` | High-DPI print screenshots |
| `npm run test:e2e-adapter` | Playwright demo + fake-backend probe |
| `npm run fake-backend` | Contract-shaped REST stub on :3920 |

## Modules

| View | Demo (mock) | Desktop (real REST / bridge) |
| --- | --- | --- |
| Dashboard | Start zone, KPIs, activity, local spend | `/status`, `/spend` |
| Chat & Aufgaben | Simulated replies + client-side typing | `/chats/*` JSON request/response (no SSE) |
| Code-Agent | File tree, git diffs, terminal presets | FS + git status/diff via REST; folder pick via bridge |
| Modelle | Download progress simulation | `/models/*` start/stop/download via backend |
| Diktat | Simulated overlay phases | Bridge dictation events + status |
| Wissen | RAG docs, memory, prompts | Knowledge/RAG REST where contracted |
| Wochenimpuls | Briefings / schedule mock | Pulse topics via REST |
| Einstellungen | Persists to localStorage | Load/save backend config; gaps listed as „nicht verfügbar“ |
| Palette | `Ctrl/Cmd+K` | Same UI; actions go through the adapter |

## Screenshots

See [`screenshots/`](./screenshots/) and [`screenshots/design-comparison/`](./screenshots/design-comparison/).

## Notes vs redesign spec

Where the redesign PDF and the live desktop backend disagree, this repo follows the backend contract:

- `window.novaDesktop` (not `electronAPI`)
- No SSE streams — agent traces come from JSON responses; demo chat simulates typing client-side
- No `git init` REST route
- Pulse topics: `models` \| `agents` \| `automation`
- GPU preference `auto` \| `gpu` \| `off`
- Dictation hotkey is fixed in Electron main (`CommandOrControl+Space`)
