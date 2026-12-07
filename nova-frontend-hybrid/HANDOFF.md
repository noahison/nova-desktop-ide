---
cursor:
  subagentId: "bc-0fce24ff-aa96-5e9b-bcbc-4569f02c9384"
---

# Handoff: Quellen popover + gum-card micro-interactions

## SHA

| | |
| --- | --- |
| **Artifacts** | `ca30456d39c4a7c19df5a1d02cf38970802f13f7` (`v2-hybrid`) |
| Short | `ca30456` |
| Folder | `hybrid-ca30456` |
| Prior | `502803d` |
| Node | **v22.23.5** |
| PR | none (branch only; `main` untouched) |

## What changed

1. **Quellen de-dupe** — `stripTrailingSourcesBlock` / `prepareAssistantDisplay` parse trailing DE/EN Quellen/Sources/References headings (markdown variants + lists/links), strip them from the bubble text, union with `response.sources` (URL-deduped), render only a compact **Quellen (X)** button + accessible hover/click popover (`ChatSources`). No second “Quellen” heading under the answer.
2. **Mock** — web answers append a model-authored `### Quellen` block (incl. an extra URL) so demo covers strip + merge.
3. **Micro-interactions** — global `cursor: pointer` on clickables (`button`, `[role=button]`, links, toggles; disabled → `not-allowed`). `GumCard` / `useGumHover` soft spring follow (~5px / ~2.5°) on Dashboard quick/KPI cards and Models library cards; respects `prefers-reduced-motion`.

## Build

```bash
npm ci
VITE_NOVA_BUILD_ID=ca30456 npm run build
```

Prefer `window.__NOVA_BUILD_ID__`.

## Dist files

```
assets/index-CtHyY0pt.js
assets/style-tkmzT6MD.css
favicon.svg
index.html
```

## Verify

- typecheck / test (50) / build / audit:demo / file:// / e2e-blackscreen green

## Artifacts

- `src.tar.gz`
- `dist.tar.gz`
- this `HANDOFF.md`
