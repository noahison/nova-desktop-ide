---
cursor:
  subagentId: "bc-0fce24ff-aa96-5e9b-bcbc-4569f02c9384"
---

# Handoff: Colibri panel hardware / tierMode / tok/s

## SHA

| | |
| --- | --- |
| **Artifacts** | `5cde9257526d2fb8f92165df751147a623ac02c5` (`v2-hybrid`) |
| Short | `5cde925` |
| Folder | `hybrid-5cde925` |
| Prior | `042ffa6` |
| Contract | `internal/colibri-contract.md` (JustVugg additive fields) |
| Node | **v22.23.5** |
| PR | none (branch only; `main` untouched) |

## What changed

1. **Additive plan fields** — `plan.hardware` `{ cpu, gpu, gpuBackend, ramGb, ramFreeGb, vramGb, diskFreeGb }`, `plan.tierMode` (`gpu|hybrid|ram|ssd|unavailable|unknown`), `plan.estimatedTokPerSec`; `fit` still coarse; budgets `vramGb`/`ramGb` + `notes` kept. All optional/defensive.
2. **Panel (Models + Settings via shared switcher)** — hardware summary, DE tier labels (GPU / Hybrid GPU+RAM / RAM / SSD-Streaming), fit badge, tok/s, free RAM/VRAM/disk, notes, runtime-missing.
3. **Mock** — model catalog drives tiers `gpu` / `hybrid` / `ram` / `ssd` / `unavailable`; demo missing-runtime still uses `colibri.exe`.

## Build

```bash
npm ci
VITE_NOVA_BUILD_ID=5cde925 npm run build
```

Prefer `window.__NOVA_BUILD_ID__`.

## Dist files

```
assets/index-MUZx255N.js
assets/style-Bp2MT3WQ.css
favicon.svg
index.html
```

## Verify

- typecheck / test (62) / build / audit:demo / file:// / e2e-blackscreen green

## Artifacts

- `src.tar.gz`
- `dist.tar.gz`
- this `HANDOFF.md`
