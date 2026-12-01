import fs from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { acceptHighlightScript, clickExpression, isSafePageUrl, typeExpression } from "../../electron/browser-page.js";
import { checkBrowserUrl } from "../core/browser-policy.js";
import { describeElements, parseInteractiveNodes } from "../infrastructure/browser/dom-parser.js";
import { highlightPlan, renderHighlightScript } from "../infrastructure/browser/highlighter.js";
import { BrowserController, type BrowserTransport } from "../infrastructure/browser/browser-controller.js";
import { runBrowserAgent, type BrowserTurn } from "../infrastructure/browser/browser-agent-loop.js";
import { createDesktopServer } from "../desktop-server.js";
import type { LocalProvider } from "../local-provider.js";

const SECRET = "secret-password-zz";

function node(uid: string, inputType = ""): Record<string, unknown> {
  return { uid, role: inputType === "password" ? "textbox" : "button", name: inputType === "password" ? "Passwort" : "OK", tag: inputType === "password" ? "input" : "button", inputType, x: 8, y: 12, width: 40, height: 16 };
}

function memoryTransport(elements: Record<string, unknown>[]): BrowserTransport & { typed: string[] } {
  const typed: string[] = [];
  return {
    available: true,
    typed,
    navigate: async () => undefined,
    collect: async () => ({ url: "https://example.com/login", title: "Login", elements, cookie: "session=abc", password: "nope" }),
    highlight: async () => undefined,
    click: async () => undefined,
    type: async (_uid, text) => { typed.push(text); },
    scroll: async () => undefined,
    extractText: async () => "Sichtbarer Seitentext",
    close: async () => undefined,
  };
}

describe("browser DOM parser and highlighter", () => {
  it("numbers visible controls and drops cookies, hidden nodes and unsafe urls", () => {
    const elements = parseInteractiveNodes({
      cookie: "session=abc",
      elements: [node("n0"), node("n1", "password"), { uid: "../x", role: "button", name: "bad", tag: "button", inputType: "", x: 1, y: 1, width: 2, height: 2 }, { uid: "n2", role: "button", name: "zero", tag: "button", inputType: "", x: 0, y: 0, width: 0, height: 4 }],
    });
    expect(elements.map((item) => [item.index, item.uid, item.password])).toEqual([[1, "n0", false], [2, "n1", true]]);
    expect(JSON.stringify(elements)).not.toContain("session=abc");
    expect(describeElements(elements, "https://example.com/login")).toContain("[2] password \"Passwort\"");
    expect(describeElements(elements, "https://example.com/login")).not.toContain(SECRET);
    const script = renderHighlightScript(highlightPlan(elements));
    expect(script.startsWith("/* nova-browser-highlight */")).toBe(true);
    expect(script).toContain("data-nova-badge");
    expect(script).toContain('"uid":"n1"');
    expect(script).not.toContain("document.cookie");
    expect(acceptHighlightScript(script)).toBe(true);
    expect(acceptHighlightScript(`${script}\ndocument.cookie`)).toBe(false);
    expect(checkBrowserUrl("javascript:alert(1)")).toBe("blocked");
    expect(checkBrowserUrl("https://user:pass@example.com")).toBe("credentials");
    expect(checkBrowserUrl("https://example.com/path")).toBeNull();
    expect(isSafePageUrl("file:///etc/passwd")).toBe(false);
    expect(isSafePageUrl("https://example.com")).toBe(true);
    expect(clickExpression("n1")).toContain("data-nova-uid");
    expect(clickExpression("n1\";alert(1)")).toBeNull();
    expect(typeExpression("n1", SECRET)).toContain(JSON.stringify(SECRET));
    expect(typeExpression("n1", SECRET)).not.toContain("document.cookie");
  });
});

describe("browser agent loop", () => {
  it("types into a password field without returning the secret", async () => {
    const transport = memoryTransport([node("n0"), node("n1", "password")]);
    const controller = new BrowserController(transport);
    const turns: BrowserTurn[] = [
      { content: "", toolCalls: [{ id: "1", type: "function", function: { name: "browser_navigate", arguments: JSON.stringify({ url: "https://example.com/login" }) } }] },
      { content: "", toolCalls: [{ id: "2", type: "function", function: { name: "browser_type", arguments: JSON.stringify({ element_index: 2, text: SECRET }) } }] },
      { content: "fertig", toolCalls: [] },
    ];
    const result = await runBrowserAgent({
      task: "Melde dich an",
      controller,
      complete: async () => turns.shift() ?? { content: "fertig", toolCalls: [] },
    });
    expect(result.answer).toBe("fertig");
    expect(result.steps.map((step) => step.tool)).toEqual(["browser_navigate", "browser_type"]);
    expect(transport.typed).toEqual([SECRET]);
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(JSON.stringify(result)).not.toContain("session=abc");
    await expect(controller.navigate("javascript:alert(1)")).rejects.toThrow(/nicht erlaubt/);
  });
});

