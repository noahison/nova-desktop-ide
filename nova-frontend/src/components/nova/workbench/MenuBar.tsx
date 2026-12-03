import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, useNavigate } from "react-router-dom";
import LanguageSelect from "@/components/LanguageSelect";
import { useOptionalRuntime } from "@/components/nova/RuntimeControls";
import { apiGet } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useMode } from "@/lib/mode";
import { NAV } from "@/lib/nav";
import { useWorkbench } from "@/lib/workbench";
import { baseName, CHORDS, formatShortcut, isTypingTarget, matchChord, readRoot } from "@/lib/workbench-format";

const QUICK = [
  { id: "dashboard", path: "/", chord: CHORDS.dashboard },
  { id: "chat", path: "/chat", chord: CHORDS.chat },
  { id: "code", path: "/code", chord: CHORDS.code },
  { id: "automation", path: "/automation", chord: CHORDS.automation },
  { id: "monitor", path: "/monitor", chord: CHORDS.monitor },
] as const;

export default function MenuBar({ onSearch }: { onSearch: () => void }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { isPro, setMode, mode, loading, error } = useMode();
  const bench = useWorkbench();
  const barRef = useRef<HTMLElement>(null);
  const language = i18n.language;
  const shortcut = (chord: string) => formatShortcut(language, chord);
  const [workspace, setWorkspace] = useState("");
  useEffect(() => {
    let live = true;
    apiGet<unknown>("/code/workspace").then((body) => { if (live) setWorkspace(readRoot(body)); }).catch(() => { if (live) setWorkspace(""); });
    return () => { live = false; };
  }, []);

  function showPage(path: string) {
    bench.setPerspective("workbench");
    bench.setEditorTab("page");
    bench.setOpenMenu(null);
    navigate(path);
  }

  useEffect(() => {
    if (!bench.openMenu) return;
    const close = (event: MouseEvent) => {
      if (barRef.current?.contains(event.target as Node)) return;
      bench.setOpenMenu(null);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [bench.openMenu, bench.setOpenMenu]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { bench.setOpenMenu(null); return; }
      const typing = isTypingTarget(event.target);
      if (matchChord(event, CHORDS.sidebar)) { event.preventDefault(); bench.toggleSidebar(); return; }
      if (matchChord(event, CHORDS.dock)) { event.preventDefault(); bench.toggleDock(); return; }
      if (matchChord(event, CHORDS.agent)) { event.preventDefault(); bench.toggleAgent(); return; }
      if (matchChord(event, CHORDS.perspective)) { event.preventDefault(); bench.togglePerspective(); return; }
      if (matchChord(event, CHORDS.terminal)) { event.preventDefault(); bench.focusTerminal(); return; }
      if (matchChord(event, CHORDS.settings)) { event.preventDefault(); showPage("/settings"); return; }
      if (typing) return;
      const menus = [
        ["file", CHORDS.file],
        ["edit", CHORDS.edit],
        ["view", CHORDS.view],
        ["terminal", CHORDS.terminalMenu],
        ["help", CHORDS.help],
      ] as const;
      for (const [id, chord] of menus) {
        if (matchChord(event, chord)) {
          event.preventDefault();
          bench.setOpenMenu(bench.openMenu === id ? null : id);
          return;
        }
      }
      if (matchChord(event, CHORDS.dashboard)) { event.preventDefault(); showPage("/"); return; }
      if (matchChord(event, CHORDS.chat)) { event.preventDefault(); showPage("/chat"); return; }
      if (matchChord(event, CHORDS.code)) { event.preventDefault(); showPage("/code"); return; }
      if (matchChord(event, CHORDS.automation)) { event.preventDefault(); showPage("/automation"); return; }
      if (matchChord(event, CHORDS.monitor)) { event.preventDefault(); showPage("/monitor"); return; }
      if (matchChord(event, CHORDS.newThread)) {
        event.preventDefault();
        bench.setAgentOpen(true);
        window.dispatchEvent(new CustomEvent("nova-new-thread"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const goHome = (event: { preventDefault(): void; metaKey: boolean; ctrlKey: boolean; altKey: boolean; button: number }) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    showPage("/");
    const main = document.querySelector<HTMLElement>("[data-testid='main-content']");
    if (main) main.scrollTop = 0;
  };

  return (
    <header ref={barRef} className="grid h-9 shrink-0 grid-cols-[1fr_auto_1fr] items-center border-b border-line bg-page px-2" data-testid="top-bar">
      <div className="flex min-w-0 items-center gap-0.5">
        <NavLink
          to="/"
          end
          data-testid="nav-home"
          aria-label={t("shell.home")}
          title={t("shell.home")}
          onClick={goHome}
          className={({ isActive }) => cn("grid size-6 place-items-center font-mono text-[11px]", isActive ? "bg-amber-dim text-amber" : "text-ink-3 hover:text-ink")}
        >
          <span aria-hidden="true">N</span>
          <span className="sr-only">{t("shell.nova")}</span>
        </NavLink>
        <Menu id="file" label={t("workbench.menus.file")} shortcut={shortcut(CHORDS.file)}>
          <MenuItem testId="open-command-palette" shortcut={shortcut(CHORDS.palette)} onClick={onSearch}>{t("workbench.file.palette")}</MenuItem>
          <MenuItem testId="menu-item-code" shortcut={shortcut(CHORDS.code)} onClick={() => showPage("/code")}>{t("workbench.file.code")}</MenuItem>
          <MenuItem testId="menu-item-settings" shortcut={shortcut(CHORDS.settings)} onClick={() => showPage("/settings")}>{t("workbench.file.settings")}</MenuItem>
        </Menu>
        <Menu id="edit" label={t("workbench.menus.edit")} shortcut={shortcut(CHORDS.edit)}>
          <MenuItem testId="menu-item-edit-palette" shortcut={shortcut(CHORDS.palette)} onClick={onSearch}>{t("workbench.edit.palette")}</MenuItem>
        </Menu>
        <Menu id="view" label={t("workbench.menus.view")} shortcut={shortcut(CHORDS.view)}>
          <MenuItem testId="menu-item-sidebar" shortcut={shortcut(CHORDS.sidebar)} onClick={() => { bench.toggleSidebar(); bench.setOpenMenu(null); }}>{t("workbench.view.sidebar")}</MenuItem>
          <MenuItem testId="menu-item-dock" shortcut={shortcut(CHORDS.dock)} onClick={() => { bench.toggleDock(); bench.setOpenMenu(null); }}>{t("workbench.view.dock")}</MenuItem>
          <MenuItem testId="menu-item-agent" shortcut={shortcut(CHORDS.agent)} onClick={() => { bench.toggleAgent(); bench.setPerspective("workbench"); bench.setOpenMenu(null); }}>{t("workbench.view.agent")}</MenuItem>
          <div className="px-3 py-2"><ModeSwitch mode={mode} loading={loading} setMode={setMode} /></div>
          <p className="px-3 pb-1 pt-1 font-mono text-[10px] uppercase tracking-widest text-ink-3">{t("workbench.view.pages")}</p>
          <nav aria-label={t("workbench.quickSwitcher")} className="pb-1">
            {NAV.map((item) => {
              const chord = QUICK.find((entry) => entry.id === item.id)?.chord ?? (item.id === "settings" ? CHORDS.settings : "");
              return (
                <NavLink
                  key={item.id}
                  to={item.path}
                  end={item.path === "/"}
                  data-testid={`nav-${item.id}`}
                  aria-label={t(`nav.${item.id}`)}
                  title={t(`nav.${item.id}Hint`)}
                  onClick={() => { if (item.pro && !isPro) setMode("pro"); bench.setPerspective("workbench"); bench.setEditorTab("page"); bench.setOpenMenu(null); }}
                  className={({ isActive }) => cn("flex items-center justify-between gap-4 px-3 py-1.5 text-[13px]", isActive ? "bg-amber-dim text-amber" : "text-ink-2 hover:bg-raised hover:text-ink")}
                >
                  <span className="truncate">{t(`nav.${item.id}`)}</span>
                  {chord ? <span className="shrink-0 font-mono text-[10px] text-ink-3">{shortcut(chord)}</span> : null}
                </NavLink>
              );
            })}
          </nav>
        </Menu>
        <Menu id="terminal" label={t("workbench.menus.terminal")} shortcut={shortcut(CHORDS.terminalMenu)}>
          <MenuItem testId="menu-item-terminal" shortcut={shortcut(CHORDS.terminal)} onClick={() => bench.focusTerminal()}>{t("workbench.dock.terminal")}</MenuItem>
          <MenuItem testId="menu-item-dock-toggle" shortcut={shortcut(CHORDS.dock)} onClick={() => { bench.toggleDock(); bench.setOpenMenu(null); }}>{t("workbench.view.dock")}</MenuItem>
        </Menu>
        <Menu id="help" label={t("workbench.menus.help")} shortcut={shortcut(CHORDS.help)}>
          <MenuItem testId="menu-item-tour" onClick={() => { window.dispatchEvent(new CustomEvent("nova-start-tour", { detail: "standard" })); bench.setOpenMenu(null); }}>{t("tour.standard")}</MenuItem>
          {isPro ? <MenuItem testId="menu-item-tour-pro" onClick={() => { window.dispatchEvent(new CustomEvent("nova-start-tour", { detail: "pro" })); bench.setOpenMenu(null); }}>{t("tour.pro")}</MenuItem> : null}
          <div className="px-3 py-2"><LanguageSelect /></div>
        </Menu>
        {error ? <p role="alert" className="sr-only">{error}</p> : null}
      </div>
      <p className="max-w-[24rem] truncate text-center font-mono text-[12px] text-ink-2" data-testid="breadcrumb-current">{workspace ? baseName(workspace) : t("workbench.noWorkspace")}</p>
      <div className="flex items-center justify-end gap-2">
        <TopModelSelect />
        <button type="button" data-testid="perspective-toggle" aria-label={t("workbench.perspective")} title={`${t("workbench.perspective")} · ${shortcut(CHORDS.perspective)}`} onClick={bench.togglePerspective} className="h-6 rounded-md bg-[#2F6BFF] px-2.5 text-[12px] font-medium text-white hover:bg-[#4C82FF]">{bench.perspective === "workbench" ? t("workbench.agentsWindow") : t("workbench.backToWorkbench")}</button>
      </div>
    </header>
  );
}

function TopModelSelect() {
  const { t } = useTranslation();
  const runtime = useOptionalRuntime();
  const models = runtime?.snapshot?.models ?? [];
  const value = runtime?.snapshot?.mode === "byok" ? "__cloud__" : runtime?.snapshot?.model?.id ?? "";
  function choose(id: string) {
    if (!runtime?.snapshot) return;
    if (id === "__cloud__") { void runtime.choose("byok"); return; }
    void runtime.configureModel(id).then(() => {
      if (runtime.snapshot?.mode !== "local") void runtime.choose("local");
    });
  }
  return (
    <select
      aria-label={t("workbench.agents.model")}
      data-testid="top-model"
      className="h-6 max-w-[14rem] truncate bg-transparent font-mono text-[11px] text-ink-2 outline-none"
      value={models.some((model) => model.id === value) || value === "__cloud__" ? value : ""}
      disabled={!runtime?.snapshot}
      onChange={(event) => choose(event.target.value)}
    >
      {!models.length ? <option value="">{runtime?.snapshot?.model?.label || t("workbench.agents.noModel")}</option> : null}
      {models.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
      <option value="__cloud__">{t("workbench.agents.cloud")}</option>
    </select>
  );
}

function ModeSwitch({ mode, loading, setMode }: { mode: "simple" | "pro"; loading: boolean; setMode: (next: "simple" | "pro") => void }) {
  const { t } = useTranslation();
  const options = [
    { value: "simple" as const, label: t("shell.simple") },
    { value: "pro" as const, label: t("shell.pro") },
  ];
  return (
    <div className="grid grid-cols-2 overflow-hidden rounded-sm border border-line" data-testid="mode-toggle" role="tablist" aria-label={t("shell.modeLabel")}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="tab"
          aria-selected={mode === option.value}
          aria-label={option.label}
          data-testid={`mode-toggle-${option.value}`}
          onClick={() => setMode(option.value)}
          disabled={loading}
          title={option.value === "pro" ? t("shell.modePro") : t("shell.modeSimple")}
          className={cn("h-6 px-1.5 text-[11px]", mode === option.value ? "bg-amber text-page" : "text-ink-2 hover:bg-raised hover:text-ink")}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function Menu({ id, label, shortcut, children }: { id: string; label: string; shortcut: string; children: ReactNode }) {
  const bench = useWorkbench();
  const open = bench.openMenu === id;
  return (
    <div className="relative">
      <button type="button" aria-expanded={open} aria-haspopup="menu" data-testid={`menu-${id}`} title={shortcut} onClick={() => bench.setOpenMenu(open ? null : id)} className={cn("h-7 px-2 text-[12px]", open ? "text-ink" : "text-ink-3 hover:text-ink")}>
        <span>{label}</span>
        <span className="sr-only">{shortcut}</span>
      </button>
      <div role="menu" className={open ? "absolute left-0 top-full z-50 mt-1 max-h-[70vh] min-w-64 overflow-y-auto border border-line bg-panel py-1" : "absolute h-px w-px overflow-hidden whitespace-nowrap [clip-path:inset(50%)]"}>{children}</div>
    </div>
  );
}

function MenuItem({ children, shortcut, onClick, testId }: { children: ReactNode; shortcut?: string; onClick: () => void; testId: string }) {
  return (
    <button type="button" role="menuitem" data-testid={testId} onClick={onClick} className="flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left text-[13px] text-ink hover:bg-raised">
      <span className="truncate">{children}</span>
      {shortcut ? <span className="shrink-0 font-mono text-[10px] text-ink-3">{shortcut}</span> : null}
    </button>
  );
}
