import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { driver, type DriveStep } from "driver.js";
import { apiGet, apiPost } from "@/lib/api";
import { useMode } from "@/lib/mode";
import "driver.js/dist/driver.css";
import "./OnboardingTour.css";

type TourKind = "standard" | "pro";
type TourStep = { path?: string; target?: string; title: string; description: string; side?: "top" | "bottom" | "left" | "right" };
const tours: Record<TourKind, TourStep[]> = {
  standard: [
    { target: "#tour-mode", side: "right", title: "Willkommen bei NOVA Pulse", description: "NOVA ist dein persönlicher KI-Assistent auf dem PC. Stelle Fragen, werte Dokumente aus und entdecke relevante KI-Nachrichten. Auf Wunsch prüft NOVA auch im Hintergrund den lokalen Status." },
    { target: "#tour-mode", title: "Dein Arbeitsbereich", description: "Links findest du die Bereiche von NOVA. Wähle einen Bereich aus, um ihn zu öffnen. Ist die Leiste eingeklappt, kannst du sie oben links erweitern.", side: "right" },
    { path: "/chat", target: "#chat-input", title: "Fragen und Aufgaben", description: "Schreibe hier deine Frage oder bitte NOVA zum Beispiel, einen Text zu entwerfen. Für Antworten wird deine Anfrage an deinen eingerichteten KI-Anbieter gesendet.", side: "top" },
    { path: "/chat", target: "#chat-upload", title: "Dokumente verstehen", description: "Füge eine Datei oder ein PDF hinzu und stelle gezielte Fragen dazu. NOVA bereitet größere Dokumente lokal vor und übermittelt passende Ausschnitte an den Anbieter. Sehr große PDFs können viel Arbeitsspeicher benötigen; gescannte Seiten werden nicht automatisch erkannt.", side: "top" },
    { path: "/pulse", target: "#news-feed-section", title: "KI-Nachrichten entdecken", description: "NOVA prüft Meldungen aus sieben hinterlegten Quellen, darunter EU-Kommission, Fraunhofer, tagesschau, heise, Golem, MIT Technology Review und arXiv. Ein KI-Modell filtert Titel und Kurztexte nach Relevanz; das ist kein Faktencheck. Prüfe Einzelheiten an der Quelle.", side: "top" },
    { path: "/settings", target: "#settings-tray", title: "Im Hintergrund", description: "Schließt du das Fenster, bleibt NOVA im Infobereich von Windows erreichbar. Der Hintergrund-Agent ist zunächst aus und prüft nach dem Einschalten nur lokalen Status. Die zusätzliche KI-News-Prüfung läuft nur, wenn du sie in Pulse ebenfalls aktivierst; dabei können Kosten entstehen.", side: "bottom" },
    { path: "/settings", target: "#tour-provider", title: "KI-Verbindung und Kosten", description: "Hier richtest du deine KI-Verbindung ein. KI-Anfragen können Guthaben beim Anbieter verbrauchen; auch Hintergrundprüfungen mit KI können Kosten verursachen. Im Pro-Modus findest du zusätzliche Preis- und Budgetoptionen.", side: "top" },
    { target: "#tour-mode", title: "Mehr Möglichkeiten mit Pro", description: "In der ausgeklappten Seitenleiste kannst du jederzeit zwischen Simple und Pro wechseln. Deine Daten bleiben erhalten. Beim ersten Wechsel erklärt eine eigene Tour die erweiterten Bereiche.", side: "right" },
    { target: "#tour-help", title: "Tour jederzeit wiederholen", description: "Über Hilfe & Tour kannst du diesen Rundgang jederzeit erneut starten. Im Pro-Modus findest du dort auch die Pro-Tour.", side: "bottom" },
  ],
  pro: [
    { target: "#tour-mode", side: "right", title: "Willkommen bei NOVA Pro", description: "Hier findest du zusätzliche Einstellungen und Werkzeuge. Dieser Rundgang zeigt, was heute funktioniert und welche Funktionen noch nicht verfügbar sind." },
    { path: "/assistants", target: "#tour-agent-editor", title: "Assistenten konfigurieren", description: "Lege Assistenten mit Namen, Aufgabe, Modell und eigenen Anweisungen an. Zugeordnete Skills werden dadurch nicht automatisch aktiviert." },
    { path: "/orchestrator", target: "#tour-orchestrator", title: "Agenten-Steuerung", description: "Der autonome Mehragenten-Betrieb ist derzeit nicht verbunden. Gespeicherte Assistenten kannst du im Chat auswählen; hier werden keine Agenten automatisch gestartet." },
    { path: "/automation", target: "[data-testid='automation-canvas']", title: "Abläufe gestalten", description: "Ordne Bausteine zu einem Ablauf an und starte ihn selbst. Zeitgesteuerte Starts sind hier derzeit nicht verfügbar; KI-Schritte können Kosten verursachen." },
    { path: "/settings", target: "#settings-tray", title: "Hintergrund-Agent", description: "Hier kannst du die lesende Statusprüfung ein- oder ausschalten und das aktuelle Prüfintervall sehen. Das Intervall ist derzeit nicht einstellbar; der Agent führt keine Aufgaben aus." },
    { path: "/pulse", target: "#news-feed-section", title: "KI-Prüfung im Hintergrund", description: "Diese zusätzliche Prüfung ist standardmäßig aus. Erst wenn sie hier und der Hintergrund-Agent eingeschaltet sind, können regelmäßig KI-Anfragen entstehen. Das lokale Budget gilt." },
    { path: "/settings", target: "#tour-provider", title: "Anbieter, Modell und Budget", description: "Wähle deinen Anbieter und dein Modell und trage bei Bedarf Preise und Tageslimit ein. Budgets und Preise sind lokale Schätzungen und keine garantierten Anbieterlimits." },
    { path: "/settings", target: "#tour-self-mod", title: "Schutz des Programms", description: "Die automatische Veränderung des Programms ist derzeit nicht verfügbar. Die nötige sichere Ausführungsumgebung und ein verbindliches Limit pro Anfrage fehlen noch." },
    { target: "#tour-help", title: "Pro-Tour erneut öffnen", description: "Über Hilfe & Tour kannst du diesen Rundgang jederzeit wiederholen. Keine Einstellung wird durch die Tour geändert.", side: "bottom" },
  ],
};
const keyFor = (kind: TourKind) => kind === "pro" ? "pro_tour_completed" : "nova_tour_completed";
const endpointFor = (kind: TourKind) => kind === "pro" ? "/onboarding/pro" : "/onboarding";
function cached(kind: TourKind) { try { return window.localStorage.getItem(keyFor(kind)) === "true"; } catch { return false; } }

