# PROJECT CHRONICLE — Von Automaton zu NOVA Desktop IDE

**Dokumentstand:** 10. Dezember 2026 (Europe/Berlin)  
**Variante:** A — Gesamt-Chronik & Architektur über alle 6 Projekt-Repositories  
**Ablage:** `nova-desktop-ide` → Branch `cursor/docs-project-chronicle-9a0a` → `docs/chronicle/`  
**Hinweis:** `main` und `feat/v2-hybrid-ui` bleiben unberührt; diese Dateien sind reine Dokumentation.

Quellen: Git-Historie (`git log`, Branches, Tags), `package.json`, `.github/workflows/`, Ordnerstruktur und vorhandene Architektur-/Integrationsdokumente in den sechs Repositories.

---

## 1. Management-Überblick (Executive Summary)

Die Produktlinie beginnt als **souveräner KI-Agenten-Runtime** (Conway/Automaton: Wallet, Heartbeat, ReAct-Loop, SQLite) und endet als **lokale Desktop-IDE (NOVA)** mit Electron-Shell, React-UI, lokalem HTTP-Backend und Dual-Engine-Inferenz (`llama.cpp` Vulkan Standard + optional `Colibri` Pro/Low-VRAM MoE).

Die Reise läuft in sechs Repository-Stufen:

1. **`noahison/automaton`** — private Arbeitskopie des Conway-Runtime-Kerns (CLI, Agent, Ollama/OpenAI), ohne Desktop.
2. **`automaton-clean`** — gleiche Linien-Historie (Root `01f52c1`, Feb 2026) plus erste **Electron + React (`nova-frontend`)** Desktop-Schicht und bewusste UI-Bereinigung.
3. **`local-agent-command-center`** — kein aktiver Codebaum, sondern **ZIP-Backup** des Vor-Cleanup-Stands (Commit `647eb6f`).
4. **`nova-desktop`** — Ausbau zum lokalen Coding-/Agenten-Desktop: Tray, Onboarding, Whisper-Diktat, i18n, GPU/llama-Sidecar, Packaging.
5. **`nova-frontend-v2`** — Clean-Sheet-UI (Vite/React 19/Tailwind v4); Branch `v2-hybrid` als Integrationsquelle für die Desktop-App.
6. **`nova-desktop-ide`** — aktueller Hauptstand: konsolidierte Desktop-Architektur auf `main`; auf `feat/v2-hybrid-ui` Hybrid-UI + Dual-Engine + Websuche + Windows-Hybrid-Packaging.

**Leitmotiv der Evolution:** Vom experimentellen, cloud-/wallet-lastigen Agenten-Runtime hin zu einer **lokalen, approval-gated Desktop-Erfahrung** mit klarer Schichtung (Electron → Backend → Renderer), produktiver Windows-Pipeline und einer parallelen UI-Redesign-Spur, die nicht den klassischen Frontend-Baum ersetzt, sondern über `NOVA_UI=hybrid|classic` schaltbar bleibt.

---

## 2. Chronologische Meister-Tabelle (Repo 1–6)

