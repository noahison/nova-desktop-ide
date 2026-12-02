import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { HashRouter } from "react-router-dom";
import App from "@/App";
import { getChatDraft, setChatDraft } from "@/lib/chat-drafts";

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function routeOf(input: RequestInfo | URL): string {
  const url = String(input);
  const api = url.indexOf("/api");
  return api >= 0 ? url.slice(api + 4).split("?")[0] : url;
}

function posts(fetcher: ReturnType<typeof vi.fn>, path: string) {
  return fetcher.mock.calls.filter(([url, init]) => routeOf(url as RequestInfo) === path && ((init as RequestInit | undefined)?.method ?? "GET") === "POST");
}

type ChatMock = {
  fetcher: ReturnType<typeof vi.fn>;
  failCreate?: boolean;
  failSend?: boolean;
};

function installChatMock(options: { failCreate?: boolean; failSend?: boolean } = {}): ChatMock {
  let messages: { role: string; text: string }[] = [];
  let titled = false;
  let created = false;
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const route = routeOf(input);
    const method = init?.method ?? "GET";
    if (route === "/mode") return reply({ mode: "simple" });
    if (route === "/sidebar") return reply({ navigation: false, chat: false });
    if (route === "/status") return reply({ agent: "stopped", heartbeat: "stopped", monthlyEstimatedUsd: 0, monthlyLimitUsd: 5, dailyEstimatedUsd: 0, reason: "blocked" });
    if (route === "/config") return reply({ hasApiKey: true, maskedApiKey: "••••", keySource: "safeStorage", secureStorageAvailable: true, model: "openrouter/free", baseURL: "https://openrouter.ai/api/v1", dailyLimitUsd: null, inputPriceUsdPerMillion: null, outputPriceUsdPerMillion: null, allowUnknownModelPrices: false });
    if (route === "/agents" || route === "/tasks" || route === "/logs" || route === "/documents" || route.startsWith("/chats/files") || route === "/skills/suggestions") return reply([]);
    if (route === "/chats" && method === "POST") {
      if (options.failCreate) return reply({ error: "offline" }, 500);
      created = true;
      return reply({ id: "chat-1", name: "Neuer Chat" });
    }
    if (route === "/chats") {
      const fresh = { id: "chat-1", name: titled ? "Login prüfen" : "Neuer Chat" };
      return reply(created ? [fresh, { id: "a", name: "Alpha" }] : [{ id: "a", name: "Alpha" }]);
    }
    if (route.startsWith("/chats/messages")) return reply(messages);
    if (route === "/chat" && method === "POST") {
      if (options.failSend) return reply({ error: "offline" }, 500);
      const body = JSON.parse(String(init?.body ?? "{}")) as { text?: string };
      titled = true;
      messages = [{ role: "user", text: String(body.text ?? "") }, { role: "assistant", text: "Antwort" }];
      return reply({ answer: "Antwort", agent: null });
    }
    return reply([]);
  });
  vi.stubGlobal("fetch", fetcher);
  return { fetcher };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