describe("desktop browser route", () => {
  const dirs: string[] = [];
  let server: Server | undefined;
  const token = "f".repeat(64);
  afterEach(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  function launch(complete: LocalProvider["complete"], transport: BrowserTransport) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-browser-"));
    dirs.push(dir);
    const factory = vi.fn().mockImplementation(() => ({ model: "qwen2.5-3b-instruct", getMonthlyEstimate: () => 0, complete } as LocalProvider));
    server = createDesktopServer(token, { dataDir: dir, browserTransport: transport, providerFactory: factory as unknown as typeof import("../local-provider.js").createLocalOpenRouterProvider });
    return new Promise<{ request: (route: string, method?: string, body?: unknown) => Promise<Response> }>((resolve) => {
      server!.listen(0, "127.0.0.1", () => {
        const origin = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
        const request = (route: string, method = "GET", body?: unknown) => fetch(`${origin}/${token}/api${route}`, method === "GET" ? {} : { method, headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
        resolve({ request });
      });
    });
  }

  it("runs the tool loop through the active provider and keeps secrets out of logs", async () => {
    const transport = memoryTransport([node("n0"), node("n1", "password")]);
    const calls = [
      { content: "", tool_calls: [{ id: "1", type: "function", function: { name: "browser_navigate", arguments: JSON.stringify({ url: "https://example.com/login" }) } }] },
      { content: "", tool_calls: [{ id: "2", type: "function", function: { name: "browser_type", arguments: JSON.stringify({ element_index: 2, text: SECRET }) } }] },
      { content: "fertig", tool_calls: [] },
    ];
    const complete = vi.fn().mockImplementation(async () => ({ completion: { choices: [{ message: calls.shift() }] }, estimatedMonthlySpendUsd: 0 }));
    const { request } = await launch(complete as unknown as LocalProvider["complete"], transport);
    const response = await request("/browser/task", "POST", { task: "Melde dich an" });
    const body = await response.json() as { answer: string; steps: { tool: string }[] };
    expect(response.status).toBe(200);
    expect(body.answer).toBe("fertig");
    expect(body.steps.map((step) => step.tool)).toEqual(["browser_navigate", "browser_type"]);
    expect(JSON.stringify(body)).not.toContain(SECRET);
    expect(JSON.stringify(await (await request("/logs")).json())).not.toContain(SECRET);
    expect(JSON.stringify(await (await request("/logs")).json())).toContain("Browser-Auftrag abgeschlossen");
    expect((await request("/browser/task", "POST", { task: "x", extra: true })).status).toBe(400);
  });

  it("blocks a provider switch while the browser task is running", async () => {
    let finish = () => {};
    const complete = vi.fn().mockImplementation(() => new Promise((resolve) => { finish = () => resolve({ completion: { choices: [{ message: { content: "fertig", tool_calls: [] } }] }, estimatedMonthlySpendUsd: 0 }); }));
    const { request } = await launch(complete as unknown as LocalProvider["complete"], memoryTransport([node("n0")]));
    const pending = request("/browser/task", "POST", { task: "Schau nach" });
    await vi.waitFor(() => expect(complete).toHaveBeenCalled());
    expect((await request("/inference/mode", "POST", { mode: "local" })).status).toBe(409);
    finish();
    expect((await pending).status).toBe(200);
  });

  it("reports a missing browser without calling a provider", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-browser-off-"));
    dirs.push(dir);
    const factory = vi.fn();
    server = createDesktopServer(token, { dataDir: dir, providerFactory: factory as unknown as typeof import("../local-provider.js").createLocalOpenRouterProvider });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const response = await fetch(`${origin}/${token}/api/browser/task`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ task: "Öffne eine Seite" }) });
    expect(response.status).toBe(503);
    expect(factory).not.toHaveBeenCalled();
  });
});
