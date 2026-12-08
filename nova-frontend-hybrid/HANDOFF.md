---
cursor:
  subagentId: "bc-0fce24ff-aa96-5e9b-bcbc-4569f02c9384"
---

# Handoff: Colibri Pro / Low-VRAM engine switcher

## SHA

| | |
| --- | --- |
| **Artifacts** | `042ffa6f575e7a3c14fab3b316eabfd699065d20` (`v2-hybrid`) |
| Short | `042ffa6` |
| Folder | `hybrid-042ffa6` |
| Prior | `ca30456` |
| Contract | `internal/colibri-contract.md` |
| Node | **v22.23.5** |
| PR | none (branch only; `main` untouched) |

## What changed

1. **Shared engine switch** — Models (library + engine tabs) and Settings → Models share `localEngine` via app-store; `POST /config { localEngine }` / `GET /config`. GumCard options + loading/error UI.
2. **Contract alignment** — Selection is `localEngine` on `/config` and `/inference`. Sidecar health stays `engine: { missing, message }` (never read as engine id). `colibri: { available, runtimeMissing?: string[], message?, plan? }` with `plan.gpu` string, `plan.notes` string[], fit fits/tiered/streaming/too-large/unknown.
3. **Status panel** — When Colibri selected: mode/hardware plan, VRAM/RAM, fit badge, runtime-missing alert (+ missing parts). Load/restart disabled when Colibri unavailable.
4. **Mock** — Both engines clickable; demo checkbox “Colibri-Laufzeit fehlt simulieren” via `/demo/settings`.

## Build

```bash
npm ci
VITE_NOVA_BUILD_ID=042ffa6 npm run build
```

Prefer `window.__NOVA_BUILD_ID__`.

## Dist files

```
assets/index-VlG69jN6.js
assets/style-BLl-nI6n.css
favicon.svg
index.html
```

## Verify

- typecheck / test (58) / build / audit:demo / file:// / e2e-blackscreen green

## Artifacts

- `src.tar.gz`
- `dist.tar.gz`
- this `HANDOFF.md`
