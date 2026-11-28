import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ModeProvider, useMode } from "@/lib/mode";
import OnboardingTour from "./OnboardingTour";
import { apiGet, apiPost } from "@/lib/api";
vi.mock("@/lib/api", () => ({ apiGet: vi.fn(), apiPost: vi.fn() }));
function ToggleMode() { const {setMode} = useMode(); return <button onClick={() => setMode("pro")}>Pro einschalten</button>; }
function Harness() { return <MemoryRouter><ModeProvider><div id="tour-mode"><ToggleMode/></div><OnboardingTour/><Routes>
  <Route path="/" element={<div>Übersicht</div>}/>
  <Route path="/chat" element={<><div id="chat-upload">Datei</div><div id="chat-input">Chat</div><div id="chat-agent">Assistent wählen</div></>}/>
  <Route path="/settings" element={<><div id="settings-tray">Hintergrund</div><div id="tour-provider">Anbieter</div><div id="tour-pricing">Preise</div></>}/>
  <Route path="/pulse" element={<div id="news-feed-section">Feed</div>}/>
  <Route path="/assistants" element={<div id="tour-agent-editor">Agent</div>}/>
  <Route path="/orchestrator" element={<div id="tour-orchestrator">Agenten</div>}/>
  <Route path="/automation" element={<div data-testid="automation-canvas">Ablauf</div>}/>
</Routes></ModeProvider></MemoryRouter>; }
function next() { const b = document.querySelector<HTMLButtonElement>(".driver-popover-next-btn"); if (!b) throw new Error("Weiter fehlt"); fireEvent.click(b); }
async function title(s: string) { return screen.findByText(s, {selector:".driver-popover-title"}, {timeout:2500}); }
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiGet).mockImplementation(async (url) => url === "/mode" ? {mode:"simple"} : {completed:false});
  vi.mocked(apiPost).mockImplementation(async (url) => url === "/mode" ? {mode:"pro"} : {completed:true});
  const values = new Map<string,string>();
  Object.defineProperty(window,"localStorage",{configurable:true,value:{getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>values.set(k,v),clear:()=>values.clear()}});
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {cleanup();vi.restoreAllMocks();window.localStorage.clear();});
describe("NOVA Touren", () => {
  it("führt durch alle Standardziele, scrollt und speichert nur nach Abschluss", async () => {
    render(<Harness/>); await title("Willkommen bei NOVA Pulse");
    for (const [name, selector] of [["Dein Arbeitsbereich","#tour-mode"],["Fragen und Aufgaben","#chat-input"],["Dokumente verstehen","#chat-upload"],["KI-Nachrichten entdecken","#news-feed-section"],["Im Hintergrund","#settings-tray"],["KI-Verbindung und Kosten","#tour-provider"],["Mehr Möglichkeiten mit Pro","#tour-mode"],["Tour jederzeit wiederholen","#tour-help"]]) {
      next(); await title(name); expect(document.querySelector(`${selector}.driver-active-element`)).not.toBeNull();
      if (name === "Mehr Möglichkeiten mit Pro") expect(document.querySelector(".driver-popover-description")?.textContent).toMatch(/Routine automatisch bauen/);
    }
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalled();
    expect(window.localStorage.getItem("nova_tour_completed")).toBeNull(); next();
    await waitFor(() => expect(apiPost).toHaveBeenCalledWith("/onboarding",{completed:true}));
    expect(window.localStorage.getItem("nova_tour_completed")).toBe("true");
    fireEvent.click(screen.getByRole("button",{name:"Hilfe & Tour"})); fireEvent.click(screen.getByText("Standard-Tour starten")); await title("Willkommen bei NOVA Pulse");
  }, 20000);
  it("startet Pro beim Wechsel und speichert eigenen Abschluss", async () => {
    vi.mocked(apiGet).mockImplementation(async url => url === "/mode" ? {mode:"simple"} : {completed:url === "/onboarding"});
    render(<Harness/>); await waitFor(() => expect(apiGet).toHaveBeenCalledWith("/onboarding/pro"));
    fireEvent.click(screen.getByText("Pro einschalten")); await title("Willkommen bei NOVA Pro");
    for (const name of ["Assistenten konfigurieren","Assistent im Chat wählen","Abläufe gestalten","Hintergrund-Agent","KI-Prüfung im Hintergrund","Anbieter und Modell","Preise und Budget","Pro-Tour erneut öffnen"]) {
      next(); await title(name);
      if (name === "Abläufe gestalten") expect(document.querySelector(".driver-popover-description")?.textContent).toMatch(/Routine automatisch bauen/);
    }
    next(); await waitFor(() => expect(apiPost).toHaveBeenCalledWith("/onboarding/pro",{completed:true}));
    expect(window.localStorage.getItem("pro_tour_completed")).toBe("true");
    fireEvent.click(screen.getByRole("button",{name:"Hilfe & Tour"})); fireEvent.click(screen.getByText("Pro-Tour starten")); await title("Willkommen bei NOVA Pro");
  }, 20000);
  it("speichert einen Abbruch nicht als Abschluss", async () => {
    render(<Harness/>); await title("Willkommen bei NOVA Pulse");
    fireEvent.click(document.querySelector<HTMLButtonElement>(".driver-popover-close-btn")!);
    await waitFor(()=>expect(document.body.classList.contains("driver-active")).toBe(false));
    expect(window.localStorage.getItem("nova_tour_completed")).toBeNull();
    expect(apiPost).not.toHaveBeenCalledWith("/onboarding",{completed:true});
  });
  it("nutzt den lokalen Cache, wenn die API nicht erreichbar ist", async () => {
    vi.mocked(apiGet).mockImplementation(async url => {if(url === "/mode")return {mode:"simple"}; throw new Error("offline");});
    window.localStorage.setItem("nova_tour_completed","true"); render(<Harness/>);
    await waitFor(()=>expect(apiGet).toHaveBeenCalledWith("/onboarding"));
    expect(screen.queryByText("Willkommen bei NOVA Pulse")).toBeNull();
  });
});
