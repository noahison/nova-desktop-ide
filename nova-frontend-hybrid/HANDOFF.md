---
cursor:
  subagentId: "bc-0fce24ff-aa96-5e9b-bcbc-4569f02c9384"
---

# Handoff: Size-aware subtle magnet hover

## SHA

| | |
| --- | --- |
| **Artifacts** | `9c1a050c4f897a15664449d3842110518725034f` (`v2-hybrid`) |
| Short | `9c1a050` |
| Folder | `hybrid-9c1a050` |
| Prior | `5cde925` |
| Node | **v22.23.5** |
| PR | none (branch only; `main` untouched) |

## What changed

1. **Shared utility** — `computeMagnetMaxOffset` + `useSubtleMagnetHover`: size from `getBoundingClientRect()`, small (<220w or <56h) → 1.5–2.5 px; medium cards → ≤1% width/height, capped at 4 px. Transform-only, leave snap `cubic-bezier(0.22, 1, 0.36, 1)`, `prefers-reduced-motion` → no move. Disabled = no effect.
2. **Applied to** — GumCard (engine/model/dashboard/spend/settings/pulse chips), Button (all CTAs), Tabs, Sidebar nav + toggle, WebSearchToggle, MagnetButton (titlebar/statusbar), EmptyState CTA.
3. **Cursor** — existing global `cursor: pointer` on interactive controls kept.

## Build

```bash
npm ci
VITE_NOVA_BUILD_ID=9c1a050 npm run build
```

Prefer `window.__NOVA_BUILD_ID__`.

## Dist files

```
assets/index-DxEkRUGW.js
assets/style-BzqwpIag.css
favicon.svg
index.html
```

## Verify

- typecheck / test (69) / build / audit:demo / file:// / e2e-blackscreen green

## Artifacts

- `src.tar.gz`
- `dist.tar.gz`
- this `HANDOFF.md`
