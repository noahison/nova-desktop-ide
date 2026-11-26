# Automaton Phase 1 — Abschlussbericht

**Prüfdatum:** 2026-11-21  
**Projekt:** `C:\Users\leona\automaton`  
**Ergebnis:** **Phase 1 ist vollständig abgeschlossen** im vereinbarten lokalen, kostenbegrenzten Umfang. Der autonome Loop wurde mit einem Mock-Provider und echter SQLite-Persistenz getestet; der OpenRouter-Adapter wurde separat mit SDK-Mocks geprüft. Es wurden keine echten OpenRouter- oder Conway-Anfragen, Wallet-Aktionen oder Zahlungen ausgelöst.

## 1. Zusammenfassung

Der lokale autonome Einstieg ist `npm run autonomous:local`, definiert in `package.json` und gerichtet auf `dist/autonomous-local-cli.js`. Der Help-Aufruf über genau dieses npm-Skript wurde ausgeführt. Der bestehende interaktive Chat bleibt getrennt unter `npm run start` (`dist/local-cli.js`).

`src/local-autonomous.ts::runLocalAutonomous` plant Ziele in Aufgaben, verarbeitet sie seriell, protokolliert Konversation und Status in SQLite, pausiert kontrolliert und setzt gespeicherte Aufgaben fort. Der zuvor planungsorientierte Resume-Test wurde erweitert: Er stoppt nach gespeichertem lokalen Tool-Zwischenergebnis während der Aufgabe und weist nach, dass der nächste Prozess dieses Ergebnis aus SQLite lädt und die Aufgabe erfolgreich beendet. Der fokussierte Testlauf umfasst weiterhin 11 Tests; alle 11 bestanden.

## 2. Änderungen und Bestandsschutz

In dieser Fortsetzung wurden nur folgende bereits im Arbeitsbaum vorhandenen Phase-1-Dateien bearbeitet:

- `src/__tests__/local-autonomous.test.ts`: bestehender Persistenz-/Resume-Test um Mid-task-Unterbrechung, gespeicherte Toolantwort und Wiederaufnahme erweitert.
- `PHASE_1_REPORT.md`: mit den aktuellen Laufzeit-, Importgraph- und Testbefunden aktualisiert.

Die bereits vorhandenen Änderungen an `package.json`, `package-lock.json`, `src/index.ts` und die übrigen untracked Phase-1-Dateien wurden nicht bearbeitet oder überschrieben. Es wurden keine Paketversionen installiert oder geändert. `git diff --check` meldete keine Whitespace-Fehler. Der nachträgliche `git status --short` zeigte weiterhin die vorher vorhandenen Projektänderungen; die beiden bearbeiteten Dateien sind `src/__tests__/local-autonomous.test.ts` und dieser Bericht.

## 3. Startpfad und Provider

- `package.json`: `autonomous:local` startet `node dist/autonomous-local-cli.js`; `start` startet getrennt `node dist/local-cli.js`.
- `src/autonomous-local-cli.ts`: akzeptiert `--goal` oder `--resume`, registriert SIGINT/SIGTERM-Abbruch und ruft `runLocalAutonomous` auf.
- `src/local-autonomous.ts`: nutzt `createLocalOpenRouterProvider()` als Standard und akzeptiert Provider-Injection für Tests.
- `src/local-mode.ts`: interaktiver lokaler Chat nutzt denselben Provideradapter.
- `src/local-provider.ts`: zentraler OpenAI-kompatibler Adapter liest `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL` und Preisvariablen; SDK-Mocks prüfen Endpoint/Modell, HTTPS-Prüfung und den lokalen $5-Schätzwertschutz. Schlüssel werden nicht ausgegeben.

Der konkrete npm-Aufruf `npm run autonomous:local -- --help` gab die erwartete Verwendung aus. Ein produktiver CLI-Lauf mit echter Provideranfrage wurde absichtlich nicht gestartet. Die Ausführung des Loop-Kerns mit injiziertem Mock-Provider sowie Persistenz/Wiederaufnahme ist durch den erfolgreichen SQLite-Integrationstest belegt.

## 4. Conway-Unabhängigkeit

Nach `npm run build` wurde der transitive Runtime-Importgraph aus `dist/autonomous-local-cli.js` untersucht. Er löst ausschließlich diese Projektmodule auf: `local-autonomous.js`, `local-mode.js`, `local-provider.js`, `observability/logger.js`, `orchestration/task-graph.js`, `state/database.js`, `state/schema.js` und `types.js`. Externe Runtime-Module im Graph: `better-sqlite3`, `openai`, `ulid` sowie Node-Built-ins.

