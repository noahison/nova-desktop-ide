# Local Agent Command Center

An independent, experimental Electron desktop interface for a local AI agent runtime. NOVA combines chat, specialist agents, local knowledge, manually triggered workflows and approval-gated actions in a React interface. It is not affiliated with or endorsed by the authors of the upstream project.

## Architecture

- `electron/`: desktop window, operating-system key vault and backend lifecycle.
- `src/`: local HTTP backend, SQLite storage, agent runtime and safety controls.
- `nova-frontend/`: React/Vite interface with Simple and Pro modes.
- `release/`: generated, unsigned desktop builds (not tracked by Git).

## Getting started

Install Node.js 22.12 or newer and pnpm 10.28.1. From the repository root:

```sh
pnpm install --frozen-lockfile
npm ci --prefix nova-frontend
pnpm run desktop
```

Configure the model and API key in **Einstellungen**. Electron safeStorage protects stored API keys when a supported OS vault is available; never commit keys or local configuration.

### Tests and builds

```sh
pnpm run typecheck
npm --prefix nova-frontend run typecheck
npm --prefix nova-frontend run build
pnpm test
npm --prefix nova-frontend exec -- vitest run
pnpm run build:desktop --dir
```

The directory build is written to `release/`. For installers use `pnpm run build:desktop:win`, `pnpm run build:desktop:mac`, or `pnpm run build:desktop:linux` on a suitable host. Builds are unsigned unless signing is separately configured; macOS distribution also requires signing and notarization. Native SQLite is rebuilt for Electron.

The backend listens on a dynamically assigned loopback port. Local data and encrypted configuration are stored in Electron's `userData` directory. The new application name and ID use a different data directory from older builds: existing data and API keys are **not migrated automatically**. Preserve the old data before deciding whether to migrate it; OS-encrypted keys may need to be entered again.

## Safety and limitations

Heartbeat, autonomous background operation and self-modification are locked in the desktop interface. A chat message is sent to the configured provider only when requested; provider charges can apply. Local estimates are not a provider billing cap. Public GitHub skills are downloaded to a separate quarantine, disabled and awaiting review; the repository must contain a valid `SKILL.md` at its root. A skill is moved and registered only after explicit approval of its displayed source, commit, fingerprint and instructions. No downloaded script is executed; an approved skill's instructions may be supplied to the model when assigned to a selected agent. Quarantine is not a security review.

Workflows run only by explicit manual start, with node status held in memory for the current session. Supported nodes are manual trigger (not a webhook listener), bounded delay (at most five seconds), `contains:` filter, budget-checked model call, document-approval proposal, and local-only output. No scheduler, shell, automatic background run, webhook listener or external dispatch is provided. Model nodes may incur charges. If an activation is interrupted by a process crash, a disabled registry entry can require manual recovery; it must not be automatically enabled.

## Attribution and licenses

This independent project includes code derived from the MIT-licensed [upstream project by Conway Research](https://github.com/Conway-Research/automaton). The original copyright notice and MIT terms are retained in `LICENSE`; use of the upstream name here identifies provenance, not sponsorship. Compatibility identifiers and references to actual upstream services may remain in source code.

See `THIRD_PARTY_LICENSES.md` for the dependency audit and unresolved redistribution questions, and `THIRD_PARTY_LICENSES.txt` for the existing production-dependency inventory and notices. Electron and Chromium carry their own notices. The LGPL dependency and incomplete notices require a release-specific review before redistribution; this repository is not a legal opinion or a trademark clearance.
