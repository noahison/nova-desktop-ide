import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { driver, type DriveStep } from "driver.js";
import { apiGet, apiPost } from "@/lib/api";
import i18n from "@/lib/i18n";
import { useMode } from "@/lib/mode";
import "driver.js/dist/driver.css";
import "./OnboardingTour.css";

type TourKind = "standard" | "pro";
type TourStep = { path?: string; target?: string; title: string; description: string; side?: "top" | "bottom" | "left" | "right" };

function step(title: string, description: string, extra: Omit<TourStep, "title" | "description"> = {}): TourStep {
  return { ...extra, title: i18n.t(`tour.steps.${title}`), description: i18n.t(`tour.steps.${description}`) };
}

function stepsFor(kind: TourKind): TourStep[] {
  if (kind === "standard") return [
    step("welcomeTitle", "welcomeBody", { target: "#tour-mode", side: "right" }),
    step("workspaceTitle", "workspaceBody", { target: "#tour-mode", side: "right" }),
    step("askTitle", "askBody", { path: "/chat", target: "#chat-input", side: "top" }),
    step("docsTitle", "docsBody", { path: "/chat", target: "#chat-upload", side: "top" }),
    step("newsTitle", "newsBody", { path: "/pulse", target: "#news-feed-section", side: "top" }),
    step("trayTitle", "trayBody", { path: "/settings", target: "#settings-tray", side: "bottom" }),
    step("costTitle", "costBody", { path: "/settings", target: "#tour-provider", side: "top" }),
    step("moreTitle", "moreBody", { target: "#tour-mode", side: "right" }),
    step("againTitle", "againBody", { target: "#tour-help", side: "bottom" }),
  ];
  return [
    step("proWelcomeTitle", "proWelcomeBody", { target: "#tour-mode", side: "right" }),
    step("agentsTitle", "agentsBody", { path: "/assistants", target: "#tour-agent-editor" }),
    step("pickTitle", "pickBody", { path: "/chat", target: "#chat-agent" }),
    step("flowsTitle", "flowsBody", { path: "/automation", target: "[data-testid='automation-canvas']" }),
    step("backgroundTitle", "backgroundBody", { path: "/settings", target: "#settings-tray" }),
    step("feedTitle", "feedBody", { path: "/pulse", target: "#news-feed-section" }),
    step("providerTitle", "providerBody", { path: "/settings", target: "#tour-provider" }),
    step("pricingTitle", "pricingBody", { path: "/settings", target: "#tour-pricing" }),
    step("reopenTitle", "reopenBody", { target: "#tour-help", side: "bottom" }),
  ];
}

const keyFor = (kind: TourKind) => kind === "pro" ? "pro_tour_completed" : "nova_tour_completed";
const endpointFor = (kind: TourKind) => kind === "pro" ? "/onboarding/pro" : "/onboarding";
function cached(kind: TourKind) { try { return window.localStorage.getItem(keyFor(kind)) === "true"; } catch { return false; } }
function driverProgress() { return i18n.t("tour.progress").replace("%c", "{{current}}").replace("%t", "{{total}}"); }

export default function OnboardingTour({ hidden = false }: { hidden?: boolean }) {
  const { t, i18n: instance } = useTranslation();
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
  const startTour = useRef<(kind: TourKind) => void>(() => {});
  useEffect(() => {
    const onTour = (event: Event) => {
      const kind = (event as CustomEvent<TourKind>).detail;
      if (kind === "standard" || kind === "pro") startTour.current(kind);
    };
    window.addEventListener("nova-start-tour", onTour);
    return () => window.removeEventListener("nova-start-tour", onTour);
  }, []);
  useEffect(() => {
    let alive = true;
    const read = async (kind: TourKind) => {
      try { const r = await apiGet<{completed:boolean}>(endpointFor(kind)); if (typeof r.completed !== "boolean") throw new Error(i18n.t("tour.invalid")); return r.completed; }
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
    const steps = stepsFor(tour.kind);
    const {kind,index} = tour, current = steps[index];
    if (!current) return;
    if (current.path && current.path !== pathname) { navigate(current.path); return; }
    let disposed = false, transitioning = false, driverInstance: ReturnType<typeof driver> | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const advance = (target: number) => {
      transitioning = true; driverInstance?.destroy(); setNotice("");
      setTour({kind,index:target});
    };
    const complete = () => {
      try { window.localStorage.setItem(keyFor(kind), "true"); } catch { /* SQLite remains authoritative. */ }
      setStatus(s => s ? {...s,[kind]:true} : s);
      void apiPost<{completed:boolean}>(endpointFor(kind), {completed:true}).catch(() => setNotice(i18n.t("tour.saveFailed")));
      driverInstance?.destroy();
    };
    const start = (tries = 0) => {
      if (disposed) return;
      const element = current.target ? document.querySelector<HTMLElement>(current.target) : null;
      if (current.target && !element) {
        if (tries < 20) { timer = setTimeout(() => start(tries + 1), 100); return; }
        setNotice(i18n.t("tour.missing")); setTour(null); return;
      }
      if (element) element.scrollIntoView?.({ behavior: "smooth", block: "center", inline: "nearest" });
      timer = setTimeout(() => {
        if (disposed) return;
        const driveSteps: DriveStep[] = steps.map(s => ({ element:s.target, popover:{ title:s.title, description:s.description, side:s.side } }));
        driverInstance = driver({steps: driveSteps, animate:true, showProgress:true, progressText: driverProgress(), nextBtnText: i18n.t("tour.next"), prevBtnText: i18n.t("tour.back"), doneBtnText: i18n.t("tour.done"), closeBtnLabel: i18n.t("tour.close"), popoverClass:"nova-tour-popover", stagePadding:8, stageRadius:12, disableActiveInteraction:true, allowClose:true,
          onNextClick:() => index === driveSteps.length - 1 ? complete() : advance(index + 1), onDoneClick:complete,
          onPrevClick:() => { if (index > 0) advance(index - 1); },
          onDestroyed:() => { if (!disposed && !transitioning) { setTour(null); helpButton.current?.focus(); } },
        });
        driverInstance.drive(index);
      }, element ? 300 : 0);
    };
    timer = setTimeout(() => start(), current.path ? 300 : 0);
    return () => { disposed = true; clearTimeout(timer); driverInstance?.destroy(); };
  }, [tour, pathname, navigate, instance.language]);
  function start(kind: TourKind) { manual.current = true; setMenu(false); setNotice(""); setTour({kind,index:0}); }
  startTour.current = start;
  return <div id="tour-help" className={hidden ? "sr-only" : "relative"}><button ref={helpButton} type="button" onClick={() => setMenu(v => !v)} aria-expanded={menu} className="rounded-sm border border-line bg-transparent px-2 py-1 text-[12px] text-ink-2 transition-colors hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky">{t("tour.help")}</button>{menu && <div className="absolute right-0 top-full z-50 mt-2 w-52 border border-line bg-panel p-1"><button type="button" className="block w-full rounded-sm p-2 text-left text-[13px] hover:bg-raised" onClick={() => start("standard")}>{t("tour.standard")}</button>{isPro && <button type="button" className="block w-full rounded-sm p-2 text-left text-[13px] hover:bg-raised" onClick={() => start("pro")}>{t("tour.pro")}</button>}</div>}{notice && <span role="status" className="ml-2 text-xs text-err">{notice}</span>}</div>;
}
