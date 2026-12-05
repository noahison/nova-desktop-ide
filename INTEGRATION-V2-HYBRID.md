# Integration: Nova Frontend v2-hybrid UI

Additive integration of the clean-sheet hybrid UI into the Electron desktop app. The classic `nova-frontend/` tree is unchanged. This branch defaults to the hybrid UI.

## Source

| Field | Value |
| --- | --- |
| Repo | https://github.com/noahison/nova-frontend-v2 |
| Branch | `v2-hybrid` |
| **Artifact SHA** | `84c2298f03c8d1349daa200c193eeaaa24cbf934` |
| Prior vendored | `45a5936` → `de10100` |
| Why `84c2298` | Black-screen fix: safe `/logs` coercion, ErrorBoundary, boot fallback, Hybrid Build badge |
| Handoff | Project store `internal/hybrid-84c2298/{dist.tar.gz,src.tar.gz,HANDOFF.md}` |
| Analysis | `internal/black-screen-analysis.md` |

## What was vendored from nova-frontend-v2

| Path in this repo | Origin |
| --- | --- |
| `nova-frontend-hybrid/dist/` | `dist.tar.gz` from SHA `84c2298` (`index.html` + boot fallback, `assets/index-SaknEALK.js`, `assets/style-kxzr3P5Z.css`) |
| `nova-frontend-hybrid/source/` | `src.tar.gz` git archive of SHA `84c2298` |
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

## Preload

Electron loads **`desktop-dist/preload.cjs`** (copied by `node scripts/copy-preload.mjs`). Source: `electron/preload.cjs`.

Exposes: `window.novaDesktop`, `window.electronAPI`, `window.__NOVA_BUILD_ID__`.

## Desktop hardening (this branch)

- Main: `did-fail-load` / `render-process-gone` / `unresponsive` logging + visible error page (not black)
- CSP: `serveFrontend` injects script nonces so inline boot fallback runs
- Windows scripts: no raw `cp` / `NOVA_UI=…` / `rm -rf` in packaging path
- Git LFS: `LICENSE*` removed from LFS filter (remote LFS objects 404’d)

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
