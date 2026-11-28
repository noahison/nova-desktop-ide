import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HashRouter } from "react-router-dom";
import App from "@/App";

function reply(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("code agent page", () => {
  it("asks before a task and sends the confirmed text to the local agent", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const route = String(input).slice(String(input).indexOf("/api") + 4);
      if (route === "/mode") return reply({ mode: "simple" });
      if (route === "/code/workspace") return reply({ root: "C:\\dev\\nova" });
      if (route === "/code/scan") return reply({ files: [{ path: "Widget.tsx", bytes: 24 }] });
      if (route === "/code/run") return reply({ summary: "Lade-Spinner ergänzt.", finished: true, steps: [{ action: "edit", detail: "Widget.tsx", ok: true }], changes: [{ path: "Widget.tsx", added: 1, removed: 0, preview: "+ spinner" }], tests: [{ command: "pnpm run typecheck", exitCode: 0, output: "ok" }] });
      if (route === "/status") return reply({ agent: "stopped", heartbeat: "stopped", monthlyEstimatedUsd: 0, monthlyLimitUsd: 5, dailyEstimatedUsd: 0, reason: "blocked" });
      return reply([]);
    });
    vi.stubGlobal("fetch", fetcher);
    render(<HashRouter><App /></HashRouter>);
    fireEvent.click(screen.getByTestId("nav-code"));
    expect(await screen.findByText("Widget.tsx")).toBeTruthy();
    fireEvent.change(screen.getByTestId("code-task"), { target: { value: "Füge einen Lade-Spinner ein" } });
    fireEvent.click(screen.getByTestId("code-run"));
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith("/code/run"))).toBe(false);
    fireEvent.click(screen.getByTestId("code-run"));
    await screen.findByTestId("code-summary");
    expect(screen.getByTestId("code-summary").textContent).toBe("Lade-Spinner ergänzt.");
    expect(screen.getByText("+ spinner")).toBeTruthy();
    const call = fetcher.mock.calls.find(([url]) => String(url).endsWith("/code/run"));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ task: "Füge einen Lade-Spinner ein", confirmed: true });
    expect(confirm).toHaveBeenCalledTimes(2);
  });
});
