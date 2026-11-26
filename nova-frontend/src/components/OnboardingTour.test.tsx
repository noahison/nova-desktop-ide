import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import OnboardingTour from "./OnboardingTour";
import { apiGet, apiPost } from "@/lib/api";
vi.mock("@/lib/api", () => ({ apiGet: vi.fn(), apiPost: vi.fn() }));

function Harness({ onToggle = () => {} }: { onToggle?: () => void }) {
  return <MemoryRouter><OnboardingTour /><Routes>
    <Route path="/" element={<div>Übersicht</div>} />
    <Route path="/chat" element={<form id="chat-input"><textarea aria-label="Nachricht" /></form>} />
    <Route path="/settings" element={<div id="settings-tray"><button onClick={onToggle}>Hintergrund aktivieren</button></div>} />
    <Route path="/pulse" element={<section id="news-feed-section">Nachrichten</section>} />
  </Routes></MemoryRouter>;
}
function next() {
  const button = document.querySelector<HTMLButtonElement>(".driver-popover-next-btn");
  if (!button) throw new Error("Tour-Weiter-Button fehlt");
  fireEvent.click(button);
}
function previous() {
  const button = document.querySelector<HTMLButtonElement>(".driver-popover-prev-btn");
  if (!button) throw new Error("Tour-Zurück-Button fehlt");
  fireEvent.click(button);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiGet).mockResolvedValue({ completed: false });
  vi.mocked(apiPost).mockResolvedValue({ completed: true });
  const values = new Map<string, string>();
  Object.defineProperty(window, "localStorage", { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    clear: () => values.clear(),
  }});
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.localStorage.clear(); });

describe("NOVA Einführungstour", () => {
  it("führt über alle echten Ziele, zurück und speichert nur nach Fertig", async () => {
    const toggle = vi.fn();
    render(<Harness onToggle={toggle} />);
    await screen.findByText("Willkommen bei NOVA Pulse");
    expect(window.localStorage.getItem("nova_tour_completed")).toBeNull();
    next();
    await screen.findByText("Chat und Dokumente");
    expect(document.querySelector("#chat-input.driver-active-element")).not.toBeNull();
    previous();
    await screen.findByText("Willkommen bei NOVA Pulse");
    next();
    await screen.findByText("Chat und Dokumente");
    next();
    await screen.findByText("Tray und Hintergrundprüfung");
    expect(document.querySelector("#settings-tray.driver-active-element")).not.toBeNull();
    expect(toggle).not.toHaveBeenCalled();
    next();
    await screen.findByText("KI-Nachrichten");
    expect(document.querySelector("#news-feed-section.driver-active-element")).not.toBeNull();
    expect(window.localStorage.getItem("nova_tour_completed")).toBeNull();
    next();
    await waitFor(() => expect(screen.queryByText("KI-Nachrichten")).toBeNull());
    expect(window.localStorage.getItem("nova_tour_completed")).toBe("true");
    expect(apiPost).toHaveBeenCalledWith("/onboarding", {completed:true});
    expect(toggle).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Einführungstour starten" }));
    await screen.findByText("Willkommen bei NOVA Pulse");
  });

  it("startet nach Abschluss nicht erneut und lässt sich manuell öffnen", async () => {
    vi.mocked(apiGet).mockResolvedValue({completed:true});
    render(<Harness />);
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith("/onboarding"));
    expect(screen.queryByText("Willkommen bei NOVA Pulse")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Einführungstour starten" }));
    await screen.findByText("Willkommen bei NOVA Pulse");
  });

  it("merkt einen Abbruch nicht als Abschluss und entfernt das Overlay", async () => {
    render(<Harness />);
    await screen.findByText("Willkommen bei NOVA Pulse");
    const close = document.querySelector<HTMLButtonElement>(".driver-popover-close-btn");
    expect(close).not.toBeNull();
    fireEvent.click(close!);
    await waitFor(() => expect(screen.queryByText("Willkommen bei NOVA Pulse")).toBeNull());
    expect(window.localStorage.getItem("nova_tour_completed")).toBeNull();
    expect(document.body.classList.contains("driver-active")).toBe(false);
  });

  it("nutzt localStorage, wenn die lokale API nicht erreichbar ist", async () => {
    vi.mocked(apiGet).mockRejectedValue(new Error("offline"));
    window.localStorage.setItem("nova_tour_completed", "true");
    render(<Harness />);
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith("/onboarding"));
    expect(screen.queryByText("Willkommen bei NOVA Pulse")).toBeNull();
  });

  it("bleibt bei gesperrtem lokalem Speicher bedienbar", async () => {
    vi.spyOn(window.localStorage, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    render(<Harness />);
    await screen.findByText("Willkommen bei NOVA Pulse");
    next();
    await screen.findByText("Chat und Dokumente");
    next();
    await screen.findByText("Tray und Hintergrundprüfung");
    next();
    await screen.findByText("KI-Nachrichten");
    next();
    await waitFor(() => expect(screen.queryByText("KI-Nachrichten")).toBeNull());
  });
});
