import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HashRouter } from "react-router-dom";
import App from "../App";

function reply(value: unknown) { return new Response(JSON.stringify(value), {status:200, headers:{"content-type":"application/json"}}); }
function next() {
  const button = document.querySelector<HTMLButtonElement>(".driver-popover-next-btn");
  if (!button) throw new Error("Tour-Weiter-Button fehlt");
  fireEvent.click(button);
}
beforeEach(() => {
  const values = new Map<string,string>();
  Object.defineProperty(window, "localStorage", {configurable:true,value:{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),clear:()=>values.clear()}});
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); window.location.hash = ""; });

describe("Tour im NOVA-Hauptlayout", () => {
  it("öffnet die tatsächlichen Ansichten ohne KI-Anfrage oder Einstellungsänderung", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url=String(input), route=url.slice(url.indexOf("/api")+4);
      if (route==="/onboarding") return reply({completed:init?.method==="POST"});
      if (route==="/mode") return reply({mode:"simple"});
      if (route==="/sidebar") return reply({navigation:false,chat:false});
      if (route==="/background") return reply({active:false,intervalMs:600000,lastError:null});
      if (route==="/pulse/news") return reply({items:[],status:{enabled:false,lastAttempt:null,lastError:null,busy:false,intervalMs:3600000}});
      if (route==="/config") return reply({hasApiKey:false,secureStorageAvailable:true,model:"openrouter/free",baseURL:"https://openrouter.ai/api/v1"});
      if (route==="/status") return reply({agent:"stopped",heartbeat:"stopped",monthlyEstimatedUsd:0,monthlyLimitUsd:5,dailyEstimatedUsd:0});
      return reply([]);
    });
    vi.stubGlobal("fetch",fetcher);
    render(<HashRouter><App /></HashRouter>);
    await screen.findByText("Willkommen bei NOVA Pulse");
    next();
    await screen.findByText("Chat und Dokumente");
    expect(document.querySelector("#chat-input.driver-active-element")).not.toBeNull();
    next();
    await screen.findByText("Tray und Hintergrundprüfung");
    expect(document.querySelector("#settings-tray.driver-active-element")).not.toBeNull();
    next();
    await screen.findByText("KI-Nachrichten", {selector:".driver-popover-title"});
    expect(document.querySelector("#news-feed-section.driver-active-element")).not.toBeNull();
    next();
    await waitFor(()=>expect(fetcher.mock.calls.some(([u,i])=>String(u).endsWith("/api/onboarding") && i?.method==="POST")).toBe(true));
    const writes = fetcher.mock.calls.filter(([,i])=>i?.method && i.method!=="GET").map(([u])=>String(u).split("/api")[1]);
    expect(writes).toEqual(["/onboarding"]);
  });
});
