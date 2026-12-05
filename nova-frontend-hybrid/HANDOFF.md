---
cursor:
  subagentId: "bc-0fce24ff-aa96-5e9b-bcbc-4569f02c9384"
---

# Handoff: v2-hybrid live-test fixes

## Exact SHA

| Item | Value |
| --- | --- |
| **Artifacts built from** | `45a59369631bcff03f69cc1d5d327a88e0aea2a7` (`v2-hybrid`) |
| Short folder | `hybrid-45a5936` |
| Prior | `de10100` / `769d9a4` |
| Branch | `v2-hybrid` @ `noahison/nova-frontend-v2` |
| `main` | Untouched |

Artifacts:

- `src.tar.gz` — `git archive` of this SHA (source + lockfile, no `node_modules`)
- `dist.tar.gz` — clean `npm ci && npm run build`
- `HANDOFF.md` — this file

## Build

```bash
npm ci
npm run build
```

| | |
| --- | --- |
| Node | **v22.23.5** |
| Dist verified | Playwright `file://` → Demo-Modus, no console errors |

## What changed (Windows live-test + endpoint-audit-v2)

1. **Models download:** `POST /inference/model` `{ id }` then `POST /inference/setup` `{ action: "start" }` only (no extra fields). Cancel = `{ action: "cancel" }`.
2. **Installed status:** adapter normalizes desktop `InferenceSnapshot` (`model.phase === "ready"`) → UI `installed` / Bereit·Aktivieren vs Herunterladen; polls while download active.
3. **Engine:** Load / Restart / GPU auto·gpu·off go through NovaApi with loading spinners + active GPU state.
4. **Code tree:** unwrap `{ nodes }`, map `kind: file|dir` → `type: file|directory`; refresh tree immediately after folder pick (Windows roots OK).
5. **ApiError:** `runApi` / `toastError` — no uncaught promise toasts; inline banner on Models.
6. **Other audit FIX/GAP:** soft-fail `/code/git/diff`; index UI without required `progress`; prompts test uses real model id; re-index uses workspace/picker (not hardcoded demo path); `/demo/settings` only in demo mode.

## Verbunden

Load `http://127.0.0.1:${port}/${token}/` with preload `window.novaDesktop`. `file://` stays Demo-Modus.

## Dist files

```
assets/index-s2Q2p9ua.js
assets/style-CngPSIN5.css
favicon.svg
index.html
```
