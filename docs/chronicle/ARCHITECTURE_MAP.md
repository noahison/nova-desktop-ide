# ARCHITECTURE MAP — Repo-Beziehungen & Schichten

**Dokumentstand:** 10. Dezember 2026 (Europe/Berlin)  
**Companion zu:** [`PROJECT_CHRONICLE.md`](./PROJECT_CHRONICLE.md)

---

## 1. Repository-Stammbaum (Produktlinie)

```
Conway-Research/automaton (Upstream, Root 01f52c1 · 2026-02-15)
        │
        ├──────────────────────────────┐
        │                              │
        ▼                              ▼
noahison/automaton              automaton-clean
(private Upload-Kopie            (bereinigte Zwischenstufe
 Root c0bf725 · Nov 22)           + erste Electron/UI)
        │                              │
        │                              ├── ZIP-Backup ──────────► local-agent-command-center
        │                              │   (647eb6f Quellstand)     [1 Commit, Archiv]
        │                              │
        │                              ▼
        │                       nova-desktop
        │                       (Tray, Whisper, GPU/llama,
        │                        Coding-Agent, Packaging)
        │                              │
        │                              ▼
        │                       nova-desktop-ide  ◄──── vendor ──── nova-frontend-v2
        │                       (aktueller Hauptstand)              (Clean-Sheet UI)
        │                              │                                   │
        │                         main │                         main = v2-prototype
        │                              │                         v2-hybrid = Adapter +
        │                              │                                    Colibri UI
        │                              │
        │                    feat/v2-hybrid-ui
        │                    (NOVA_UI hybrid|classic,
        │                     Dual-Engine llama + Colibri)
        │
        └── (kein direkter Git-Merge in die Desktop-Linie;
            inhaltliche Verwandtschaft Runtime/CLI)
```

### Lesart
- **Git-gleiche Linie:** `automaton-clean` → `nova-desktop` → `nova-desktop-ide` (gemeinsamer Root `01f52c1`).
- **Parallele Spur:** `noahison/automaton` = Snapshot-Upload, nicht dieselbe Commit-Kette.
- **Archiv:** `local-agent-command-center` konserviert den Vor-Cleanup-Stand als ZIP.
- **UI-Spur:** `nova-frontend-v2` liefert Design; Integration erfolgt durch **Vendoring** nach `nova-frontend-hybrid/` auf dem Hybrid-Branch.

---

## 2. Laufzeit-Architektur (nova-desktop-ide)

```
┌─────────────────────────────────────────────────────────────────┐
│                        Electron Main                             │
│  electron/main.ts · tray · menus · vault-bridge · llama-sidecar │
│  backend-process (fork) · preload → window.novaDesktop          │
└───────────────────────────────┬─────────────────────────────────┘
                                │ loopback HTTP
                                │ http://127.0.0.1:<port>/<token>/
                                ▼
┌─────────────────────────────────────────────────────────────────┐
│                     Desktop Backend (Node)                       │
│  desktop-server.ts  = Composition Root                           │
│  ┌────────────┐  ┌──────────────────┐  ┌─────────────────────┐ │
│  │ src/core/  │  │ infrastructure/  │  │ desktop/routes/*    │ │
│  │ policy,    │  │ http, sqlite,    │  │ chat, models, code, │ │
│  │ budget     │  │ llm, inference,  │  │ knowledge, pulse…   │ │
│  └────────────┘  │ documents, …     │  └─────────────────────┘ │
│                  └────────┬─────────┘                            │
│                           │                                      │
│              ┌────────────┴────────────┐                         │
│              ▼                         ▼                         │
│     llama-server (Vulkan)      Colibri (optional, Hybrid)        │
│     GGUF models                MoE / Low-VRAM tiering            │
└───────────────────────────────┬─────────────────────────────────┘
                                │ REST JSON (kein SSE)
                                ▼
┌─────────────────────────────────────────────────────────────────┐
│ Renderer (wahlweise, Hybrid-Branch)                              │
│                                                                  │
│   NOVA_UI=classic → nova-frontend/dist      (v1 React/Vite)      │
│   NOVA_UI=hybrid  → nova-frontend-hybrid/dist (v2-hybrid)        │
│                                                                  │
│   Bridge: novaDesktop | electronAPI · Build-ID · Demo-Fallback   │
└─────────────────────────────────────────────────────────────────┘
```

---

## 3. Hybrid-UI-Datenfluss (`nova-frontend-v2` → IDE)

```
nova-frontend-v2  branch v2-hybrid  @ 028656a
        │
        │  dist.tar.gz + src.tar.gz + HANDOFF
        ▼
nova-desktop-ide / feat/v2-hybrid-ui
        │
        ├── nova-frontend-hybrid/dist/     (served when NOVA_UI=hybrid)
        ├── nova-frontend-hybrid/source/   (Referenz / Nachbau)
        └── INTEGRATION-V2-HYBRID.md       (Vertrag & Packaging)
```

**API-Modi im Hybrid-Frontend**

| Modus | Auslöser | UI-Hinweis |
| --- | --- | --- |
| Demo | kein Electron-Token / `?mock=1` | Demo-Modus |
| Desktop | URL `http://127.0.0.1:<port>/<64-hex>/` | Verbunden |
| Fallback | Backend unreachable | Banner + Retry / Demo starten |

---

## 4. Was wandert / was bleibt zurück

| Thema | Übernommen in spätere Stufe | Bewusst reduziert / locked in Desktop |
| --- | --- | --- |
| ReAct-Agent, Tools, Policy, SQLite | ja (Basis) | Autonomie, Self-Mod, Heartbeat in UI gelockt |
| Wallet / x402 / Replication / Social | Code oft noch im Tree | nicht Produktfokus der Desktop-UX |
| Electron + safeStorage | ab clean/desktop | — |
| Classic React Pages | nova-desktop → ide `main` | Cleanup entfernte ungenutzte UI-Kits |
| v2 Hybrid UX + Colibri UI | vendored auf Feature-Branch | nicht in `main` gemerged (Stand Doku) |
| ZIP-Backup | Archiv-Repo | kein aktiver Build |

---

## 5. CI/CD-Landschaft (vereinfacht)

```
automaton                 → ci.yml, release.yml
automaton-clean           → ci.yml, release.yml, build-desktop.yml
nova-desktop              → ci.yml, release.yml, build-desktop.yml
nova-frontend-v2          → (keine Workflows im Repo-Stand)
nova-desktop-ide main     → ci (Node 22/24 + FE), release, build-desktop
nova-desktop-ide hybrid   → zusätzlich hybrid Windows packaging / llama verify
```

---

*Reine Dokumentation; siehe Chronik für Meilensteine und Kennzahlen.*