| Phase / Repo | Zeitraum & Commits | Hauptfokus | Tech-Stack | Wichtigste Meilensteine | Übergang / Warum der nächste Schritt? |
| --- | --- | --- | --- | --- | --- |
| **1. `noahison/automaton`** | 22.11.2026 · **47** Commits · Branch `main` · keine Tags | Private Arbeitskopie / CLI-Runtime | Node ≥20, TypeScript, pnpm, Vitest, better-sqlite3, OpenAI SDK, viem/Solana-Libs | Upload des Projektbaums; CI/Release-Workflows; Collaborator-/Secret-Hardening | Kein Desktop; Fokus Runtime. Weiterarbeit braucht bereinigte Linie + UI → `automaton-clean` (Git-Linie aus Upstream-Root). |
| **2. `automaton-clean`** | 15.02.–26.11.2026 · **309** Commits (`main`) · Tags `v0.1.0`–`v0.2.1`, `backup-pre-cleanup` · Branches `cleanup/…`, `feature/tray-and-large-files` | Bereinigte Runtime + erste Desktop-UI | Upstream-Runtime + Electron, Vite/React (`nova-frontend`), electron-builder, CI inkl. `build-desktop.yml` | Conway-Phasen 0–4; Desktop-Backup `647eb6f`; Cleanup `85eedb7`; Tray/Onboarding auf Feature-Branch | Cleanup entfernt UI-Ballast; Feature-Branch trägt Tray/Tour weiter → Snapshot-Backup + produktiver Desktop-Fork. |
| **3. `local-agent-command-center`** | 26.11.2026 · **1** Commit · `main` | Archiv / Quellstand-Sicherung | ZIP (`nova-quellstand-647eb6f.zip`), kein `package.json` | Exakter Backup vor Code-Bereinigung (1793 Backend- / 16 Frontend-Tests „grün“) | Kein Entwicklungsziel; Sicherheitsnetz, während `automaton-clean`/`nova-desktop` weiterlaufen. |
| **4. `nova-desktop`** | 15.02.–02.12.2026 · **320** Commits · `main` (+ Snyk-Fix-Branches) | Erste NOVA-Desktop-Generation | Electron + llama-sidecar, Whisper, i18n, driver.js Tour, GPU/LFS Binaries, NSIS/DMG/AppImage | Tray & Large Files; Coding-Agent + Whisper + Skills; GPU-Inferenz/LFS; Workspace-Optimierung | Produktname/ID „Local Agent Command Center“; braucht IDE-Redesign & Hybrid-UI → `nova-desktop-ide` + paralleles FE-Repo. |
| **5. `nova-frontend-v2`** | 05.–08.12.2026 · **9** Commits `main` · **26** auf `v2-hybrid` · Tags `v2-prototype`, `v2-hybrid-base` | Clean-Sheet UI / Design-Evolution | Vite 8, React 19, Tailwind 4, i18next, Lucide, oxlint; Demo- & Desktop-Adapter | Click-Prototype; Hybrid-Variante; NovaApi-Adapter; Websuche-UI; Magnet-Hover; Colibri-Panel/MoE-Library | UI wird **vendored** nach `nova-desktop-ide` (`nova-frontend-hybrid/`), nicht in-place ersetzt. |
| **6. `nova-desktop-ide`** | 15.02.–05.12.2026 `main` (**323**) · Hybrid bis 08.12. (**+29** Commits, Tip 352) · Branch `feat/v2-hybrid-ui`, `cursor/colibri-moe-catalog-a3cf` | Aktueller Hauptstand / Hybrid + Dual-Engine | Layered Desktop (core/infra/desktop), llama.cpp Vulkan, optional Colibri, DuckDuckGo-Websuche, hybrid Windows CI | IDE-Redesign; GGUF finalize; Settings/Diktat-Fixes; Hybrid-Vendor-Pipeline; Colibri MoE Catalog; Download-Cancel | `main` = stabile klassische UI + lokale Inferenz; Hybrid-Branch = nächste UX-/Engine-Generation (noch Feature-Branch). |

---

## 3. Detaillierte Chronik der 6 Repositories

### 3.1 `noahison/automaton`

#### Zielsetzung
Private, einladungsgeschützte Arbeitskopie des Automaton-/Conway-Projekts. Schneller lokaler Chat (`pnpm start`) über OpenAI-kompatible APIs; experimentelle Runtime-Module (Agent, Heartbeat, Replication, Soul, Skills, …) bleiben im Baum, sind aber nicht der Quick-Start-Pfad.

#### Architektur & Ordnerstruktur
- `src/` — Runtime-Module: `agent/`, `inference/`, `memory/`, `orchestration/`, `ollama/`, `state/`, `skills/`, `conway/`, …
- `packages/cli/` — separates CLI-Paket
- `scripts/`, Tests unter `src/__tests__/`
- Kein `electron/`, kein `nova-frontend/`

