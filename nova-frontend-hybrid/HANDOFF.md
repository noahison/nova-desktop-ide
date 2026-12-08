---
cursor:
  subagentId: "bc-0fce24ff-aa96-5e9b-bcbc-4569f02c9384"
---

# Handoff: Colibri MoE model library

## SHA

| | |
| --- | --- |
| **Artifacts** | `028656afbc472ebfa3a93a47cff7b7843da22572` (`v2-hybrid`) |
| Short | `028656a` |
| Folder | `hybrid-028656a` |
| Prior | `9c1a050` |
| Node | **v22.23.5** |
| PR | none (branch only; `main` untouched) |

## What changed

1. **Contract alignment** — `src/lib/model-catalog.ts` normalizes `GET /inference/models/colibri` (`source`, `upstreamSha`, `models[]`) with `engine`, `format`, `sizeTier` (`sweet-spot` | `workstation` | `ultra` | `other`), `downloadGb`, `fit` (`vram` | `tiered` | `not-enough-disk` | `not-enough-ram` | `unknown`), `fitReason`, `ultraWarning`, optional tok/s. Defensive aliases for missing/legacy fields.
2. **Models library UI** — Engine/format badges (`GGUF · Standard` vs `Colibri MoE · Pro / Low-VRAM`), filter chips Alle / Standard (GGUF) / Pro / MoE, Colibri sections by size tier with Ultra warning, fit badge + reason, disk/VRAM/RAM stats. Download/Activate disabled on `not-enough-disk`. Confirm before Colibri download/activate when `localEngine !== colibri`; toast on `engineSwitched`.
3. **Mock** — Full catalog covering all tiers + fit statuses; routes `GET …/colibri`, `POST …/download`, `POST …/activate` (disk refuse, runtime missing, engine switch).
4. **Hover / a11y** — Filter chips `cursor-pointer` + `motion-reduce`; GumCard magnet hover retained.

## Build

```bash
npm ci
VITE_NOVA_BUILD_ID=028656a npm run build
```

Prefer `window.__NOVA_BUILD_ID__`.

## Dist files

```
assets/index-CAd8KcNg.js
assets/style-CT-01qAo.css
favicon.svg
index.html
```

## Verify

- typecheck / test (80) / build / audit:demo / file:// / e2e-blackscreen green

## Artifacts

- `src.tar.gz`
- `dist.tar.gz`
- this `HANDOFF.md`
