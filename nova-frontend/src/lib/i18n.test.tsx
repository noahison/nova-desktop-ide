import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HashRouter } from "react-router-dom";
import App from "@/App";
import i18n from "@/lib/i18n";
import deCommon from "@/locales/de/common.json";
import dePages from "@/locales/de/pages.json";
import enCommon from "@/locales/en/common.json";
import enPages from "@/locales/en/pages.json";

function keys(value: unknown, prefix = ""): string[] {
  if (Array.isArray(value)) return value.map((_, index) => `${prefix}${index}`);
  if (value && typeof value === "object") return Object.entries(value).flatMap(([key, child]) => keys(child, `${prefix}${key}.`));
  return [prefix.slice(0, -1)];
}

function reply(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("interface languages", () => {
  it("keeps German and English catalogs aligned", () => {
    expect(keys({ ...deCommon, ...dePages }).sort()).toEqual(keys({ ...enCommon, ...enPages }).sort());
  });

  it("switches the whole interface without a reload and remembers the choice", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const route = String(input).slice(String(input).indexOf("/api") + 4);
      if (route === "/mode") return reply({ mode: "simple" });
      if (route === "/status") return reply({ agent: "stopped", heartbeat: "stopped", monthlyEstimatedUsd: 0, monthlyLimitUsd: 5, dailyEstimatedUsd: 0, reason: "blocked" });
      if (route === "/config") return reply({ hasApiKey: false, maskedApiKey: "", keySource: "none", secureStorageAvailable: true, model: "gpt-4o", baseURL: "https://api.openai.com/v1", dailyLimitUsd: null, inputPriceUsdPerMillion: null, outputPriceUsdPerMillion: null, allowUnknownModelPrices: false });
      if (route === "/background") return reply({ active: false, intervalMs: 60000, lastError: null });
      if (route.startsWith("/onboarding")) return reply({ completed: true });
      return reply([]);
    }));
    const saved = new Map<string, string>();
    Object.defineProperty(window, "localStorage", { configurable: true, writable: true, value: { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => { saved.set(key, value); }, removeItem: (key: string) => { saved.delete(key); } } });
    render(<HashRouter><App /></HashRouter>);
    await screen.findByRole("heading", { name: "Übersicht" });
    expect((screen.getByTestId("language-select") as HTMLSelectElement).value).toBe("de");
    fireEvent.change(screen.getByTestId("language-select"), { target: { value: "en" } });
    await screen.findByRole("heading", { name: "Overview" });
    expect(screen.getByLabelText("Quick question")).toBeTruthy();
    expect(screen.getByText("Prepare chat")).toBeTruthy();
    expect(document.documentElement.lang).toBe("en");
    expect(saved.get("nova.locale")).toBe("en");
    fireEvent.click(screen.getByTestId("nav-chat"));
    await screen.findByLabelText("Message");
    expect(screen.getByPlaceholderText("Enter a message …")).toBeTruthy();
    fireEvent.click(screen.getByTestId("nav-automation"));
    await screen.findByText("Routine in your own words");
    expect(screen.getByRole("button", { name: "Build routine automatically" })).toBeTruthy();
    fireEvent.change(screen.getByTestId("language-select"), { target: { value: "de" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Routine automatisch bauen" })).toBeTruthy());
    expect(document.documentElement.lang).toBe("de");
    await i18n.changeLanguage("de");
  });
});
