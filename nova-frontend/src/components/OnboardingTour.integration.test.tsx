import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HashRouter } from "react-router-dom";
import App from "../App";
function reply(value: unknown) { return new Response(JSON.stringify(value), {status:200, headers:{"content-type":"application/json"}}); }
function next() { const b=document.querySelector<HTMLButtonElement>(".driver-popover-next-btn"); if(!b)throw new Error("Weiter fehlt"); fireEvent.click(b); }
async function title(s:string) {return screen.findByText(s,{selector:".driver-popover-title"},{timeout:2500});}
beforeEach(() => {const values=new Map<string,string>();Object.defineProperty(window,"localStorage",{configurable:true,value:{getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>values.set(k,v),clear:()=>values.clear()}});HTMLElement.prototype.scrollIntoView=vi.fn();});
afterEach(() => {cleanup();vi.unstubAllGlobals();vi.restoreAllMocks();window.location.hash="";});
describe("Tour im NOVA-Hauptlayout", () => {
 it("öffnet reale Ziele, ohne KI-Anfrage oder Einstellungsänderung",async () => {
  const fetcher=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{const url=String(input),route=url.slice(url.indexOf("/api")+4);
   if(route==="/onboarding"||route==="/onboarding/pro")return reply({completed:init?.method==="POST"});
   if(route==="/mode")return reply({mode:"simple"}); if(route==="/sidebar")return reply({navigation:false,chat:false});
   if(route==="/background")return reply({active:false,intervalMs:600000,lastError:null});
   if(route==="/pulse/news")return reply({items:[],status:{enabled:false,lastAttempt:null,lastError:null,busy:false,intervalMs:3600000}});
   if(route==="/config")return reply({hasApiKey:false,secureStorageAvailable:true,model:"openrouter/free",baseURL:"https://openrouter.ai/api/v1"});
   if(route==="/status")return reply({agent:"stopped",heartbeat:"stopped",monthlyEstimatedUsd:0,monthlyLimitUsd:5,dailyEstimatedUsd:0});
   if(route==="/workflows/schedule")return reply({dailyLimit:10,todayCount:0,schedules:[]});return reply([]);
  });vi.stubGlobal("fetch",fetcher);render(<HashRouter><App/></HashRouter>);
  await title("Willkommen bei NOVA Pulse");
  for(const [name,selector] of [["Dein Arbeitsbereich","#tour-mode"],["Fragen und Aufgaben","#chat-input"],["Dokumente verstehen","#chat-upload"],["KI-Nachrichten entdecken","#news-feed-section"],["Im Hintergrund","#settings-tray"],["KI-Verbindung und Kosten","#tour-provider"],["Mehr Möglichkeiten mit Pro","#tour-mode"],["Tour jederzeit wiederholen","#tour-help"]]) {next();await title(name);expect(document.querySelector(`${selector}.driver-active-element`)).not.toBeNull();if(name==="Mehr Möglichkeiten mit Pro")expect(document.querySelector(".driver-popover-description")?.textContent).toMatch(/Routine automatisch bauen/);}
  next();await waitFor(()=>expect(fetcher.mock.calls.some(([u,i])=>String(u).endsWith("/api/onboarding")&&i?.method==="POST")).toBe(true));
  expect(fetcher.mock.calls.filter(([,i])=>i?.method&&i.method!=="GET").map(([u])=>String(u).split("/api")[1])).toEqual(["/onboarding"]);
 },20000);
 it("führt auch im echten Pro-Layout durch alle verfügbaren Ziele",async () => {
  let mode="simple";
  const fetcher=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{const url=String(input),route=url.slice(url.indexOf("/api")+4);
   if(route==="/onboarding")return reply({completed:true});
   if(route==="/onboarding/pro")return reply({completed:init?.method==="POST"});
   if(route==="/mode"){if(init?.method==="POST")mode="pro";return reply({mode});}
   if(route==="/sidebar")return reply({navigation:false,chat:false});
   if(route==="/background")return reply({active:false,intervalMs:600000,lastError:null});
   if(route==="/pulse/news")return reply({items:[],status:{enabled:false,lastAttempt:null,lastError:null,busy:false,intervalMs:3600000}});
   if(route==="/config")return reply({hasApiKey:false,secureStorageAvailable:true,model:"openrouter/free",baseURL:"https://openrouter.ai/api/v1"});
   if(route==="/status")return reply({agent:"stopped",heartbeat:"stopped",monthlyEstimatedUsd:0,monthlyLimitUsd:5,dailyEstimatedUsd:0});
   if(route==="/workflows/schedule")return reply({dailyLimit:10,todayCount:0,schedules:[]});return reply([]);
  });vi.stubGlobal("fetch",fetcher);render(<HashRouter><App/></HashRouter>);
  await waitFor(()=>expect((screen.getByTestId("mode-toggle-pro") as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByTestId("mode-toggle-pro"));await title("Willkommen bei NOVA Pro");
  for(const [name,selector] of [["Assistenten konfigurieren","#tour-agent-editor"],["Assistent im Chat wählen","#chat-agent"],["Abläufe gestalten","[data-testid='automation-canvas']"],["Hintergrund-Agent","#settings-tray"],["KI-Prüfung im Hintergrund","#news-feed-section"],["Anbieter und Modell","#tour-provider"],["Preise und Budget","#tour-pricing"],["Pro-Tour erneut öffnen","#tour-help"]]){next();await title(name);expect(document.querySelector(`${selector}.driver-active-element`)).not.toBeNull();if(name==="Abläufe gestalten")expect(document.querySelector(".driver-popover-description")?.textContent).toMatch(/Routine automatisch bauen/);}
  expect(screen.queryByLabelText(/Selbstmodifikation erlauben/)).toBeNull();
  expect(screen.queryByText(/Selbstmodifikation/)).toBeNull();
  next();await waitFor(()=>expect(fetcher.mock.calls.some(([u,i])=>String(u).endsWith("/api/onboarding/pro")&&i?.method==="POST")).toBe(true));
 },20000);
});
