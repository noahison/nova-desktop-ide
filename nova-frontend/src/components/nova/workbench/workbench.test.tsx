import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { HashRouter } from "react-router-dom";
import App from "@/App";

function reply(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

describe("workbench shell", () => {
  it("shows labeled menus and switches to the agents window", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ mode: "simple" })));
    render(<HashRouter><App /></HashRouter>);
    expect(screen.getByTestId("menu-file").textContent).toContain("Datei");
    expect(screen.getByTestId("menu-file").textContent).toContain("Alt+F");
    expect(screen.getByTestId("perspective-toggle").textContent).toContain("Agents Window");
    expect(screen.getByTestId("sidebar")).toBeTruthy();
    expect(screen.getByTestId("status-bar")).toBeTruthy();
    fireEvent.click(screen.getByTestId("menu-view"));
    expect(screen.getByTestId("menu-item-sidebar").textContent).toContain("Strg+B");
    fireEvent.click(screen.getByTestId("perspective-toggle"));
    expect(screen.getByTestId("agents-window")).toBeTruthy();
    expect(screen.getByTestId("perspective-toggle").textContent).toContain("Workbench");
    fireEvent.click(screen.getByTestId("perspective-toggle"));
    expect(screen.getByTestId("main-content")).toBeTruthy();
    fireEvent.click(screen.getByTestId("nav-settings"));
    expect(await screen.findByTestId("settings-search")).toBeTruthy();
    expect(screen.getByTestId("settings-category-agents").textContent).toContain("Agents");
    expect(screen.getByTestId("open-customize")).toBeTruthy();
  });
});
