import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ModeProvider, useMode } from "./mode";
function Probe() { const {mode, setMode, loading, error} = useMode(); return <><span data-testid="mode">{mode}</span><button disabled={loading} onClick={() => setMode("pro")}>Pro</button><span role="alert">{error}</span></>; }
function response(body: unknown, status = 200) { return new Response(JSON.stringify(body), {status, headers: {"Content-Type": "application/json"}}); }
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe("Desktop mode integration", () => {
  it("loads and saves against the token-scoped SQLite API", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(response({mode:"simple"})).mockResolvedValueOnce(response({mode:"pro"}));
    vi.stubGlobal("fetch", fetchMock);
    render(<ModeProvider><Probe /></ModeProvider>);
    await waitFor(() => expect(screen.getByText("Pro")).not.toHaveProperty("disabled", true));
    expect(fetchMock.mock.calls[0][0]).toBe(`/${"a".repeat(64)}/api/mode`);
    fireEvent.click(screen.getByText("Pro"));
    await waitFor(() => expect(screen.getByTestId("mode").textContent).toBe("pro"));
    expect(fetchMock.mock.calls[1][0]).toBe(`/${"a".repeat(64)}/api/mode`);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({mode:"pro"});
  });
  it("does not claim a mode change if saving fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(response({mode:"simple"})).mockResolvedValueOnce(response({error:"Speichern fehlgeschlagen"}, 500)));
    render(<ModeProvider><Probe /></ModeProvider>);
    await waitFor(() => expect(screen.getByText("Pro")).not.toHaveProperty("disabled", true));
    fireEvent.click(screen.getByText("Pro"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Speichern fehlgeschlagen"));
    expect(screen.getByTestId("mode").textContent).toBe("simple");
  });
  it("reports load errors instead of silently using browser localStorage", async () => {
    const store = { getItem: vi.fn(() => "pro"), setItem: vi.fn() }; vi.stubGlobal("localStorage", store);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({error:"Dienst nicht erreichbar"}, 500)));
    render(<ModeProvider><Probe /></ModeProvider>);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Dienst nicht erreichbar"));
    expect(screen.getByTestId("mode").textContent).toBe("simple"); expect(store.getItem).not.toHaveBeenCalled();
  });
});
