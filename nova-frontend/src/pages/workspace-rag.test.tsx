import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { HashRouter } from "react-router-dom";
import App from "@/App";

function reply(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("smart rag controls", () => {
  it("shows how many project files are indexed", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const route = String(input).slice(String(input).indexOf("/api") + 4);
      if (route === "/mode") return reply({ mode: "simple" });
      if (route === "/code/workspace") return reply({ root: "C:\\dev\\nova" });
      if (route === "/code/tree") return reply({ nodes: [{ name: "auth.ts", path: "src/auth.ts", kind: "file", bytes: 40, children: [] }] });
      if (route === "/code/context") return reply({ paths: [], tokens: 0, budget: 6000, files: [], omitted: [] });
      if (route === "/code/git") return reply({ available: false, branch: "", files: [], commits: [], skipped: [] });
      if (route === "/code/index") return reply({ state: "ready", root: "C:\\dev\\nova", files: 4, chunks: 6 });
      if (route === "/status") return reply({ agent: "stopped", heartbeat: "stopped", monthlyEstimatedUsd: 0, monthlyLimitUsd: 5, dailyEstimatedUsd: 0, reason: "blocked" });
      return reply([]);
    }));
    render(<HashRouter><App /></HashRouter>);
    fireEvent.click(screen.getByTestId("nav-code"));
    expect((await screen.findByTestId("workspace-index-status")).textContent).toBe("Workspace indexiert (4 Dateien)");
  });

  it("sends the next chat request with smart rag after the composer toggle", async () => {
    let rag = false;
    let messages: { role: string; text: string }[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) as { enabled?: boolean; text?: string } : {};
      if (url.endsWith("/mode")) return reply({ mode: "simple" });
      if (url.endsWith("/sidebar")) return reply({ navigation: false, chat: false });
      if (url.endsWith("/agents") || url.includes("/chats/files?") || url.includes("/skills/suggestions")) return reply([]);
      if (url.endsWith("/chats") && method === "POST") return reply({ id: "abc", name: "Neuer Chat" });
      if (url.endsWith("/chats")) return reply([]);
      if (url.includes("/chats/messages?")) return reply(messages);
      if (url.endsWith("/code/rag") && method === "POST") { rag = body.enabled === true; return reply({ enabled: rag }); }
      if (url.endsWith("/code/rag")) return reply({ enabled: rag });
      if (url.endsWith("/chat")) {
        messages = [{ role: "user", text: body.text ?? "" }, { role: "assistant", text: "Antwort" }];
        return reply({ answer: "Antwort", agent: null });
      }
      return reply([]);
    });
    vi.stubGlobal("fetch", fetcher);
    render(<HashRouter><App /></HashRouter>);
    fireEvent.click(screen.getByTestId("nav-chat"));
    const toggle = await screen.findByTestId("chat-rag-toggle");
    fireEvent.click(toggle);
    fireEvent.change(screen.getByLabelText("Nachricht"), { target: { value: "Erkläre validateSessionToken" } });
    fireEvent.click(screen.getByRole("button", { name: "Senden" }));
    await screen.findByText("Antwort");
    const call = fetcher.mock.calls.find(([url]) => String(url).endsWith("/api/chat"));
    expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ text: "Erkläre validateSessionToken", rag: true, automatic: true });
  });

  it("stores the smart rag choice from settings", async () => {
    const posts: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const route = String(input).slice(String(input).indexOf("/api") + 4);
      const method = init?.method ?? "GET";
      if (route === "/mode") return reply({ mode: "simple" });
      if (route === "/status") return reply({ agent: "stopped", heartbeat: "stopped", monthlyEstimatedUsd: 0, monthlyLimitUsd: 5, dailyEstimatedUsd: 0, dailyLimitUsd: null, budgetState: "ok" });
      if (route === "/config") return reply({ hasApiKey: false, maskedApiKey: "", keySource: "none", secureStorageAvailable: true, model: "gpt-4o", baseURL: "https://api.openai.com/v1", dailyLimitUsd: null, inputPriceUsdPerMillion: null, outputPriceUsdPerMillion: null, allowUnknownModelPrices: false });
      if (route === "/background") return reply({ active: false, intervalMs: 60000, lastError: null });
      if (route === "/code/rag" && method === "POST") { posts.push(JSON.parse(String(init?.body))); return reply({ enabled: true }); }
      if (route === "/code/rag") return reply({ enabled: false });
      return reply([]);
    }));
    render(<HashRouter><App /></HashRouter>);
    fireEvent.click(screen.getByTestId("nav-settings"));
    fireEvent.click(await screen.findByTestId("settings-category-rag"));
    const toggle = await screen.findByTestId("settings-rag-toggle");
    expect((toggle as HTMLInputElement).checked).toBe(false);
    fireEvent.click(toggle);
    await screen.findByText("Smart RAG für die nächste Anfrage");
    expect(posts).toEqual([{ enabled: true }]);
    expect((screen.getByTestId("settings-rag-toggle") as HTMLInputElement).checked).toBe(true);
  });
});
