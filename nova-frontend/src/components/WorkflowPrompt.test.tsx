import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { apiGet, apiPost } from "@/lib/api";
import { useMode } from "@/lib/mode";
import Automation from "@/pages/Automation";
import Settings from "@/pages/Settings";

vi.mock("@/lib/api", () => ({ apiGet: vi.fn(), apiPost: vi.fn() }));
vi.mock("@/lib/mode", () => ({ useMode: vi.fn() }));

const workflowId = "11111111-1111-4111-8111-111111111111";
const generated = {
  id: workflowId,
  name: "Tägliche KI-News",
  description: "Fasst Meldungen zusammen.",
  executed: false,
  schedule: { workflowId, scheduleEnabled: false, scheduleInterval: "daily", dailyTime: "09:00", input: "KI-News", lastRunAt: null, nextRunAt: null },
  graph: {
    nodes: [
      { id: "s0", kind: "trigger", type: "trigger", title: "Start", x: 48, y: 72, config: {} },
      { id: "s1", kind: "llm", type: "llm", title: "Zusammenfassen", x: 268, y: 72, config: { model: "gpt-4o", prompt: "Fasse {{body}} zusammen", temperature: "0.2" } },
    ],
    edges: [{ source: "s0", target: "s1" }],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  window.location.hash = "";
  HTMLElement.prototype.setPointerCapture = vi.fn();
  vi.mocked(useMode).mockReturnValue({ isPro: false, setMode: vi.fn(), loading: false } as unknown as ReturnType<typeof useMode>);
  vi.mocked(apiGet).mockImplementation(async (url) => {
    if (url === "/background") return { active: false, intervalMs: 600000, lastError: null };
    if (url === "/config") return { hasApiKey: true, maskedApiKey: "••••", keySource: "safeStorage", secureStorageAvailable: true, model: "gpt-4o", baseURL: "https://api.openai.com/v1", dailyLimitUsd: null, inputPriceUsdPerMillion: null, outputPriceUsdPerMillion: null, allowUnknownModelPrices: false };
    if (url === "/workflows") return [];
    if (url === "/workflows/schedule") return { dailyLimit: 10, todayCount: 0, schedules: [] };
    throw new Error(`Unexpected endpoint: ${url}`);
  });
});
afterEach(() => { cleanup(); window.location.hash = ""; vi.restoreAllMocks(); });

function StudioRoute() {
  const location = useLocation();
  return <div>Studio {location.pathname} {location.search}</div>;
}

