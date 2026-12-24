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
      if (route === "/code/tree") return reply({ nodes: [{ name: "Widget.tsx", path: "Widget.tsx", kind: "file", bytes: 24, children: [] }] });
      if (route === "/code/context") return reply({ paths: [], tokens: 0, budget: 6000, files: [], omitted: [] });
      if (route === "/code/run") return reply({ summary: "Lade-Spinner ergänzt.", finished: true, steps: [{ action: "edit", detail: "Widget.tsx", ok: true }], changes: [{ path: "Widget.tsx", added: 1, removed: 0, preview: "+ spinner" }], tests: [{ command: "pnpm run typecheck", exitCode: 0, output: "ok" }] });
      if (route === "/status") return reply({ agent: "stopped", heartbeat: "stopped", monthlyEstimatedUsd: 0, monthlyLimitUsd: 5, dailyEstimatedUsd: 0, reason: "blocked" });
      return reply([]);
    });
    vi.stubGlobal("fetch", fetcher);
    render(<HashRouter><App /></HashRouter>);
    fireEvent.click(screen.getByTestId("nav-code"));
    expect((await screen.findAllByText(/Widget\.tsx/)).length).toBeGreaterThan(0);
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

  it("shows the git branch and asks before creating a commit", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const route = String(input).slice(String(input).indexOf("/api") + 4);
      if (route === "/mode") return reply({ mode: "simple" });
      if (route === "/code/workspace") return reply({ root: "C:\\dev\\nova" });
      if (route === "/code/tree") return reply({ nodes: [{ name: "Widget.tsx", path: "Widget.tsx", kind: "file", bytes: 24, children: [] }] });
      if (route === "/code/context") return reply({ paths: [], tokens: 0, budget: 6000, files: [], omitted: [] });
      if (route === "/code/git") return reply({ available: true, branch: "main", files: [{ path: "Widget.tsx", status: "M" }], commits: [{ hash: "abc1234", subject: "feat: start", date: "2026-01-01T00:00:00Z" }], skipped: [] });
      if (route === "/code/git/commit") return reply({ hash: "def5678", message: "fix: update Widget.tsx", files: ["Widget.tsx"], skipped: [] });
      if (route === "/status") return reply({ agent: "stopped", heartbeat: "stopped", monthlyEstimatedUsd: 0, monthlyLimitUsd: 5, dailyEstimatedUsd: 0, reason: "blocked" });
      return reply([]);
    });
    vi.stubGlobal("fetch", fetcher);
    render(<HashRouter><App /></HashRouter>);
    fireEvent.click(screen.getByTestId("nav-code"));
    expect((await screen.findByTestId("code-git-branch")).textContent).toContain("main");
    expect(screen.getByTestId("code-git-mark-Widget.tsx").textContent).toBe("M");
    expect(screen.getByTestId("code-git-commit-abc1234").textContent).toContain("feat: start");
    fireEvent.change(screen.getByTestId("code-commit-message"), { target: { value: "fix: update Widget.tsx" } });
    const commitForm = screen.getByTestId("code-commit-message").closest("form");
    if (!commitForm) throw new Error("Commit-Formular fehlt.");
    fireEvent.submit(commitForm);
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith("/code/git/commit"))).toBe(false);
    fireEvent.submit(commitForm);
    expect(await screen.findByText(/def5678/)).toBeTruthy();
    const call = fetcher.mock.calls.find(([url]) => String(url).endsWith("/code/git/commit"));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ message: "fix: update Widget.tsx", confirmed: true });
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("asks before an install and sends the matching risk", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const fetcher = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const route = String(input).slice(String(input).indexOf("/api") + 4);
      if (route === "/mode") return reply({ mode: "simple" });
      if (route === "/code/workspace") return reply({ root: "C:\\dev\\nova" });
      if (route === "/code/tree") return reply({ nodes: [] });
      if (route === "/code/context") return reply({ paths: [], tokens: 0, budget: 6000, files: [], omitted: [] });
      if (route === "/code/git") return reply({ available: false, branch: "", files: [], commits: [], skipped: [] });
      if (route === "/code/plan") return reply({ command: "pnpm install", risk: "install" });
      if (route === "/code/exec") return reply({ command: "pnpm install", exitCode: 0, output: "added", risk: "install", timedOut: false });
      if (route === "/status") return reply({ agent: "stopped", heartbeat: "stopped", monthlyEstimatedUsd: 0, monthlyLimitUsd: 5, dailyEstimatedUsd: 0, reason: "blocked" });
      return reply([]);
    });
    vi.stubGlobal("fetch", fetcher);
    render(<HashRouter><App /></HashRouter>);
    fireEvent.click(screen.getByTestId("nav-code"));
    const input = await screen.findByTestId("code-command");
    fireEvent.change(input, { target: { value: "pnpm install" } });
    await waitFor(() => expect((screen.getByTestId("code-command-run") as HTMLButtonElement).disabled).toBe(false));
    const commandForm = input.closest("form");
    if (!commandForm) throw new Error("Befehlsformular fehlt.");
    fireEvent.submit(commandForm);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith("/code/exec"))).toBe(false);
    await waitFor(() => expect((screen.getByTestId("code-command-run") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.submit(commandForm);
    expect(await screen.findByTestId("code-command-output")).toBeTruthy();
    expect(screen.getByTestId("code-command-output").textContent).toContain("added");
    const call = fetcher.mock.calls.find(([url]) => String(url).endsWith("/code/exec"));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ command: "pnpm install", confirmed: true, risk: "install" });
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("puts a natively chosen folder into the workspace field and applies it", async () => {
    const pickDirectory = vi.fn(async () => "C:\\dev\\picked");
    (window as Window & { novaDesktop?: { pickDirectory: () => Promise<string> } }).novaDesktop = { pickDirectory };
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const route = String(input).slice(String(input).indexOf("/api") + 4);
      if (route === "/mode") return reply({ mode: "simple" });
      if (route === "/code/workspace" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { root?: string };
        return reply({ root: body.root ?? "" });
      }
      if (route === "/code/workspace") return reply({ root: "" });
      if (route === "/code/tree") return reply({ nodes: [] });
      if (route === "/code/context") return reply({ paths: [], tokens: 0, budget: 6000, files: [], omitted: [] });
      if (route === "/status") return reply({ agent: "stopped", heartbeat: "stopped", monthlyEstimatedUsd: 0, monthlyLimitUsd: 5, dailyEstimatedUsd: 0, reason: "blocked" });
      return reply([]);
    });
    vi.stubGlobal("fetch", fetcher);
    render(<HashRouter><App /></HashRouter>);
    fireEvent.click(screen.getByTestId("nav-code"));
    const field = await screen.findByTestId("code-workspace");
    expect(screen.queryByText(/Absoluter Pfad zu deinem Projekt/)).toBeNull();
    expect(screen.queryByText(/Beschreibe eine Programmieraufgabe/)).toBeNull();
    expect(screen.queryByText(/Nur Lesen, Tests/)).toBeNull();
    fireEvent.mouseEnter(screen.getByTestId("workspace-hint"));
    expect(screen.getByRole("tooltip").textContent).toContain("Absoluter Pfad zu deinem Projekt");
    fireEvent.mouseLeave(screen.getByTestId("workspace-hint"));
    fireEvent.click(screen.getByTestId("code-open-folder"));
    await waitFor(() => expect((field as HTMLTextAreaElement).value).toBe("C:\\dev\\picked"));
    expect(screen.queryByTestId("workspace-grant")).toBeNull();
    const saved = fetcher.mock.calls.find(([url, init]) => String(url).endsWith("/code/workspace") && (init as RequestInit | undefined)?.method === "POST");
    expect(JSON.parse(String((saved?.[1] as RequestInit | undefined)?.body))).toEqual({ root: "C:\\dev\\picked", confirmed: true });
    fireEvent.click(field);
    await waitFor(() => expect(pickDirectory).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByTestId("terminal-hint"));
    expect(screen.getByRole("tooltip").textContent).toContain("Nur Lesen, Tests");
    delete (window as Window & { novaDesktop?: unknown }).novaDesktop;
  });
});