export default function OnboardingTour() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { isPro, loading } = useMode();
  const [tour, setTour] = useState<{kind:TourKind; index:number} | null>(null);
  const [status, setStatus] = useState<Record<TourKind, boolean> | null>(null);
  const [menu, setMenu] = useState(false);
  const [notice, setNotice] = useState("");
  const [proDismissed, setProDismissed] = useState(false);
  const manual = useRef(false);
  const helpButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let alive = true;
    const read = async (kind: TourKind) => {
      try { const r = await apiGet<{completed:boolean}>(endpointFor(kind)); if (typeof r.completed !== "boolean") throw new Error("Ungültiger Status"); return r.completed; }
      catch { return cached(kind); }
    };
    void Promise.all([read("standard"), read("pro")]).then(([standard, pro]) => {
      if (!alive) return;
      setStatus({standard, pro});
      if (!standard && !manual.current) setTour({kind:"standard",index:0});
    });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!loading && isPro && status && !status.pro && !tour && !proDismissed) {
      setProDismissed(true); setTour({kind:"pro", index:0});
    }
  }, [loading, isPro, status, tour, proDismissed]);
  useEffect(() => { if (!isPro && tour?.kind === "pro") setTour(null); }, [isPro, tour]);

  useEffect(() => {
    if (!tour) return;
    const {kind,index} = tour, current = tours[kind][index];
    if (current.path && current.path !== pathname) { navigate(current.path); return; }
    let disposed = false, transitioning = false, instance: ReturnType<typeof driver> | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const advance = (target: number) => {
      transitioning = true; instance?.destroy(); setNotice("");
      setTour({kind,index:target});
    };
    const complete = () => {
      try { window.localStorage.setItem(keyFor(kind), "true"); } catch { /* SQLite remains authoritative. */ }
      setStatus(s => s ? {...s,[kind]:true} : s);
      void apiPost<{completed:boolean}>(endpointFor(kind), {completed:true}).catch(() => setNotice("Tour-Status konnte nicht dauerhaft gespeichert werden."));
      instance?.destroy();
    };
    const start = (tries = 0) => {
      if (disposed) return;
      const element = current.target ? document.querySelector<HTMLElement>(current.target) : null;
      if (current.target && !element) {
        if (tries < 20) { timer = setTimeout(() => start(tries + 1), 100); return; }
        setNotice("Dieser Bereich ist gerade nicht verfügbar. Starte die Tour später erneut."); setTour(null); return;
      }
      if (element) element.scrollIntoView?.({ behavior: "smooth", block: "center", inline: "nearest" });
      timer = setTimeout(() => {
        if (disposed) return;
        const steps: DriveStep[] = tours[kind].map(s => ({ element:s.target, popover:{ title:s.title, description:s.description, side:s.side } }));
        instance = driver({steps, animate:true, showProgress:true, progressText:"{{current}} von {{total}}", nextBtnText:"Weiter", prevBtnText:"Zurück", doneBtnText:"Fertig", closeBtnLabel:"Tour schließen", popoverClass:"nova-tour-popover", stagePadding:8, stageRadius:12, disableActiveInteraction:true, allowClose:true,
          onNextClick:() => index === steps.length - 1 ? complete() : advance(index + 1), onDoneClick:complete,
          onPrevClick:() => { if (index > 0) advance(index - 1); },
          onDestroyed:() => { if (!disposed && !transitioning) { setTour(null); helpButton.current?.focus(); } },
        });
        instance.drive(index);
      }, element ? 300 : 0);
    };
    // Allow the new route to visibly settle before scrolling and spotlighting.
    timer = setTimeout(() => start(), current.path ? 300 : 0);
    return () => { disposed = true; clearTimeout(timer); instance?.destroy(); };
  }, [tour, pathname, navigate]);
  function start(kind: TourKind) { manual.current = true; setMenu(false); setNotice(""); setTour({kind,index:0}); }
  return <div id="tour-help" className="relative"><button ref={helpButton} type="button" onClick={() => setMenu(v => !v)} aria-expanded={menu} className="rounded-md border border-line bg-panel px-3 py-1.5 text-[13px] text-ink-2 transition-colors hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber">Hilfe &amp; Tour</button>{menu && <div className="absolute right-0 top-full z-50 mt-2 w-52 rounded-lg border border-line bg-panel p-2 shadow-xl"><button type="button" className="block w-full rounded p-2 text-left text-sm hover:bg-raised" onClick={() => start("standard")}>Standard-Tour starten</button>{isPro && <button type="button" className="block w-full rounded p-2 text-left text-sm hover:bg-raised" onClick={() => start("pro")}>Pro-Tour starten</button>}</div>}{notice && <span role="status" className="ml-2 text-xs text-err">{notice}</span>}</div>;
}