Der Scan einschließlich statischer und dynamischer Import-/require-Ausdrücke meldete **keine unaufgelösten Imports und keine Conway-, Wallet-, x402-, Payment-, Sandbox-, Child-Agent-, Replikations-, Remote-Agent- oder Shell-Module**. `autonomous-local-cli.ts` führt selbst keine Conway-Initialisierung aus. Der alte Conway-Code bleibt im restlichen Repository bestehen und wird dadurch nicht entfernt oder geändert.

## 5. Loop, Persistenz und Mid-task-Resume

`runLocalAutonomous` in `src/local-autonomous.ts` legt Ziele an oder lädt sie per ID, plant Tasks und führt jeweils maximal eine ausführbare Aufgabe aus. `executeTask` persistiert Userprompt, Assistant-Toolcall und Toolantwort als `local_message`-Events. Bei Abort wird die aktive Aufgabe wieder auf `pending` gesetzt und das Goal pausiert. Beim nächsten Start lädt der Loop die gespeicherten Nachrichten aus SQLite und setzt die Aufgabe fort.

Der erweiterte Test `persists an intermediate tool result and resumes after a mid-task stop` in `src/__tests__/local-autonomous.test.ts` prüft nun konkret:

1. Goal und Task werden angelegt und persistiert.
2. Mock-Provider fordert das lokale `calculate`-Tool an; SQLite speichert die Zwischenantwort `42`.
3. Der Mock löst vor der folgenden Provider-Runde kontrolliert einen Abort aus.
4. Die Aufgabe bleibt pausiert/wiederaufnehmbar (`pending`); die Toolantwort ist in SQLite vorhanden.
5. Ein neuer `runLocalAutonomous`-Aufruf erhält die gespeicherte Toolnachricht und schließt die Aufgabe mit dem erwarteten Ergebnis ab.

Der Test bestanden unter Node 22 mit echtem `better-sqlite3`; kein Test-Provider ging ins Netz. Persistenz, Zwischenresultat, Abbruch und Resume sind damit in diesem Umfang nachgewiesen. Es handelt sich weiterhin um einen begrenzten Lauf pro Prozessstart, nicht um einen permanent im Hintergrund laufenden Daemon.

## 6. Technische Grenzen

`LOCAL_AUTONOMOUS_LIMITS` in `src/local-autonomous.ts` setzt im Code: maximal 8 Tasks pro Ziel, 24 Provideraufrufe, 20.000 Tokens pro Lauf, 15 Minuten Laufzeit, 1.024 Outputtokens je Request, 3 Toolrunden pro Task, 3 Toolcalls je Runde, einen Retry und genau eine parallele Task.

Der lokale Tool-Allowlist in `src/local-mode.ts` bietet ausschließlich `calculate` und `get_local_time`; unbekannte Tools wie `run_shell` werden abgewiesen. Das ist Code-Validierung, nicht allein Prompttext. SIGINT/SIGTERM und Laufzeitlimit verwenden AbortSignal; pausierte Tasks und Audit-/Konversationsereignisse werden in SQLite gespeichert. Selbstmodifikation, Child-Agent-Erzeugung, Wallets, Zahlungen, x402, Conway-Sandboxes und uneingeschränkte Shell-Ausführung sind im neuen Pfad nicht aktiviert.

Der lokale Monats-Guard von `src/local-provider.ts` arbeitet mit Preisen/Usage-Schätzungen und einem Ledger. Er ist eine zusätzliche lokale Schutzschicht, **keine garantierte Kostengrenze des Providers**.

## 7. Node- und SQLite-Testumgebung

Das Projekt nutzt Node 22 in seiner CI; `better-sqlite3@11.10.0` stellt für Windows x64 ein ABI-127-Prebuild bereit. Das vorhandene Binary ließ sich mit Node 22 laden und eine In-Memory-SQLite-Lese-/Schreibprüfung ergab den erwarteten Wert `42`.

| Eigenschaft | Tatsächlicher Wert |
|---|---|
| Test-Node | `v22.23.5` |
| Node ABI | `127` |
| npm | `10.9.9` |
| better-sqlite3 | `11.10.0` |
| SQLite-Binary | erfolgreich geladen |
| Portable Node-Pfad | `...\tmp\node22-portable-20261121\node-v22.23.5-win-x64` |

Node 22 wurde als ZIP aus der offiziellen Node.js-Distribution in einer temporären Verzeichnisinstallation bereitgestellt; die SHA-256-Prüfsumme `4a191082e9706866830379d577d2cc8a50c776fcd9436a8d061b063ed0d9a0e3` wurde gegen die offizielle Prüfsummenliste verifiziert. Der Testprozess bekam diesen Ordner nur vorn im prozesslokalen `PATH`. Keine dauerhafte User- oder Machine-PATH-Änderung wurde vorgenommen. Nach den Tests meldete eine neue PowerShell-Sitzung wieder die Systemstandardversion `v26.13.1`, ABI `147`, unter `C:\Program Files\nodejs\node.exe`. User- und Machine-PATH enthielten den temporären Node-22-Pfad nicht.

