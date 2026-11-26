# Phase 3 – Web-Recherche und Ledger

Stand: 21. November 2026  
Projekt: `C:\Users\leona\automaton`

## Ergebnis

**Phase 3 ist hiermit offiziell vollständig abgeschlossen.** Die Phase-3-Implementierung, der lokale Testlauf, Typecheck und Build wurden erfolgreich verifiziert. Alle neuen Web-Tests verwenden ausschließlich gemockte HTTP-/DNS-Abhängigkeiten; es wurden keine echten OpenRouter-, Conway-, Wallet- oder Zahlungsaufrufe ausgelöst.

## Dateien

Phase-3-Module und Integration:

- `src/local-web.ts` – begrenztes GET-Werkzeug mit SSRF-Schutz und HTML-Textaufbereitung.
- `src/local-economy.ts` – SQLite-Projekt-, Artefakt- und Ledger-Funktionen.
- `src/local-economy-cli.ts` – manuelle lokale Buchhaltungsbefehle.
- `src/local-autonomous.ts` – Integration der Web-, Workspace- und Economy-Werkzeuge in den lokalen Agentenloop sowie passende Planungs- und Aufgabenvorgaben.
- `src/autonomous-local-cli.ts` – CLI-Einstieg für den lokalen autonomen Modus.
- `package.json` – lokale Test- und Startbefehle, einschließlich `test:local` und `economy:cli`.

Tests:

- `src/__tests__/local-web.test.ts` – 27 Tests; SSRF-, Redirect-, Protokoll-, Größenlimit- und HTML-Extraktionstests mit Mocks.
- `src/__tests__/local-economy.test.ts` – 10 neue Tests für SQLite-Persistenz, Status, Ledger-Summen, Gewinnberechnung, Artefaktpfade und Tool-Berechtigungen.

Die geschützten Phase-1/2-Kernmodule wurden während dieser abschließenden Verifikation nicht geändert.

## Web-Sicherheit

`web_get` erlaubt nur HTTP/HTTPS-GET und setzt einen User-Agent, ein 12-Sekunden-Timeout, höchstens 512 KiB Antwortdaten, höchstens 24.000 Textzeichen sowie maximal drei Redirects. DNS-Antworten werden geprüft und die Anfrage an eine geprüfte Adresse gebunden. Lokale, private, Loopback-, Link-Local- und reservierte Adressen, unsichere Protokolle, Zugangsdaten in URLs und unsichere Redirects werden abgelehnt. HTML wird auf lesbaren Text reduziert; Skript-, Stil-, Navigations- und ähnliche Bereiche werden entfernt.

Die gemockten Tests decken unter anderem `localhost`, `127.0.0.1`, `0.0.0.0`, RFC1918-Netze, `169.254.0.0/16`, IPv6-Loopback/ULA/Link-Local, DNS-Antworten mit privaten Adressen, Redirects zu Loopback sowie `file:`, `ftp:` und `gopher:` ab. Die Tests erzeugen keine externen HTTP-Anfragen.

## Projekt-Ledger

SQLite speichert Projekte mit den Statuswerten `idea`, `in_progress`, `ready_for_review` und `published`, Workspace-Artefaktpfade sowie Ledger-Einträge in USD-Mikroeinheiten. `revenue`, `api_cost` und `other_cost` werden pro Projekt und gesamt aggregiert; Nettogewinn ist Einnahmen minus Gesamtkosten. Der autonome Agent darf Ledger-Salden lesen, aber keine Einnahmen verbuchen oder ein Projekt veröffentlichen. Einnahmen nach externer Bestätigung werden manuell erfasst; der CLI-Befehl führt selbst keine Transaktion aus:

```text
npm run economy:cli -- record --project <PROJECT_ID> --type revenue --amount <USD> --note "Extern bestätigter Zahlungseingang"
```

## Verifikation

Node 22.23.5 (ABI 127), npm 10.9.9 wurde über eine temporäre, nur für den jeweiligen Prozess gesetzte `PATH`-Vorrangstellung verwendet. Danach wurde Node 26.13.1 (ABI 147) als unveränderte Standardumgebung bestätigt; die globale PATH-Konfiguration wurde nicht geändert.

| Prüfung | Status | Ergebnis |
|---|---|---|
| `npm run test:local` | BESTANDEN | 286/286 Tests, 11 Suites, 5,05 s |
| Neue Web- und Economy-Suites | BESTANDEN | 37/37 Tests |
| `npm run typecheck` | BESTANDEN | Exitcode 0 |
| `npm run build` | BESTANDEN | Exitcode 0; Root und CLI |
| Externe Dienste | NICHT AUSGEFÜHRT | Keine Live-Aufrufe |

Die 11 lokalen Suites umfassen `command-injection` (102), `tools-security` (71), `skills-hardening` (30), `path-protection` (26), `local-web` (27), `local-economy` (10), `local-worker-harness` (5), `local-autonomous` (4), `local-filesystem` (4), `local-mode` (4) und `local-provider` (3). Der Lauf endete ohne Timeout. Es wurde das festgelegte lokale Testprofil ausgeführt, nicht die gesamte historische Repository-Suite mit alten Remote-/Conway-Tests.

## Start und Beispiel

Exakter Startbefehl für eine lokale digitale Produktaufgabe (Beispiel; in dieser Verifikation nicht ausgeführt):

```text
npm run autonomous:local -- --goal "Recherchiere ein Thema, erstelle ein digitales Produkt im Workspace, verknüpfe das Artefakt mit einem Projekt und schließe mit ready_for_review ab."
```

Der autonome Aufruf benötigt die lokale OpenAI-kompatible Provider-Konfiguration. Er wurde hier nicht gestartet, um keine echten Provider-Aufrufe oder Kosten auszulösen. Gespeicherte Ziele können mit `npm run autonomous:local -- --resume <GOAL_ID>` fortgesetzt werden.

**Abschlussentscheidung: Phase 3 ist hiermit offiziell vollständig abgeschlossen.**
