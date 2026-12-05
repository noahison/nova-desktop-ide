# Integration: Nova Frontend v2-hybrid UI

Additive integration of the clean-sheet hybrid UI into the Electron desktop app. The classic `nova-frontend/` tree is unchanged. This branch defaults to the hybrid UI.

## Source

| Field | Value |
| --- | --- |
| Repo | https://github.com/noahison/nova-frontend-v2 |
| Branch | `v2-hybrid` |
| **Artifact SHA** | `45a59369631bcff03f69cc1d5d327a88e0aea2a7` |
| Prior vendored | `de10100345ae977a4e90463ab45e9254ce189316` (based on `769d9a4`) |
| Why `45a5936` | Live-test + endpoint-audit-v2 fixes: inference setup body, `{nodes}`/`kind` tree unwrap, inference installed normalization, ApiError toasts, soft-fail gaps |
| Handoff | Project store `internal/hybrid-45a5936/{dist.tar.gz,src.tar.gz,HANDOFF.md}` |
| Notes | `internal/v2-hybrid-live-fixes-45a5936.md` |

## What was vendored from nova-frontend-v2

| Path in this repo | Origin |
| --- | --- |
| `nova-frontend-hybrid/dist/` | `dist.tar.gz` from SHA `45a5936` (`index.html`, `favicon.svg`, `assets/index-s2Q2p9ua.js`, `assets/style-CngPSIN5.css`) |
| `nova-frontend-hybrid/source/` | `src.tar.gz` git archive of SHA `45a5936` (app source + lockfile, no `node_modules`) |
| `nova-frontend-hybrid/HANDOFF.md` | Copy of builder handoff |
| `nova-frontend-hybrid/SOURCE.txt` | SHA / branch pointers |

**Not** copied into `nova-frontend/` — classic UI remains available.

## UI switch (`NOVA_UI`)

| Value | Static files served |
| --- | --- |
| `hybrid` (default on this branch) | `nova-frontend-hybrid/dist` |
| `classic` / `legacy` / `v1` | `nova-frontend/dist` |

Resolution: `resolveFrontendDir()` in `src/desktop-server.ts` reads `process.env.NOVA_UI`. Electron forks the backend with `NOVA_UI` from the parent environment (`electron/backend-process.ts`). Desktop smoke (`--desktop-smoke-test`) forces `classic` so existing testids keep working.

Examples:

```bash
# Default hybrid (this branch)
pnpm run desktop:hybrid

# Classic UI
NOVA_UI=classic pnpm run desktop
```

Window URL is unchanged: `http://127.0.0.1:${port}/${token}/`. The hybrid detects desktop mode from that path and probes `GET /${token}/api/status` → titlebar **Verbunden**.

## Preload

Electron loads **`desktop-dist/preload.cjs`** (CommonJS). The ESM `preload.js` from `tsc` is not used for the window — Electron’s sandbox rejects `import` in preload (`Cannot use import statement outside a module`). Source of truth: `electron/preload.cjs` (mirrored logic in `electron/preload.ts`). `pnpm run build:electron` copies the `.cjs` into `desktop-dist/`.

Exposes the same API as:

- `window.novaDesktop` (canonical)
- `window.electronAPI` (alias for hybrid tolerance)

Channels: `setLocale`, `pickDirectory`, `pickModelFile`, `onDictationToggle`, `reportDictation`.

### Live-test contract alignment (SHA 45a5936)

Built into the vendored source/dist (no post-vendor patches required for these):

1. `POST /inference/model` `{ id }` then `POST /inference/setup` `{ action: "start"|"cancel" }` only
2. `GET /code/tree` unwrap `{ nodes }` + map `kind` → `type` via `services/normalize.ts`
3. Inference snapshot normalization (`model.phase === "ready"` → installed)
4. Soft-fail `/code/git/diff`; index UI without required `progress`; prompts test uses real model id; re-index uses workspace/picker; `/demo/settings` demo-only

## Rebuild / update the hybrid UI

```bash
# From a checkout of nova-frontend-v2 @ desired SHA on v2-hybrid:
npm ci && npm run build
# Replace vendored dist:
rm -rf nova-frontend-hybrid/dist && mkdir -p nova-frontend-hybrid/dist
cp -a /path/to/nova-frontend-v2/dist/. nova-frontend-hybrid/dist/

# Or from the source snapshot in this repo:
cd nova-frontend-hybrid/source && npm ci && npm run build
rm -rf ../dist && mkdir -p ../dist && cp -a dist/. ../dist/
```

Update `nova-frontend-hybrid/SOURCE.txt` and this document with the new SHA. Commit message should name the SHA and which paths came from nova-frontend-v2.

Packaging (includes hybrid dist; classic still built for `NOVA_UI=classic`):

```bash
pnpm run build:desktop:hybrid          # no classic frontend rebuild
pnpm run build:desktop:win:hybrid      # Windows NSIS (needs wine on Linux)
```

Artifacts use `artifactName`: `${productName}-hybrid-${version}-${os}-${arch}.${ext}` (this branch only; does not change `main` updater naming).

## Known gaps (backend / preload reality)

These are graceful in the hybrid UI („nicht verfügbar“ / demo-only), not bugs of this integration:

- Window chrome IPC (minimize / maximize / close) — not in preload
- Dedicated `git init` REST route
- VRAM % / context-token REST sliders (GPU preference enum + sidecar IPC only)
- Plan Mode / Consensus as first-class REST modes
- Configurable dictation hotkey API (accelerator fixed in Electron main)
- Agents-window IPC
- No SSE/WebSocket (JSON request/response only)
- Optional `GET /code/git/diff` — hybrid soft-fails; classic desktop routes may 404

## Verification checklist

1. `pnpm run typecheck` / targeted tests
2. Launch Electron with hybrid → titlebar **Verbunden**
3. `?mock=1` → **Demo-Modus**
4. Confirm `origin/main` SHA unchanged after push of `feat/v2-hybrid-ui`

## Verification results (integrator run — SHA 45a5936)

| Check | Result |
| --- | --- |
| `pnpm run typecheck` | pass |
| Electron `--hybrid-verify` under xvfb | **Verbunden** + `hasBridge: true` |
| Screenshot | store `media/nova-frontend-v2/hybrid-verbunden-45a5936.png` |
| `origin/main` | unchanged at `91592121858901250a077ab29a26985fe660dfea` |
| Windows `.exe` | `.github/workflows/build-hybrid-windows.yml` on **`windows-2022`** |

## Branch

- https://github.com/noahison/nova-desktop-ide/tree/feat/v2-hybrid-ui
- Tip (at doc write time): see `git log origin/feat/v2-hybrid-ui -1`