Zum temporären Umschalten in einer PowerShell-Sitzung kann der portable Node-Ordner vorübergehend vorangestellt werden:

```powershell
$env:PATH = 'C:\Users\leona\AppData\Local\HeyClicky\Clickys\jobs\automaton-startklar-machen-99c8754df7\tmp\node22-portable-20261121\node-v22.23.5-win-x64;' + $env:PATH
```

Beim Schließen der Sitzung entfällt diese Änderung; eine neue Sitzung verwendet wieder die unveränderte Node-26-Standardumgebung. Es wurden keine Projektabhängigkeiten neu installiert und keine Lockfiles bearbeitet.

## 8. Prüfungen und Testergebnisse

Die fokussierte Suite wurde unter Node `v22.23.5` / ABI 127 mit folgendem Aufruf ausgeführt:

```text
node .\node_modules\vitest\vitest.mjs run src/__tests__/local-mode.test.ts src/__tests__/local-provider.test.ts src/__tests__/local-autonomous.test.ts --reporter=verbose
```

Ergebnis: **11 BESTANDEN, 0 FEHLGESCHLAGEN, 0 BLOCKIERT** (3 Testdateien). Der Mid-task-Resume-Test wurde zusätzlich einzeln ausgeführt und bestand ebenfalls.

| Test | Status |
|---|---|
| Rechenvorrang und Klammern | BESTANDEN |
| Ungültige/ausführbare Eingabe ablehnen | BESTANDEN |
| OPENAI-Env-Präzedenz | BESTANDEN |
| Lokale $5-Ausgabengrenze | BESTANDEN |
| Provider-Endpoint/Modell-Mock | BESTANDEN |
| Unsicheren Remote-Endpunkt ablehnen | BESTANDEN |
| Budgetprüfung schließt sicher | BESTANDEN |
| Mid-task SQLite-Zwischenwert und Resume | BESTANDEN |
| Retry einmalig/begrenzt | BESTANDEN |
| Tool-Allowlist und Runtime-Limits | BESTANDEN |
| Ungültige Run-Argumente ohne Provideraufruf | BESTANDEN |

Zusätzliche Prüfungen:

| Prüfung | Status | Ergebnis |
|---|---|---|
| `better-sqlite3` ABI-127-Lade-/SQL-Smoke-Test | BESTANDEN | Wert `42` gelesen |
| `npm run typecheck` unter Node 22 | BESTANDEN | Exit-Code 0 |
| `npm run build` unter Node 22 | BESTANDEN | Root und CLI kompiliert, Exit-Code 0 |
| `npm run autonomous:local -- --help` | BESTANDEN | korrekter Script-/CLI-Einstieg |
| Gebauter Runtime-Importgraph | BESTANDEN | keine verbotenen Imports |
| Echter OpenRouter-Aufruf | NICHT AUSGEFÜHRT | absichtlich kein Netzwerkaufruf |
| Conway-/Wallet-/Zahlungsaktion | NICHT AUSGEFÜHRT | absichtlich deaktiviert |

## 9. Verbleibende Grenzen und Abschluss

Nicht getestet wurden tatsächliche Erreichbarkeit, Modellverfügbarkeit oder Abrechnung bei OpenRouter; dies erforderte einen echten externen Request und war nicht Teil dieser sicheren Verifikation. Das lokale Budget ist nur geschätzt. Es gibt keinen persistenten Hintergrunddaemon und keine allgemeinen Dateisystem-, Web-, Shell-, Replikations- oder Self-Modification-Rechte im neuen Modus.

Eine frühere Ausführung meldete außerdem eine unbeabsichtigte separate npm-`_npx`-Cache-Auflösung für `node@27.0.0-alpha.0.1.1`. Sie wurde in diesem Schritt nicht benutzt oder entfernt; sie gehört weder zum Projekt noch zum PATH. Dieser Cacheeintrag ändert nicht die verifizierte Node-26-Systemstandardversion.

**Abschlussentscheidung: Phase 1 ist vollständig abgeschlossen** für den definierten lokalen Umfang: autonomer Loop mit Mock-Provider und echter SQLite-Persistenz/Resume bestanden; Provideradapter mit Mock geprüft; Conway-Unabhängigkeit des gebauten Startpfads statisch bestätigt; alle 11 fokussierten Tests, Typecheck und Build bestanden. Es wurde keine Phase 2 begonnen.

**Startbefehl für ein neues Ziel:** `npm run autonomous:local -- --goal "<Ziel>"`  
**Startbefehl zum Fortsetzen:** `npm run autonomous:local -- --resume <goal-id>`  
**Interaktiver Chat:** `npm run start`
