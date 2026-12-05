import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Lock, Search } from "lucide-react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { Toaster } from "@/components/ui/sonner";
import CelebrationLayer from "@/components/nova/Celebration";
import OnboardingTour from "@/components/OnboardingTour";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/nova/primitives";
import { LocalWelcome, RuntimeProvider, RuntimeSetup } from "@/components/nova/RuntimeControls";
import SystemDictation from "@/components/nova/SystemDictation";
import AgentPanel from "@/components/nova/workbench/AgentPanel";
import DockPanel from "@/components/nova/workbench/DockPanel";
import EditorSurface from "@/components/nova/workbench/EditorSurface";
import ExplorerSidebar from "@/components/nova/workbench/ExplorerSidebar";
import MenuBar from "@/components/nova/workbench/MenuBar";
import StatusBar from "@/components/nova/workbench/StatusBar";
import { useMode } from "@/lib/mode";
import { NAV, type NavItem } from "@/lib/nav";
import { useWorkbench, WorkbenchProvider } from "@/lib/workbench";
import { useMagneticHover } from "@/lib/magnetic-hover";
import { CHORDS, formatShortcut } from "@/lib/workbench-format";

export default function AppShell() {
  return (
    <RuntimeProvider>
      <WorkbenchProvider>
        <Shell />
      </WorkbenchProvider>
    </RuntimeProvider>
  );
}

function Shell() {
  useMagneticHover();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const { error } = useMode();
  const bench = useWorkbench();
  const workbench = bench.perspective === "workbench";
  const showSidebar = workbench && bench.sidebarOpen;
  const showDock = workbench && bench.dockOpen;
  const showAgent = !workbench || bench.agentOpen;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex h-screen min-h-0 flex-col overflow-hidden bg-page text-ink">
      <MenuBar onSearch={() => setPaletteOpen(true)} />
      <RuntimeSetup />
      <LocalWelcome />
      {error ? <p role="alert" className="border-b border-line px-3 py-1 text-[12px] text-err">{error}</p> : null}
      <div className="min-h-0 flex-1">
        <Group orientation="horizontal" className="h-full" id="wb-columns" style={{ height: "100%", overflow: "hidden" }}>
          {showSidebar ? (
            <Panel id="wb-sidebar" defaultSize="20%" minSize="12%" maxSize="36%" style={{ overflow: "hidden" }}>
              <ExplorerSidebar />
            </Panel>
          ) : null}
          {showSidebar ? <Separator id="sidebar-gap" className="w-3 bg-page" style={{ width: 12 }} /> : null}
          <Panel id="wb-center" minSize="24%" style={{ overflow: "hidden" }}>
            <Group orientation="vertical" className="h-full" id="wb-rows" style={{ height: "100%", overflow: "hidden" }}>
              <Panel id="wb-editor" minSize="30%" style={{ overflow: "hidden" }}>
                <EditorSurface />
              </Panel>
              {showDock ? <Separator className="bg-line" /> : null}
              {showDock ? (
                <Panel id="wb-dock" defaultSize="26%" minSize="12%" maxSize="48%" style={{ overflow: "hidden" }}>
                  <DockPanel />
                </Panel>
              ) : null}
            </Group>
          </Panel>
          {showAgent ? <Separator className="bg-line" /> : null}
          {showAgent ? (
            <Panel id="wb-agent" defaultSize="28%" minSize="18%" maxSize="42%" style={{ overflow: "hidden" }}>
              <AgentPanel />
            </Panel>
          ) : null}
        </Group>
      </div>
      <StatusBar />
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <OnboardingTour hidden />
      <SystemDictation />
      <Toaster position="bottom-right" />
      <CelebrationLayer />
    </div>
  );
}

