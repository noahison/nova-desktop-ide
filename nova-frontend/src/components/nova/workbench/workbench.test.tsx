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
    const menuOrder = ["nav-home", "menu-file", "menu-view", "menu-edit", "menu-terminal", "menu-help"].map((id) => screen.getByTestId(id));
    expect(menuOrder[0].textContent).toContain("Nova Übersicht");
    for (let index = 1; index < menuOrder.length; index += 1) {
      expect(menuOrder[index - 1].compareDocumentPosition(menuOrder[index]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(screen.getByTestId("explorer-tree")).toBeTruthy();
    const rootHint = screen.getByTestId("explorer-root");
    expect(rootHint.textContent).toContain("Arbeitsordner erforderlich");
    expect(rootHint.textContent).toContain("Lege im Code-Agent einen Arbeitsordner fest.");
    expect(rootHint.className).not.toContain("truncate");
    expect(rootHint.querySelector(".truncate")).toBeNull();
    expect(screen.queryByTestId("global-search")).toBeNull();
    fireEvent.click(screen.getByTestId("sidebar-tab-search"));
    expect(screen.getByTestId("global-search")).toBeTruthy();
    expect(screen.getByTestId("search-empty").textContent).toContain("Suche im Arbeitsbereich");
    expect(screen.getByTestId("sidebar-search-shortcut").textContent).toContain("Strg+K");
    expect(screen.queryByTestId("explorer-tree")).toBeNull();
    fireEvent.click(screen.getByTestId("sidebar-tab-git"));
    expect(screen.getByTestId("git-empty").textContent).toContain("Git-Diffs");
    expect(screen.getByTestId("git-empty").textContent).toContain("Arbeitsordner festlegen");
    fireEvent.click(screen.getByTestId("sidebar-tab-explorer"));
    expect(screen.getByTestId("explorer-tree")).toBeTruthy();
    expect(screen.getByTestId("menu-file").textContent).toContain("Datei");
    expect(screen.getByTestId("menu-file").textContent).toContain("Alt+F");
    expect(screen.getByTestId("perspective-toggle").textContent).toContain("Agents Window");
    expect(screen.getByTestId("sidebar")).toBeTruthy();
    expect(screen.getByTestId("status-bar")).toBeTruthy();
    fireEvent.click(screen.getByTestId("menu-view"));
    const overlay = screen.getByTestId("menu-item-sidebar").closest("[data-menu-overlay]");
    expect(overlay?.parentElement).toBe(document.body);
    expect((overlay as HTMLElement).style.position).toBe("fixed");
    expect(screen.getByTestId("menu-item-sidebar").textContent).toContain("Strg+B");
    expect(screen.getByTestId("options-search-hint").textContent).toContain("Suche:");
    expect(screen.getByTestId("options-search-hint").textContent).toContain("Strg + K");
    fireEvent.click(screen.getByTestId("perspective-toggle"));
    expect(screen.getByTestId("agents-window")).toBeTruthy();
    expect(screen.getByTestId("perspective-toggle").textContent).toContain("Workbench");
    fireEvent.click(screen.getByTestId("perspective-toggle"));
    expect(screen.getByTestId("main-content")).toBeTruthy();
    fireEvent.click(screen.getByTestId("nav-settings"));
    expect(await screen.findByTestId("settings-search")).toBeTruthy();
    expect(screen.getByTestId("settings-search-shortcut").textContent).toContain("Strg+K");
    expect(screen.getByTestId("settings-category-agents").textContent).toContain("Agents");
    expect(screen.getByTestId("settings-category-general").getAttribute("aria-current")).toBe("true");
    expect(screen.getByTestId("settings-section-general")).toBeTruthy();
    expect(screen.queryByTestId("open-customize")).toBeNull();
    expect(screen.queryByTestId("settings-section-voice")).toBeNull();

    fireEvent.click(screen.getByTestId("settings-category-agents"));
    expect(screen.getByTestId("open-customize")).toBeTruthy();
    expect(screen.getByTestId("settings-category-agents").getAttribute("aria-current")).toBe("true");
    expect(screen.queryByTestId("settings-section-general")).toBeNull();

    for (const [id, title] of [
      ["voice", "Sprache und Whisper"],
      ["git", "Quellcodeverwaltung"],
      ["browser", "Browser und Netz"],
      ["rag", "Smart RAG"],
      ["security", "Sicherheit und Policies"],
    ] as const) {
      fireEvent.click(screen.getByTestId(`settings-category-${id}`));
      expect(screen.getByTestId(`settings-section-${id}`).textContent).toContain(title);
      expect(screen.getByTestId(`settings-category-${id}`).getAttribute("aria-current")).toBe("true");
      expect(screen.queryByTestId("open-customize")).toBeNull();
      expect(screen.queryByTestId("settings-section-general")).toBeNull();
    }

    fireEvent.change(screen.getByTestId("settings-search"), { target: { value: "Whisper" } });
    expect(screen.getByTestId("settings-section-voice").textContent).toContain("Sprache und Whisper");
    expect(screen.queryByTestId("settings-section-security")).toBeNull();
    fireEvent.change(screen.getByTestId("settings-search"), { target: { value: "Harness" } });
    expect(screen.getByTestId("open-customize")).toBeTruthy();
    expect(screen.getByTestId("settings-section-agents").textContent).toContain("Agenten und Harnesses");
    expect(screen.queryByTestId("settings-section-voice")).toBeNull();
    fireEvent.click(screen.getByTestId("settings-category-voice"));
    expect((screen.getByTestId("settings-search") as HTMLInputElement).value).toBe("");
    expect(screen.queryByTestId("open-customize")).toBeNull();
    expect(screen.getByTestId("settings-section-voice").textContent).toContain("Sprache und Whisper");
  });

  it("closes the model menu on an outside click or Escape and opens more models", () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ mode: "simple" })));
    render(<HashRouter><App /></HashRouter>);
    fireEvent.click(screen.getByTestId("top-model"));
    expect(screen.getByTestId("top-model-menu").textContent).toContain("Mehr Modelle...");
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId("top-model-menu")).toBeNull();
    fireEvent.click(screen.getByTestId("top-model"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("top-model-menu")).toBeNull();
    fireEvent.click(screen.getByTestId("top-model"));
    fireEvent.click(screen.getByTestId("top-model-more"));
    const library = screen.getByTestId("model-library-panel");
    expect(library.textContent).toContain("Llama 3.3");
    expect(library.textContent).toContain("Gemma 4");
    expect(library.textContent).toContain("Hugging Face GGUF-Katalog");
    expect(screen.queryByTestId("top-model-menu")).toBeNull();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId("model-library-panel")).toBeNull();
  });
});
