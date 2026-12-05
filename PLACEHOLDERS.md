# Offene Platzhalter, Stubs und TODOs

Stand nach der Umsetzung am 4. Dezember 2026. Die zuvor offenen Einträge sind implementiert.

## Umgesetzt

| Bereich | Verhalten |
| --- | --- |
| Colony-Nachrichten | Handler starten Aufgaben (`pending`/`assigned` → `running`), schreiben Ergebnisse in den Task-Graph, speichern Status und `credit_balance`, legen Wissen ab, beantworten Peer-Anfragen, setzen Shutdown auf `stopped` und wecken den Agenten. Ressourcenanfragen bis 25 000 Cent werden über `fundChild` überwiesen, wenn der Aufrufer das übergibt (Agent-Loop und Heartbeat). |
| Consensus-Review | Strukturelle Prüfung (leere Tasks, ungültige Abhängigkeiten, Kosten, Timeout). Mit übergebenem Kritiker zusätzlich ein Modellaufruf in `consensusCriticRole`, begrenzt durch `reviewTimeoutMs`. Ablehnung ist möglich. Der Orchestrator bleibt standardmäßig im Modus `auto`; `config.planApprovalMode: "consensus"` schaltet den Inferenz-Kritiker zu. |
| Kind-Guthaben | Die NOVA-Client-API hat weiterhin nur `getCreditsBalance()` für den Aufrufer. Gemeldete `credit_balance`-Felder aus `status_report` haben Vorrang vor `funded_amount_cents`. |
| Diktat | PCM-Raten aus der erlaubten Menge werden im Backend auf 16 kHz gebracht. Linux-Einfügen versucht nacheinander `xdotool`, `wtype` und `ydotool`. |
| Demo-Daten | `nova-frontend/src/lib/demo.ts`, der In-Memory-Meilensteinspeicher und `useSimLoad` sind entfernt. Die Konfetti-Schicht bleibt über `celebrate` / `onCelebrate`. |

`npm run typecheck` und `npm test` (1936 Tests) sowie der Frontend-Typecheck und die Frontend-Tests (104) sind danach durchgelaufen.
