# Release merge checklist (`feat/v2-hybrid-ui` → `main`)

Use this when folding the hybrid branch into `main`. The branch is the release line: it has the Vulkan fetch, the hybrid UI, and the packaging checks. `main` does not.

## Keep these branch files

`main` has none of these. A merge that drops them ships Git-LFS pointers instead of `llama-server.exe`.

- `scripts/fetch-llama-win.mjs` — downloads the real `win-vulkan` zip and deletes LFS pointers and unused CUDA stubs.
- `scripts/llama-win-pack.mjs` — shared PE / LFS / CUDA / Vulkan gate.
- `scripts/verify-llama-win-package.mjs` — fails the package if the gate does not pass.
- `.github/workflows/build-hybrid-windows.yml` — `windows-2022`, checkout with `lfs: false`, then fetch, then verify the unpacked installer.

After the merge, a Windows package command is:

```sh
node scripts/fetch-llama-win.mjs
node scripts/verify-llama-win-package.mjs --source resources/llama/win32-x64
```

`LLAMA_WIN_ASSET` stays `vulkan` unless a release deliberately ships CPU or CUDA. The default gate rejects `ggml-cuda.dll`, `cudart64_12.dll`, `cublas64_12.dll`, and `cublasLt64_12.dll`.

## `NOVA_UI`

On this branch the desktop server defaults to hybrid (`src/desktop-server.ts`: `NOVA_UI` unset means `nova-frontend-hybrid/dist`). `NOVA_UI=classic` still serves `nova-frontend/dist`. Smoke tests force classic; hybrid verify and the Windows workflow set `NOVA_UI=hybrid`.

`main` has no `NOVA_UI` switch. During the merge, keep the branch default. Do not resolve the conflict by deleting the env check or by hard-coding classic.

Both frontend dists must exist before a packaged build: `nova-frontend-hybrid/dist` for the default UI and `nova-frontend/dist` for classic.

## Conflict hotspots

Expect overlaps in:

- `package.json` `build` block (product name **NOVA Desktop IDE**, app id `com.local.commandcenter`, Vulkan `extraResources` filters, Colibri resources).
- `electron/main.ts` (window title, tray, user-data selection, sidecar startup).
- `.github/workflows/build-desktop.yml` and `ci.yml` if `main` still builds only the classic installer.
- `src/desktop-server.ts` and `electron/backend-process.ts` (`NOVA_UI`, `NOVA_APP_ROOT`).

When both sides touch a file, keep the branch behavior for llama packaging, hybrid UI selection, web-search default off, and the license notice route.

## Data and signing

- App id stays `com.local.commandcenter` so Windows does not install a second product.
- Startup keeps `%APPDATA%\Local Agent Command Center` when that folder already has `state.db`, `desktop-config.json`, or `inference-runtime.json` and the new folder does not. Models under `~/.nova/models` are not moved.
- Windows signing is optional. Set repository secrets `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` together. If either is missing, `scripts/configure-win-signing.mjs` leaves `CSC_IDENTITY_AUTO_DISCOVERY=false` and the installer is unsigned. The job must still succeed.

## Before merging

1. `pnpm exec tsc --noEmit`
2. `pnpm exec tsc -p tsconfig.electron.json --noEmit`
3. `npm --prefix nova-frontend-hybrid/source run typecheck`
4. `pnpm exec vitest run`
5. `npm --prefix nova-frontend-hybrid/source test`
6. On a Windows release build, `node scripts/verify-llama-win-package.mjs release-final/win-unpacked` after packaging.