#### Gelöste Probleme & Features
- Isolierte Private-Copy mit Collaborator-Setup und Secret-Ausschlüssen
- TypeScript-Build, Vitest, CI (`ci.yml`, `release.yml`) auf Node 20/22
- Lokaler Chat mit harten Tool-Grenzen (Arithmetik + lokale Zeit) und geschätztem Monatsbudget

#### Grenzen & Übergang
- Git-Historie ist ein **Upload-Snapshot** (47 Commits an einem Tag), nicht die lange Conway-Linie.
- Kein Desktop, keine Packaging-Story.
- Die produktive Desktop-Linie startet parallel/weiterführend über Repos mit Root `01f52c1` (`automaton-clean` → …).

---

### 3.2 `automaton-clean`

#### Zielsetzung
Bereinigte und neu dokumentierte Zwischenstufe: Upstream-Runtime behalten, aber als **Local Agent Command Center / NOVA** mit Electron-Desktop positionieren; ungenutzte UI entfernen; Tests/CI für Desktop vorbereiten.

#### Architektur & Ordnerstruktur
- `src/` — Runtime + Desktop-Backend (`desktop-server.ts`, `desktop-*.ts`, …)
- `electron/main.ts` — Fenster, Vault, Backend-Lifecycle
- `nova-frontend/` — React/Vite UI (Simple/Pro)
- `.github/workflows/` — `ci.yml`, `release.yml`, `build-desktop.yml`
- Tags: `v0.1.0`, `v0.2.0`, `v0.2.1` (Upstream), `backup-pre-cleanup`

#### Gelöste Probleme & Features
- Volle Conway-Phasenhistorie (Safety → Reliability → Cognition → Ecosystem → Ops) im Git-Log
- Desktop-Backup-Commit `647eb6f` (26.11.2026) mit Frontend + Icons + Lizenzinventar
- Cleanup `85eedb7`: ~2,2k LoC UI/Dead-Code entfernt, README auf Desktop umgestellt
- Feature-Branch `feature/tray-and-large-files`: System-Tray, Background-Heartbeat, Chunked Document Retrieval, Onboarding-Tour, Automation-Studio-Zeitpläne

#### Grenzen & Übergang
- `main` endet beim Cleanup; Tray/Tour liegen vor allem auf dem Feature-Branch.
- Braucht ein dediziertes Desktop-Entwicklungsrepo mit weiterem Ausbau → `nova-desktop`.
- Vor Cleanup: Sicherheitsnetz als ZIP in `local-agent-command-center`.

---

### 3.3 `local-agent-command-center`

#### Zielsetzung
Explizites **Backup-Repository** des NOVA-Projektstands vor Code-Bereinigung — kein laufendes Produktrepo.

#### Architektur & Ordnerstruktur
- Nur `nova-quellstand-647eb6f.zip` (Commit `2c5e69c`, 26.11.2026)
- Kein Source-Tree, keine Workflows, keine Tags

#### Gelöste Probleme & Features
- Wiederherstellbarer Quellstand zu Commit `647eb6f` (ohne Git-Verlauf im ZIP)

#### Grenzen & Übergang
- Nicht zum Weiterentwickeln gedacht; dient der Nachvollziehbarkeit der Cleanup-Grenze.

---

### 3.4 `nova-desktop`

#### Zielsetzung
Erste vollständige NOVA-Desktop-Generation: lokaler Coding-Agent, Diktat, i18n, GPU-Inferenz, Installer — auf der bereinigten Runtime-Basis.

#### Architektur & Ordnerstruktur
- `electron/` — Main, Preload, llama-sidecar, Tray, Vault, Dictation-Hooks (je nach Stand)
- `src/` — Runtime + `desktop/`, `infrastructure/`, `coding/`, …
- `nova-frontend/` — React-App (Pages: Chat, Code, Dashboard, Knowledge, Pulse, Settings, …)
- `resources/llama/{win32-x64,darwin-arm64,…}`, `resources/models/whisper/`
- CI: Desktop-Matrix Win/Mac/Linux, Typecheck Backend+Frontend, Vitest

