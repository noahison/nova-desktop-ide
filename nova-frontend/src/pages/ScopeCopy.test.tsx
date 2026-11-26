import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { apiGet, apiPost } from "@/lib/api";
import { useMode } from "@/lib/mode";
import Settings from "./Settings";
import Automation from "./Automation";

vi.mock("@/lib/api", () => ({ apiGet: vi.fn(), apiPost: vi.fn() }));
vi.mock("@/lib/mode", () => ({ useMode: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiGet).mockImplementation(async (url) => {
    if (url === "/background") return { active: true, intervalMs: 600000, lastError: null };
    if (url === "/config") return { hasApiKey: true, maskedApiKey: "••••", keySource: "safeStorage", secureStorageAvailable: true, model: "openrouter/free", baseURL: "https://openrouter.ai/api/v1", dailyLimitUsd: null, inputPriceUsdPerMillion: null, outputPriceUsdPerMillion: null, allowUnknownModelPrices: false };
    if (url === "/workflows") return [{id:"11111111-1111-1111-1111-111111111111",name:"Testablauf",graph:{nodes:[{id:"a",kind:"trigger",type:"trigger",title:"Start",x:0,y:0,config:{}}],edges:[]}}];
    if (url === "/workflows/schedule") return {dailyLimit:10,todayCount:0,schedules:[]};
    throw new Error(`Unexpected endpoint: ${url}`);
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("Einsatzbereite Funktionen im Vordergrund", () => {
  it.each([false, true])("zeigt Einstellungen ohne Selbstmodifikationsschalter (Pro: %s)", async (isPro) => {
    vi.mocked(useMode).mockReturnValue({ isPro } as ReturnType<typeof useMode>);
    render(<MemoryRouter><Settings /></MemoryRouter>);
    await screen.findByText(/Prüfintervall:/);
    expect(screen.getByLabelText("Hintergrund-Agent aktiv")).toBeTruthy();
    expect(screen.queryByText(/Selbstmodifikation/)).toBeNull();
    expect(screen.queryByText(/gesperrt/i)).toBeNull();
    expect(apiPost).not.toHaveBeenCalled();
  });

  it("erklärt im Automation Studio die manuelle Zusammenstellung und Ausführung", async () => {
    render(<Automation />);
    expect(screen.getByText(/Füge Bausteine hinzu und ordne sie per Ziehen an/)).toBeTruthy();
    expect(screen.getByText(/Starte deinen Ablauf selbst/)).toBeTruthy();
    expect(screen.getByText(/Dokumentvorschläge benötigen deine Freigabe/)).toBeTruthy();
    expect((screen.getByTestId("automation-test-run-button") as HTMLButtonElement).disabled).toBe(true);
    expect(apiPost).not.toHaveBeenCalled();
  });

  it.each([null, {}, [], {dailyLimit:10, todayCount:0, schedules:null}, {dailyLimit:10, schedules:[null, {}]}])("rendert bei unvollständigen Zeitplandaten stabil und verhindert eine uninformierte Aktivierung: %s", async (response) => {
    vi.mocked(apiGet).mockImplementation(async (url) => {
      if (url === "/workflows/schedule") return response;
      if (url === "/workflows") return [{id:"11111111-1111-1111-1111-111111111111",name:"Testablauf",graph:{nodes:[],edges:[]}}];
      throw new Error(`Unexpected endpoint: ${url}`);
    });
    render(<Automation />);
    await screen.findByText("Testablauf");
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith("/workflows/schedule"));
    fireEvent.change(screen.getByLabelText("Workflow auswählen"), {target:{value:"11111111-1111-1111-1111-111111111111"}});
    expect(screen.getByTestId("automation-page")).toBeTruthy();
    expect(screen.getByText(/Zeitplanstatus unvollständig/)).toBeTruthy();
    expect((screen.getByText("Zeitplan aktivieren / ändern") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText("Tageslimit automatische Läufe") as HTMLInputElement).value).toBe("10");
    expect(apiPost).not.toHaveBeenCalled();
  });

  it("zeigt unvollständige Einträge mit sicheren Werten ohne einen aktiven Zeitplan als inaktiv darzustellen", async () => {
    vi.mocked(apiGet).mockImplementation(async (url) => {
      if (url === "/workflows/schedule") return {dailyLimit:10, schedules:[{workflowId:"11111111-1111-1111-1111-111111111111",scheduleEnabled:true}]};
      if (url === "/workflows") return [{id:"11111111-1111-1111-1111-111111111111",name:"Testablauf",graph:{nodes:[],edges:[]}}];
      throw new Error(`Unexpected endpoint: ${url}`);
    });
    render(<Automation />);
    await screen.findByText("Testablauf");
    fireEvent.change(screen.getByLabelText("Workflow auswählen"), {target:{value:"11111111-1111-1111-1111-111111111111"}});
    expect(await screen.findByText(/Zeitplan aktiv; nächster Start derzeit unbekannt/)).toBeTruthy();
    expect(screen.getByText("Zeitplan ausschalten")).toBeTruthy();
    expect((screen.getByLabelText("Zeitplan-Intervall") as HTMLSelectElement).value).toBe("hourly");
  });

  it("aktiviert Zeitpläne nur nach ausdrücklicher Bestätigung", async () => {
    const confirm=vi.spyOn(window,"confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.mocked(apiPost).mockResolvedValue({dailyLimit:10,todayCount:0,schedules:[{workflowId:"11111111-1111-1111-1111-111111111111",scheduleEnabled:true,scheduleInterval:"hourly",dailyTime:"09:00",input:"",lastRunAt:null,nextRunAt:"2026-05-04T10:00:00.000Z"}]});
    render(<Automation />);
    await screen.findByText("Testablauf");
    fireEvent.change(screen.getByLabelText("Workflow auswählen"),{target:{value:"11111111-1111-1111-1111-111111111111"}});
    const enable=screen.getByText("Zeitplan aktivieren / ändern");fireEvent.click(enable);expect(apiPost).not.toHaveBeenCalled();
    fireEvent.click(enable);await waitFor(()=>expect(apiPost).toHaveBeenCalledWith("/workflows/schedule",expect.objectContaining({enabled:true,confirmed:true,interval:"hourly"})));
    expect(confirm).toHaveBeenCalledTimes(2);await screen.findByText("Zeitplan ausschalten");
  });
});