describe("Text-to-Automation", () => {
  it("fills an example, shows the spinner and renders the saved chain without starting it", async () => {
    let finish: (value: unknown) => void = () => {};
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(apiPost).mockImplementation((url) => url === "/workflows/generate" ? new Promise(resolve => { finish = resolve; }) : Promise.resolve({}));
    render(<Automation />);
    expect(screen.getByRole("button", { name: "Diktat starten" }).getAttribute("data-state")).toBe("inactive");
    fireEvent.click(screen.getByRole("button", { name: "Fasse mir täglich KI-News zusammen" }));
    expect((screen.getByPlaceholderText("Beschreibe deine gewünschte Routine in eigenen Worten...") as HTMLTextAreaElement).value).toBe("Fasse mir täglich KI-News zusammen");
    fireEvent.click(screen.getByRole("button", { name: "Routine automatisch bauen" }));
    expect(screen.getByRole("button", { name: "Routine wird gebaut …" }).getAttribute("aria-busy")).toBe("true");
    finish(generated);
    expect(await screen.findByText("Zusammenfassen")).toBeTruthy();
    expect(screen.getAllByText(/Der Zeitplan bleibt aus/).length).toBeGreaterThan(0);
    fireEvent.pointerDown(screen.getByTestId("automation-node-s1"), { clientX: 300, clientY: 80, pointerId: 1 });
    fireEvent.change(screen.getByTestId("automation-node-name-input"), { target: { value: "Kurzfassung" } });
    expect((screen.getByTestId("automation-node-name-input") as HTMLInputElement).value).toBe("Kurzfassung");
    expect(apiPost).toHaveBeenCalledTimes(1);
    expect(apiPost).toHaveBeenCalledWith("/workflows/generate", { prompt: "Fasse mir täglich KI-News zusammen" });
    expect(apiPost).not.toHaveBeenCalledWith("/workflows/run", expect.anything());
  });

  it("shows the fallback when the answer is incomplete", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(apiPost).mockResolvedValue({ id: workflowId, executed: false, graph: { nodes: [], edges: [] } });
    render(<Automation />);
    fireEvent.change(screen.getByPlaceholderText("Beschreibe deine gewünschte Routine in eigenen Worten..."), { target: { value: "Prüfe regelmäßig neue Dateien im Ordner" } });
    fireEvent.click(screen.getByRole("button", { name: "Routine automatisch bauen" }));
    expect(await screen.findByText(/keinen vollständigen Workflow/)).toBeTruthy();
    expect(screen.queryByTestId("automation-node-s0")).toBeNull();
  });

  it("fills a routine suggestion without building or starting it", async () => {
    vi.mocked(apiGet).mockImplementation(async (url) => {
      if (String(url).startsWith("/skills/suggestions")) return { suggestions: [{ id: "workflow", kind: "routine" }, { id: "refactor", kind: "skill" }] };
      if (url === "/background") return { active: false, intervalMs: 600000, lastError: null };
      if (url === "/config") return { hasApiKey: true, maskedApiKey: "••••", keySource: "safeStorage", secureStorageAvailable: true, model: "gpt-4o", baseURL: "https://api.openai.com/v1", dailyLimitUsd: null, inputPriceUsdPerMillion: null, outputPriceUsdPerMillion: null, allowUnknownModelPrices: false };
      if (url === "/workflows") return [];
      if (url === "/workflows/schedule") return { dailyLimit: 10, todayCount: 0, schedules: [] };
      throw new Error(`Unexpected endpoint: ${url}`);
    });
    render(<Automation />);
    fireEvent.click(await screen.findByRole("button", { name: "Vorschlag übernehmen: Routine" }));
    expect((screen.getByPlaceholderText("Beschreibe deine gewünschte Routine in eigenen Worten...") as HTMLTextAreaElement).value).toBe("Entwirf eine lokale Routine, die ich im Automation Studio prüfen kann. Starte sie nicht.");
    expect(screen.queryByRole("button", { name: "Vorschlag übernehmen: Refactoring" })).toBeNull();
    expect(apiPost).not.toHaveBeenCalled();
  });

  it("opens the saved routine from setup without posting a run", async () => {
    const setMode = vi.fn();
    vi.mocked(useMode).mockReturnValue({ isPro: false, setMode, loading: false } as unknown as ReturnType<typeof useMode>);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(apiPost).mockResolvedValue(generated);
    render(<MemoryRouter initialEntries={["/settings"]}><Routes><Route path="/settings" element={<Settings />} /><Route path="/automation" element={<StudioRoute />} /></Routes></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "Prüfe regelmäßig neue Dateien im Ordner" }));
    fireEvent.click(screen.getByRole("button", { name: "Routine automatisch bauen" }));
    expect(await screen.findByText(`Studio /automation ?workflow=${workflowId}`)).toBeTruthy();
    expect(setMode).toHaveBeenCalledWith("pro");
    expect(apiPost).toHaveBeenCalledWith("/workflows/generate", { prompt: "Prüfe regelmäßig neue Dateien im Ordner" });
    expect(apiPost).not.toHaveBeenCalledWith("/workflows/run", expect.anything());
  });

  it("loads a generated workflow when the studio opens with its id", async () => {
    window.location.hash = `#/automation?workflow=${workflowId}`;
    vi.mocked(apiGet).mockImplementation(async (url) => {
      if (url === "/workflows") return [{ id: workflowId, name: generated.name, graph: generated.graph }];
      if (url === "/workflows/schedule") return { dailyLimit: 10, todayCount: 0, schedules: [generated.schedule] };
      throw new Error(`Unexpected endpoint: ${url}`);
    });
    render(<Automation />);
    expect(await screen.findByText("Zusammenfassen")).toBeTruthy();
    expect((screen.getByLabelText("Workflowname") as HTMLInputElement).value).toBe("Tägliche KI-News");
    expect(apiPost).not.toHaveBeenCalled();
  });
});