#### Gelöste Probleme & Features
- Tray & Large-File-Retrieval, Onboarding (driver.js), Automation-Schedules
- Coding-Agent, Whisper, Skill-Vorschläge, DE/EN
- GPU-Inferenz und LFS-Binaries (`087ff49`)
- electron-builder: NSIS / DMG / AppImage; `productName`: „Local Agent Command Center“

#### Grenzen & Übergang
- UI und Marke wachsen organisch (v1-Feel, viele Pages/Komponenten).
- Nächster Schritt: separates Clean-Sheet-Frontend (`nova-frontend-v2`) und konsolidiertes IDE-Repo (`nova-desktop-ide`).

---

### 3.5 `nova-frontend-v2`

#### Zielsetzung
Clean-Sheet-Redesign der Desktop-Oberfläche als **eigenständiges Frontend-Repo**: Browser-Click-Prototype + Hybrid-Variante, die später in Electron eingebettet wird.

#### Architektur & Ordnerstruktur
- `src/views/` — dashboard, chat, code, models, dictation, knowledge, pulse, settings
- `src/components/shell|ui`, `src/stores`, `src/lib` (api, electron-bridge, i18n, demo-mode)
- Auf `v2-hybrid` zusätzlich: `src/services/` (typed `NovaApi`: Demo vs. Desktop)
- Keine GitHub Actions in diesem Repo (Stand Analyse)

#### Gelöste Probleme & Features
- **`main` / Tag `v2-prototype`:** interaktiver Demo-Modus, Command Palette, Zinc-Theme, responsive Chat
- **`v2-hybrid`:** Calm-Start-Hierarchie, Adapter Demo/Desktop, Electron `file://`-taugliche Builds, Websuche-Toggle, optimistic Chat, Magnet-Hover, Colibri Engine-Switcher & MoE Model Library (Tip `028656a`)

#### Grenzen & Übergang
- Frontend allein spricht den Desktop-Vertrag; Engines/Packaging leben in `nova-desktop-ide`.
- Integration: Vendor von Dist+Source nach `nova-frontend-hybrid/` auf Branch `feat/v2-hybrid-ui`; Umschalter `NOVA_UI`.

---

### 3.6 `nova-desktop-ide` (inkl. `feat/v2-hybrid-ui`)

#### Zielsetzung
Aktueller Hauptstand der NOVA Desktop IDE: lokale GGUF-Inferenz, gehärtete Desktop-Schichten, Produktionsbuilds; parallel Feature-Branch für Hybrid-UI und Dual-Engine.

#### Architektur & Ordnerstruktur
| Schicht | Ort | Rolle |
| --- | --- | --- |
| Main | `electron/` | Fenster, Tray, Sidecar, Vault, IPC |
| Core | `src/core/` | Reine Policy (Budget, Validierung) |
| Infrastructure | `src/infrastructure/` | HTTP, Persistence, LLM, Documents, Browser, Inference |
| Application | `src/desktop/`, `desktop-*.ts` | Composition Root, Routes, Services |
| Renderer classic | `nova-frontend/` | v1 React UI |
| Renderer hybrid | `nova-frontend-hybrid/` *(nur Hybrid-Branch)* | Vendored v2-hybrid Dist/Source |

Dokumentiert in `ARCHITECTURE.md` („NOVA Desktop Layers“), Build-Audit in `BUILD_AUDIT.md`, Hybrid in `INTEGRATION-V2-HYBRID.md` (auf Feature-Branch).

#### Gelöste Probleme & Features (`main`)
- IDE-Redesign-Commits (`cf2f6a4`, `7fd6572`): lokale GGUF-Inferenz, Magnetic Hover, Production Build
- Fixes vor Redesign-Übergabe: Settings-Tabs, Dictation-Timeout, nativer Folder-Picker (`9159212`)
- CI: Node 22/24, Frontend-Build+Vitest, Typecheck all, Desktop-Installer-Workflow

