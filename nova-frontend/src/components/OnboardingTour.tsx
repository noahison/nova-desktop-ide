import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { driver, type DriveStep } from "driver.js";
import { apiGet, apiPost } from "@/lib/api";
import "driver.js/dist/driver.css";
import "./OnboardingTour.css";

const COMPLETED_KEY = "nova_tour_completed";
const paths = [null, "/chat", "/settings", "/pulse"] as const;
const steps: DriveStep[] = [
  {
    popover: {
      title: "Willkommen bei NOVA Pulse",
      description: "Entdecke in vier kurzen Schritten den Chat, deine Dokumente, den Hintergrundbetrieb und die KI-Nachrichten. Die Tour verändert keine Einstellungen.",
    },
  },
  {
    element: "#chat-input",
    popover: {
      title: "Chat und Dokumente",
      description: "Schreibe hier deine Nachricht; direkt darüber kannst du Dateien anfügen. Große Dokumente werden lokal in Abschnitte zerlegt und indexiert. Bei einer Anfrage können passende Abschnitte an deinen KI-Anbieter übertragen werden. Sehr große PDFs können viel Speicher benötigen.",
      side: "top",
    },
  },
  {
    element: "#settings-tray",
    popover: {
      title: "Tray und Hintergrundprüfung",
      description: "Beim Schließen bleibt NOVA im System-Tray. Der lesende Hintergrund-Agent ist standardmäßig aus und führt keine Aufgaben aus. Die zusätzliche KI-News-Prüfung ist ebenfalls standardmäßig aus; nach ausdrücklicher Aktivierung können API-Kosten entstehen. Selbstmodifikation bleibt gesperrt.",
      side: "bottom",
    },
  },
  {
    element: "#news-feed-section",
    popover: {
      title: "KI-Nachrichten",
      description: "NOVA nutzt sieben fest hinterlegte Quellen und lässt Schlagzeilen und Teaser durch ein KI-Modell auf KI-Relevanz filtern. Das ist kein Faktencheck oder Ersatz für die Artikel; prüfe Angaben an der Quelle. Anfragen können Kosten verursachen.",
      side: "top",
    },
  },
];

function wasCompleted(): boolean {
  try { return window.localStorage.getItem(COMPLETED_KEY) === "true"; }
  catch { return false; }
}

export default function OnboardingTour() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [step, setStep] = useState<number | null>(null);
  const [saveError, setSaveError] = useState(false);
  const manuallyStarted = useRef(false);
  const helpButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let live = true;
    const cachedCompleted = wasCompleted();
    // The backend uses a fresh local port per launch, so localStorage alone
    // would not survive restarts. SQLite is authoritative; localStorage is a
    // session cache and a fallback if the local backend is unavailable.
    apiGet<{ completed: boolean }>("/onboarding").then((result) => {
      if (typeof result?.completed !== "boolean") throw new Error("Invalid onboarding status");
      if (live && !manuallyStarted.current && !result.completed) setStep(0);
    }).catch(() => {
      if (live && !manuallyStarted.current && !cachedCompleted) setStep(0);
    });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (step === null || (paths[step] && paths[step] !== pathname)) return;
    // Wait for React to commit the route and its target before highlighting it.
    if (steps[step].element && !document.querySelector(steps[step].element as string)) return;
    let disposed = false;
    let transitioning = false;
    const advance = (target: number) => {
      transitioning = true;
      instance.destroy();
      const path = paths[target];
      if (path && path !== pathname) navigate(path);
      setStep(target);
    };
    const complete = () => {
      try { window.localStorage.setItem(COMPLETED_KEY, "true"); } catch { /* SQLite remains the durable store. */ }
      void apiPost<{completed:boolean}>("/onboarding", {completed:true}).then(() => setSaveError(false)).catch(() => setSaveError(true));
      instance.destroy();
    };
    const instance = driver({
      steps,
      animate: false,
      showProgress: true,
      progressText: "{{current}} von {{total}}",
      nextBtnText: "Weiter",
      prevBtnText: "Zurück",
      doneBtnText: "Fertig",
      closeBtnLabel: "Tour schließen",
      popoverClass: "nova-tour-popover",
      stagePadding: 8,
      stageRadius: 12,
      disableActiveInteraction: true,
      allowClose: true,
      onNextClick: () => step === steps.length - 1 ? complete() : advance(step + 1),
      onDoneClick: complete,
      onPrevClick: () => { if (step > 0) advance(step - 1); },
      onDestroyed: () => {
        if (!disposed && !transitioning) {
          setStep(null);
          helpButton.current?.focus();
        }
      },
    });
    instance.drive(step);
    return () => { disposed = true; instance.destroy(); };
  }, [step, pathname, navigate]);

  return <div><button ref={helpButton} type="button" onClick={() => { manuallyStarted.current = true; setStep(0); }} aria-label="Einführungstour starten" title="Einführungstour starten" className="rounded-md border border-line bg-panel px-3 py-1.5 text-[13px] text-ink-2 transition-colors hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber">Hilfe &amp; Tour</button>{saveError && <span role="status" className="ml-2 text-xs text-err">Tour-Status nicht dauerhaft gespeichert</span>}</div>;
}