describe("Nova-Übersicht", () => {
  it("hebt die Übersicht in der Navigation hervor und lässt Chat-Entwürfe unberührt", async () => {
    installChatMock();
    render(<HashRouter><App /></HashRouter>);
    fireEvent.click(screen.getByTestId("nav-chat"));
    await screen.findByRole("heading", { name: "Alpha" });
    fireEvent.change(screen.getByLabelText("Nachricht"), { target: { value: "alpha text" } });
    expect(screen.getByTestId("nav-chat").getAttribute("aria-current")).toBe("page");
    expect(screen.getByTestId("nav-dashboard").getAttribute("aria-current")).toBeNull();
    expect(screen.getByTestId("nav-home").getAttribute("aria-current")).toBeNull();

    fireEvent.click(screen.getByTestId("nav-settings"));
    await waitFor(() => expect(screen.getByTestId("nav-settings").getAttribute("aria-current")).toBe("page"));
    fireEvent.click(screen.getByTestId("nav-monitor"));
    await screen.findByTestId("local-monitor");
    expect(screen.getByTestId("nav-monitor").className).toContain("bg-amber-dim");

    fireEvent.click(screen.getByTestId("nav-home"));
    await screen.findByTestId("dashboard-view");
    expect(screen.getByTestId("nav-home").getAttribute("aria-current")).toBe("page");
    expect(screen.getByTestId("nav-dashboard").getAttribute("aria-current")).toBe("page");
    expect(screen.getByTestId("nav-home").className).toContain("bg-amber-dim");
    expect(screen.getByTestId("nav-dashboard").className).toContain("bg-amber-dim");
    expect(screen.getByTestId("nav-chat").className).not.toContain("bg-amber-dim");
    expect(screen.getByTestId("nav-monitor").getAttribute("aria-current")).toBeNull();

    fireEvent.click(screen.getByTestId("nav-chat"));
    await screen.findByRole("heading", { name: "Alpha" });
    expect((screen.getByLabelText("Nachricht") as HTMLTextAreaElement).value).toBe("alpha text");
  });

  it("kehrt über Nova aus den Einstellungen zur Übersicht zurück", async () => {
    installChatMock();
    render(<HashRouter><App /></HashRouter>);
    fireEvent.click(screen.getByTestId("nav-settings"));
    await waitFor(() => expect(screen.getByTestId("nav-settings").getAttribute("aria-current")).toBe("page"));
    const home = screen.getByTestId("nav-home");
    expect(home.textContent).toContain("N");
    expect(home.textContent).toContain("Nova");
    fireEvent.click(home);
    await screen.findByTestId("dashboard-view");
    expect(home.getAttribute("aria-current")).toBe("page");
    expect(screen.getByTestId("nav-settings").getAttribute("aria-current")).toBeNull();
  });

  it("legt bei Enter einen Chat an, sendet sofort und übernimmt den generierten Titel", async () => {
    const { fetcher } = installChatMock();
    render(<HashRouter><App /></HashRouter>);
    setChatDraft("a", "alpha text");
    setChatDraft("", "unzugeordnet");
    const field = screen.getByLabelText("Schnellfrage");
    expect(field.tagName).toBe("TEXTAREA");
    expect((screen.getByRole("button", { name: "Aufgabe starten" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(field, { target: { value: "   " } });
    expect(fireEvent.keyDown(field, { key: "Enter" })).toBe(false);
    expect(posts(fetcher, "/chats")).toHaveLength(0);
    expect(screen.getByTestId("dashboard-view")).toBeTruthy();

    fireEvent.change(field, { target: { value: "Bitte prüfe den Login" } });
    expect(fireEvent.keyDown(field, { key: "Enter", shiftKey: true })).toBe(true);
    expect(posts(fetcher, "/chats")).toHaveLength(0);
    expect((field as HTMLTextAreaElement).value).toBe("Bitte prüfe den Login");

    fireEvent.keyDown(field, { key: "Enter" });
    await screen.findByText("Antwort");
    expect(posts(fetcher, "/chats")).toHaveLength(1);
    expect(posts(fetcher, "/chat")).toHaveLength(1);
    expect(JSON.parse(String(posts(fetcher, "/chat")[0][1]?.body))).toEqual({ text: "Bitte prüfe den Login", chatId: "chat-1", automatic: true });
    expect((screen.getByLabelText("Nachricht") as HTMLTextAreaElement).value).toBe("");
    await screen.findByRole("heading", { name: "Login prüfen" });
    expect(getChatDraft("a")).toBe("alpha text");
    expect(getChatDraft("")).toBe("unzugeordnet");
    expect(getChatDraft("chat-1")).toBe("");

    fireEvent.click(within(screen.getByRole("navigation", { name: "Chats" })).getByRole("button", { name: "Alpha" }));
    expect((screen.getByLabelText("Nachricht") as HTMLTextAreaElement).value).toBe("alpha text");
  });

  it("sendet auch per Klick und nur einmal, selbst wenn React die Ansicht doppelt montiert", async () => {
    const { fetcher } = installChatMock();
    render(<StrictMode><HashRouter><App /></HashRouter></StrictMode>);
    fireEvent.change(screen.getByLabelText("Schnellfrage"), { target: { value: "Einmal senden" } });
    fireEvent.click(screen.getByRole("button", { name: "Aufgabe starten" }));
    await screen.findByText("Antwort");
    await waitFor(() => expect(posts(fetcher, "/chats")).toHaveLength(1));
    expect(posts(fetcher, "/chat")).toHaveLength(1);
  });

  it("bleibt bei einem Fehler auf der Übersicht und behält den Text", async () => {
    const { fetcher } = installChatMock({ failCreate: true });
    render(<HashRouter><App /></HashRouter>);
    fireEvent.change(screen.getByLabelText("Schnellfrage"), { target: { value: "Nicht verlieren" } });
    fireEvent.click(screen.getByRole("button", { name: "Aufgabe starten" }));
    await screen.findByText("offline");
    expect(screen.getByTestId("dashboard-view")).toBeTruthy();
    expect((screen.getByLabelText("Schnellfrage") as HTMLTextAreaElement).value).toBe("Nicht verlieren");
    expect(posts(fetcher, "/chat")).toHaveLength(0);
  });

  it("bereitet einen Entwurf in einem neuen Chat vor und lässt den offenen Chat unberührt", async () => {
    const { fetcher } = installChatMock();
    setChatDraft("a", "alpha text");
    render(<HashRouter><App /></HashRouter>);
    expect(screen.getByTestId("composer-target").textContent).toContain("Neuer Chat");
    fireEvent.click(screen.getByTestId("nav-chat"));
    await screen.findByRole("heading", { name: "Alpha" });
    fireEvent.click(screen.getByTestId("nav-home"));
    await screen.findByTestId("dashboard-view");
    fireEvent.change(screen.getByLabelText("Schnellfrage"), { target: { value: "Entwurf für später" } });
    fireEvent.click(screen.getByRole("button", { name: "Chat vorbereiten" }));
    await screen.findByRole("heading", { name: "Neuer Chat" });
    const chats = screen.getByRole("navigation", { name: "Chats" });
    await within(chats).findByRole("button", { name: "Alpha" });
    expect((screen.getByLabelText("Nachricht") as HTMLTextAreaElement).value).toBe("Entwurf für später");
    expect(posts(fetcher, "/chats")).toHaveLength(1);
    expect(posts(fetcher, "/chat")).toHaveLength(0);
    expect(getChatDraft("a")).toBe("alpha text");
    fireEvent.click(within(chats).getByRole("button", { name: "Alpha" }));
    expect((screen.getByLabelText("Nachricht") as HTMLTextAreaElement).value).toBe("alpha text");
  });

  it("behält den Text im Chat, wenn das Senden fehlschlägt", async () => {
    installChatMock({ failSend: true });
    setChatDraft("a", "alpha text");
    render(<HashRouter><App /></HashRouter>);
    fireEvent.change(screen.getByLabelText("Schnellfrage"), { target: { value: "Noch einmal versuchen" } });
    fireEvent.keyDown(screen.getByLabelText("Schnellfrage"), { key: "Enter" });
    await screen.findByText("offline");
    expect((screen.getByLabelText("Nachricht") as HTMLTextAreaElement).value).toBe("Noch einmal versuchen");
    expect(getChatDraft("a")).toBe("alpha text");
    expect(getChatDraft("chat-1")).toBe("Noch einmal versuchen");
  });
});