#### `feat/v2-hybrid-ui` (29 Commits über `main`, Tip `5c67088` / 08.12.2026)
- Vendor-Pipeline aus `nova-frontend-v2` `v2-hybrid` (bis SHA `028656a`)
- `NOVA_UI=hybrid|classic`, Preload `novaDesktop` + `electronAPI`, Build-ID-Contract
- Websuche (DDG HTML → Fallbacks), Chat-Titel, `repeat_penalty` lokal
- Dual-Engine: **llama.cpp Vulkan** Standard; optional **Colibri** Pro/Low-VRAM MoE + Catalog API
- Windows Hybrid Packaging (`windows-2022`), LFS-Stub-Abwehr, Download-Progress/Cancel

#### Grenzen & Übergang
- `main` bleibt klassische UI; Hybrid ist Feature-Branch (nicht gemerged zum Analysezeitpunkt).
- Offene Build-Themen (aus `BUILD_AUDIT.md` auf `main`): llama/Whisper-Lücken auf darwin-x64/linux-x64; große CUDA-Installer; Pfad-Fallbacks `/root`.
- Nächster logischer Schritt: Hybrid mergen oder dual-track releasen; Colibri-Packaging/CI weiter härten.

---

## 4. Evolution der technischen Kern-Säulen

### 4.1 UI & UX-Entwicklung

```
CLI / lokale Chat-Prompts (automaton)
        ↓
React „nova-frontend“ Simple/Pro + AppShell (automaton-clean / nova-desktop)
        ↓
Onboarding-Tour, i18n DE/EN, Automation Studio, viele Feature-Pages
        ↓
Clean-Sheet v2 Prototype (nova-frontend-v2 main) — Demo, Palette, Zinc
        ↓
v2-hybrid — Calm Start, Kontrast, Adapter Demo↔Desktop, Mikro-Interaktionen
        ↓
Vendoring in nova-desktop-ide (NOVA_UI) — Magnet-Hover, Colibri-UI, Web-Toggle
```

**Übernommen:** Informationsarchitektur der Views (Chat, Code, Models, Knowledge, Pulse/Wochenimpuls, Settings), Bridge-Vertrag, i18n.  
**Verworfen / zurückgestellt:** Überladene v1-Komponenten (Cleanup), dauerhafte Help-Prosa zugunsten Info-Popovers, Orange-Akzente in v2.

### 4.2 Lokale KI-Inferenz & Hardware

| Stufe | Inferenz | Hardware |
| --- | --- | --- |
| Automaton | Remote OpenAI-kompatibel / Ollama-Module | Cloud/BYOK |
| Clean / frühes Desktop | Provider-Keys via safeStorage | OS-Vault |
| nova-desktop / ide `main` | **llama-server** Sidecar, GGUF-Library, GPU-Pref `auto\|gpu\|off` | Vulkan/CUDA Windows, Metal darwin-arm64 |
| Hybrid-Branch | Dual-Engine: **llama.cpp** Standard + **Colibri** Pro/Low-VRAM MoE-Tiering, Catalog API, VRAM-Headroom (~5 %) | Windows CI holt echte win-vulkan Binaries |

### 4.3 Agenten, Werkzeuge & Websuche

- **Upstream:** große Tool-Oberfläche, Policy Engine, Harnesses, Replication/Social (im Desktop oft locked oder entschärft).
- **Desktop-Sicherheit:** Heartbeat/Autonomie/Self-Mod in der UI gesperrt; Skills nur nach Quarantäne+Approval; Workflows manuell, budget-checked.
- **Coding-Agent:** Workspace-Tree, Diffs, Terminal-Presets, Traces (JSON, kein SSE).
- **Websuche (Hybrid):** `webSearch` Flag am Chat; DDG HTML (+ Fallbacks); Hard-Fail ohne LLM bei 0 Treffern; Activity `webResults`.

### 4.4 Build, Tests & Windows-Deployment

