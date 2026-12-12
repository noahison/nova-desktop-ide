# Third-party notices — NOVA Desktop IDE

Generated 2026-12-12 by `node scripts/collect-third-party-notices.mjs`.

The app itself is MIT. This file plus `THIRD_PARTY_LICENSES.txt` is the production notice set for the backend, the shipped Electron runtime, `nova-frontend-hybrid`, and the classic `nova-frontend`. Package counts: backend 93, electron 1, nova-frontend-hybrid 11, nova-frontend 340.

## Copyleft

The scanned production npm trees do not report an LGPL, GPL, or AGPL-only package. The earlier `rpc-websockets` LGPL-3.0-only entry is not in the current lockfiles.


Dual-licensed packages that also mention a copyleft id are used under the permissive alternative:

- `jszip@3.10.2` — (MIT OR GPL-3.0-or-later) (backend)



Every scanned production package reported an SPDX id.


## Electron and Chromium

`electron` is MIT. The packaged Electron binary additionally ships Chromium's third-party notices as `LICENSES.chromium.html` inside the Electron distribution. electron-builder includes that file with the app. Those Chromium notices are not copied line by line into this repository.

## Bundled native components

- llama.cpp (Windows/macOS/Linux runtime): MIT
- whisper.cpp: MIT
- LLVM OpenMP runtime (shipped beside llama.cpp on Windows): Apache-2.0
- Colibri: Apache-2.0

License files live under `resources/` and are packed with the installer.

## Model weights

Downloaded GGUF, Colibri, and other model files are not part of this MIT application. Each file keeps the license chosen by its publisher. Installing a model does not relicense it under MIT.

## What stays on the machine

Chats, the SQLite database, local knowledge, inference, and the OS vault stay on this computer. The app opens a network connection for model downloads, for an optional update check when that feature exists, for web search only after the user turns it on, and for optional cloud API keys.
