import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ModeProvider } from "@/lib/mode";
import Settings from "@/pages/Settings";
import Automation from "@/pages/Automation";

function reply(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

const config = { hasApiKey: false, maskedApiKey: "", keySource: "none", secureStorageAvailable: true, model: "gpt-4o", baseURL: "https://api.openai.com/v1", dailyLimitUsd: null, inputPriceUsdPerMillion: null, outputPriceUsdPerMillion: null, allowUnknownModelPrices: false };

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("cached desktop queries", () => {
  it("does not refetch configuration or workflows while the cache is fresh", async () => {
    const calls = { config: 0, workflows: 0 };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/config")) { calls.config += 1; return reply(config); }
      if (url.endsWith("/workflows")) { calls.workflows += 1; return reply([]); }
      if (url.endsWith("/workflows/schedule")) return reply({ dailyLimit: 10, todayCount: 0, schedules: [] });
      if (url.endsWith("/background")) return reply({ active: false, intervalMs: 600000, lastError: null });
      if (url.endsWith("/status")) return reply({ monthlyEstimatedUsd: 0, monthlyLimitUsd: 5, dailyEstimatedUsd: 0, dailyLimitUsd: null, budgetState: "ok" });
      if (url.endsWith("/mode")) return reply({ mode: "simple" });
      return reply([]);
    }));
    const settings = render(<MemoryRouter><ModeProvider><Settings /></ModeProvider></MemoryRouter>);
    await screen.findByText("Noch nicht verbunden");
    settings.unmount();
    render(<MemoryRouter><ModeProvider><Settings /></ModeProvider></MemoryRouter>);
    await screen.findByText("Noch nicht verbunden");
    expect(calls.config).toBe(1);

    const studio = render(<Automation />);
    await screen.findByTestId("automation-canvas");
    studio.unmount();
    render(<Automation />);
    await screen.findByTestId("automation-canvas");
    await waitFor(() => expect(calls.workflows).toBe(1));
  });
});