| Phase | Checks | Packaging |
| --- | --- | --- |
| automaton | typecheck, vitest, release on tags | npm/pnpm Library/CLI |
| automaton-clean | + Frontend typecheck/tests, `build-desktop.yml` Matrix | electron-builder Win/Mac/Linux |
| nova-desktop / ide `main` | `typecheck:all`, Frontend vitest, Backend vitest + security grep | NSIS/DMG/AppImage; extraResources llama+whisper |
| Hybrid-Branch | hybrid verify, Windows-2022 workflow, llama fetch/verify scripts | `build:desktop:*:hybrid`, Artifact-Name `…-hybrid-…` |

---

## 5. Aktueller Gesamtstand & Nächste Schritte

### Was heute stabil auf `main` (`nova-desktop-ide`) gilt
- Layered Desktop-Architektur (Electron / core / infrastructure / desktop / classic React UI)
- Lokale GGUF-Inferenz über llama-sidecar (plattformabhängig vollständig — siehe Build-Audit)
- Chat, Coding, Knowledge/RAG (SQLite), Pulse/Automation (manuell/budgetiert), Settings, Dictation (Windows-Binaries)
- CI für Typecheck + Tests + Desktop-Installer-Dispatch/Tags

### Was auf `feat/v2-hybrid-ui` produktiv vorbereitet, aber noch Feature-Branch ist
- Hybrid-UI (vendored aus `nova-frontend-v2@028656a`) als Default via `NOVA_UI=hybrid`
- Classic-UI weiterhin schaltbar
- Websuche-Vertrag, Colibri optional, MoE-Catalog, Download-UX, Hybrid-Windows-Packaging

### Empfohlene nächste Schritte (technisch, ohne Zeitprognose)
1. **Hybrid-Freigabe:** Merge-Kriterien (Typecheck, hybrid-verify, Windows-Installer, Colibri resource paths) festziehen.
2. **Plattform-Lücken schließen:** llama/Whisper für darwin-x64 & linux-x64; Installer-Größe/CUDA-Strategie.
3. **FE-Source-of-Truth:** Klärung, ob `nova-frontend-v2` weiter Vendor-Quelle bleibt oder in-monorepo wandert.
4. **Archiv-Repos:** `local-agent-command-center` und `automaton` als historische Referenzen kennzeichnen; aktive Entwicklung nur noch in `nova-desktop-ide` (+ optional FE-v2).

---

## Anhang A — Git-Kennzahlen (Kurz)

| Repo | Erster Commit | Letzter (analysierter Tip) | Commits | Haupt-Branches / Tags |
| --- | --- | --- | --- | --- |
| automaton | 2026-11-22 | 2026-11-22 | 47 | `main` |
| automaton-clean | 2026-02-15 | 2026-11-26 | 309 | `main`, `cleanup/…`, `feature/tray-…`; Tags v0.1–v0.2.1, backup-pre-cleanup |
| local-agent-command-center | 2026-11-26 | 2026-11-26 | 1 | `main` |
| nova-desktop | 2026-02-15 | 2026-12-02 | 320 | `main` (+ Snyk) |
| nova-frontend-v2 | 2026-12-05 | 2026-12-08 (`v2-hybrid`) | 9 / 26 | `main`, `v2-hybrid`; Tags v2-prototype, v2-hybrid-base |
| nova-desktop-ide | 2026-02-15 | 2026-12-05 (`main`) / 2026-12-08 (hybrid) | 323 / 352 | `main`, `feat/v2-hybrid-ui`, `cursor/colibri-moe-catalog-a3cf` |

Gemeinsamer Git-Root von clean / nova-desktop / nova-desktop-ide: `01f52c1` (*Initial release — sovereign AI agent runtime*).  
`noahison/automaton` hat einen **eigenen** Root (`c0bf725`) und ist inhaltlich verwandt, aber historisch nicht dieselbe Commit-Kette.

## Anhang B — Verwandte Dokumente in diesem Ordner

- `ARCHITECTURE_MAP.md` — ASCII-Karte der Repo-Beziehungen und Runtime-Schichten

---

*Erstellt als reine Dokumentationslieferung; keine Änderungen an Anwendungscode von `main` oder `feat/v2-hybrid-ui`.*