function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (next: boolean) => void }) {
  const { t, i18n } = useTranslation();
  const { isPro, setMode } = useMode();
  const bench = useWorkbench();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const items = NAV.filter((item) => {
    const label = t(`nav.${item.id}`);
    const hint = t(`nav.${item.id}Hint`);
    const needle = query.toLowerCase();
    return label.toLowerCase().includes(needle) || hint.toLowerCase().includes(needle);
  });
  const go = (item: NavItem) => {
    if (item.pro && !isPro) setMode("pro");
    bench.setPerspective("workbench");
    bench.setEditorTab("page");
    navigate(item.path);
    onOpenChange(false);
    setQuery("");
  };
  const startTour = (kind: "standard" | "pro") => {
    window.dispatchEvent(new CustomEvent("nova-start-tour", { detail: kind }));
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="max-w-lg gap-0 overflow-hidden rounded-md border border-line bg-panel p-0 shadow-none ring-0" data-testid="command-palette">
        <DialogTitle className="sr-only">{t("shell.paletteTitle")}</DialogTitle>
        <div className="flex items-center gap-2 border-b border-line px-3">
          <Search className="size-3.5 text-ink-3" strokeWidth={1.6} />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={`${t("shell.palettePlaceholder")} · ${formatShortcut(i18n.language, CHORDS.palette)}`}
            className="search-field h-10 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3"
            data-testid="command-palette-input"
            onKeyDown={(event) => { if (event.key === "Enter" && items[0]) go(items[0]); }}
          />
          <Kbd>esc</Kbd>
        </div>
        <div className="max-h-80 overflow-y-auto p-1">
          {items.length === 0 ? <div className="px-3 py-6 text-[13px] text-ink-3">{t("shell.paletteEmpty")}</div> : null}
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => go(item)}
                data-testid={`command-item-${item.id}`}
                className="flex w-full items-center gap-3 rounded-sm px-2 py-1.5 text-left text-[13px] text-ink-2 transition-colors hover:bg-raised hover:text-ink"
              >
                <Icon className="size-3.5 text-ink-3" strokeWidth={1.6} />
                <span className="text-ink">{t(`nav.${item.id}`)}</span>
                <span className="truncate font-mono text-[11px] text-ink-3">{t(`nav.${item.id}Hint`)}</span>
                {item.pro ? <span className="ml-auto font-mono text-[10px] uppercase tracking-widest text-ink-3">Pro</span> : null}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2 border-t border-line px-2 py-1.5">
          <button type="button" className="rounded-sm px-2 py-1 text-[12px] text-ink-2 hover:bg-raised hover:text-ink" onClick={() => startTour("standard")}>{t("tour.standard")}</button>
          {isPro ? <button type="button" className="rounded-sm px-2 py-1 text-[12px] text-ink-2 hover:bg-raised hover:text-ink" onClick={() => startTour("pro")}>{t("tour.pro")}</button> : null}
          <span className="ml-auto font-mono text-[10px] text-ink-3">{i18n.language.startsWith("en") ? "Ctrl+K" : "Strg+K"}</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ProOnly({ children, label }: { children: ReactNode; label: string }) {
  const { t } = useTranslation();
  const { isPro, setMode } = useMode();
  if (isPro) return <>{children}</>;
  return (
    <div className="flex min-h-[60vh] items-center animate-fade-up" data-testid="pro-gate">
      <div className="max-w-md">
        <div className="mb-4 grid size-8 place-items-center border border-line bg-panel">
          <Lock className="size-3.5 text-ink-2" strokeWidth={1.6} />
        </div>
        <div className="mb-2 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-3">{t("shell.proEyebrow")}</div>
        <h1 className="text-[15px] font-medium leading-tight">{t("shell.proTitle", { label })}</h1>
        <p className="mt-2 text-[13px] leading-5 text-ink-2">{t("shell.proBody")}</p>
        <button
          type="button"
          onClick={() => setMode("pro")}
          data-testid="pro-gate-switch-button"
          className="mt-4 inline-flex h-8 items-center rounded-md bg-ink px-3 text-[13px] font-medium text-page transition-colors hover:bg-white"
        >
          {t("shell.proSwitch")}
        </button>
      </div>
    </div>
  );
}
