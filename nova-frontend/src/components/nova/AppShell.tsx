import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Search, ChevronRight, Lock, Command, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useSidebarPreference } from "@/lib/sidebar";
import { Toaster } from "@/components/ui/sonner";
import CelebrationLayer from "@/components/nova/Celebration";
import OnboardingTour from "@/components/OnboardingTour";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useMode, type Mode } from "@/lib/mode";
import { NAV, findNav, type NavItem } from "@/lib/nav";
import { Kbd } from "@/components/nova/primitives";
import LanguageSelect from "@/components/LanguageSelect";

function ModeSwitch() {
  const { t } = useTranslation();
  const { mode, setMode, loading, error } = useMode();
  const opts: { value: Mode; label: string }[] = [
    { value: "simple", label: t("shell.simple") },
    { value: "pro", label: t("shell.pro") },
  ];
  return (
    <div className="relative grid grid-cols-2 rounded-lg border border-line bg-page p-0.5" data-testid="mode-toggle" role="tablist" aria-label={t("shell.modeLabel")}>
      <span
        className={cn(
          "absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-md border border-line bg-raised transition-transform duration-200 ease-out",
          mode === "pro" && "translate-x-full",
        )}
        aria-hidden
      />
      {opts.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={mode === o.value}
          data-testid={`mode-toggle-${o.value}`}
          onClick={() => setMode(o.value)}
          disabled={loading}
          title={error ?? undefined}
          className={cn(
            "relative z-10 flex h-8 items-center justify-center gap-1.5 text-[13px] font-medium transition-colors duration-150",
            mode === o.value ? "text-ink" : "text-ink-3 hover:text-ink-2",
          )}
        >
          {o.value === "pro" && <span className={cn("size-1.5 rounded-full", mode === "pro" ? "bg-amber" : "bg-ink-3")} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

function NavRow({ item, collapsed }: { item: NavItem; collapsed: boolean }) {
  const { t } = useTranslation();
  const Icon = item.icon;
  const label = t(`nav.${item.id}`);
  return (
    <NavLink
      to={item.path}
      end={item.path === "/"}
      data-testid={`nav-${item.id}`}
      aria-label={label}
      title={label}
      className={({ isActive }) =>
        cn(
          "group relative flex h-11 items-center gap-3 rounded-lg px-2 text-[14.5px] transition-colors duration-150",
          isActive ? "bg-raised text-ink" : "text-ink-2 hover:bg-raised hover:text-ink",
        )
      }
    >
      {({ isActive }) => (
        <>
          {isActive && <span className="absolute -left-3 top-1/2 h-4 w-px -translate-y-1/2 bg-amber" />}
          <span className={cn("grid size-7 shrink-0 place-items-center rounded-lg border transition-colors duration-150", isActive ? "border-amber/30 bg-amber-dim text-amber" : "border-line bg-page/40 text-ink-3 group-hover:text-ink-2")}>
            <Icon className="size-[15px]" strokeWidth={1.75} />
          </span>
          {!collapsed && <span className="truncate">{label}</span>}
        </>
      )}
    </NavLink>
  );
}

function Sidebar({collapsed,loading,onToggle}: {collapsed:boolean;loading:boolean;onToggle:()=>void}) {
  const { t } = useTranslation();
  const { isPro, error } = useMode();
  const groups: NavItem["group"][] = ["workspace", "build", "operate", "system"];
  return (
    <aside id="tour-mode" className="flex h-screen flex-col border-r border-line bg-panel" data-testid="sidebar">
      <div className={cn("flex h-14 items-center gap-2 border-b border-line",collapsed ? "justify-center px-1" : "px-4")}> 
        <button type="button" title={t("shell.sidebarTitle")} aria-label={collapsed?t("shell.sidebarExpand"):t("shell.sidebarCollapse")} aria-expanded={!collapsed} disabled={loading} onClick={onToggle} className="shrink-0 rounded p-1 text-ink-2 hover:bg-raised">{collapsed?<PanelLeftOpen size={18}/>:<PanelLeftClose size={18}/>}</button>
        {!collapsed && <>
        <div className="grid size-6 place-items-center rounded-[5px] border border-amber/40 bg-amber-dim">
          <span className="block size-2 rotate-45 bg-amber" />
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-[15px] font-semibold tracking-[0.18em] text-ink">NOVA</span>
          <span className="text-[12px] text-ink-3">{t("shell.brand")}</span>
        </div>
        </>}
      </div>

      {!collapsed && <div className="px-4 pt-4">
        <ModeSwitch />
        {error && <p role="alert" className="mt-2 text-xs text-err">{error}</p>}
        <p className="mt-2 px-0.5 text-[12px] leading-relaxed text-ink-3" data-testid="mode-description">
          {isPro ? t("shell.modePro") : t("shell.modeSimple")}
        </p>
      </div>}

      <nav className={cn("mt-4 flex-1 overflow-y-auto pb-4",collapsed ? "px-2" : "px-4")}>
        {groups.map((g) => {
          const items = NAV.filter((n) => n.group === g && (isPro || !n.pro));
          if (!items.length) return null;
          return (
            <div key={g} className="mb-5 animate-fade-up">
              {!collapsed && <div className="micro-label mb-1.5 px-2.5 text-[10px]">{t(`shell.groups.${g}`)}</div>}
              <div className="flex flex-col gap-px">
                {items.map((n) => (
                  <NavRow key={n.id} item={n} collapsed={collapsed} />
                ))}
              </div>
            </div>
          );
        })}
      </nav>

      {!collapsed && <div className="border-t border-line px-5 py-4 text-xs text-ink-3">{t("shell.localFoot")}</div>}
    </aside>
  );
}

function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation();
  const { isPro, setMode } = useMode();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const items = NAV.filter((n) => {
    const label = t(`nav.${n.id}`);
    const hint = t(`nav.${n.id}Hint`);
    const query = q.toLowerCase();
    return label.toLowerCase().includes(query) || hint.toLowerCase().includes(query);
  });
  const go = (n: NavItem) => {
    if (n.pro && !isPro) setMode("pro");
    navigate(n.path);
    onOpenChange(false);
    setQ("");
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="max-w-lg gap-0 overflow-hidden border-line bg-panel p-0" data-testid="command-palette">
        <DialogTitle className="sr-only">{t("shell.paletteTitle")}</DialogTitle>
        <div className="flex items-center gap-2 border-b border-line px-4">
          <Search className="size-4 text-ink-3" strokeWidth={1.6} />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("shell.palettePlaceholder")}
            className="h-12 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-3"
            data-testid="command-palette-input"
            onKeyDown={(e) => {
              if (e.key === "Enter" && items[0]) go(items[0]);
            }}
          />
          <Kbd>esc</Kbd>
        </div>
        <div className="max-h-80 overflow-y-auto p-1.5">
          {items.length === 0 && <div className="px-3 py-6 text-[14px] text-ink-3">{t("shell.paletteEmpty")}</div>}
          {items.map((n) => {
            const Icon = n.icon;
            const label = t(`nav.${n.id}`);
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => go(n)}
                data-testid={`command-item-${n.id}`}
                className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-[14px] text-ink-2 transition-colors duration-100 hover:bg-raised hover:text-ink"
              >
                <Icon className="size-4 text-ink-3" strokeWidth={1.6} />
                <span className="text-ink">{label}</span>
                <span className="text-ink-3">{t(`nav.${n.id}Hint`)}</span>
                {n.pro && <span className="ml-auto text-[10px] uppercase tracking-widest text-amber">Pro</span>}
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TopBar({ onSearch }: { onSearch: () => void }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const current = findNav(pathname);
  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-line bg-page/90 px-8 backdrop-blur" data-testid="top-bar">
      <div className="flex min-w-0 items-center gap-2 text-[14px]">
        <span className="text-ink-3">NOVA</span>
        <ChevronRight className="size-3.5 text-ink-3" />
        <span className="text-ink-3">{t(`shell.groups.${current?.group ?? "workspace"}`)}</span>
        <ChevronRight className="size-3.5 text-ink-3" />
        <span className="truncate text-ink" data-testid="breadcrumb-current">{current ? t(`nav.${current.id}`) : t("shell.notFoundCrumb")}</span>
      </div>
      <div className="flex items-center gap-5">
        <OnboardingTour />
        <div className="flex items-center gap-2 whitespace-nowrap text-[13px] text-ink-2" data-testid="system-status">
          {t("shell.localWorkspace")}
        </div>
        <LanguageSelect />
        <button
          type="button"
          onClick={onSearch}
          data-testid="open-command-palette"
          className="flex h-8 w-56 items-center gap-2 rounded-md border border-line bg-panel px-2.5 text-[13px] text-ink-3 transition-colors duration-150 hover:bg-raised hover:text-ink-2"
        >
          <Search className="size-3.5" strokeWidth={1.6} />
          {t("shell.search")}
          <span className="ml-auto flex items-center gap-0.5">
            <Kbd><Command className="size-2.5" /></Kbd>
            <Kbd>K</Kbd>
          </span>
        </button>
      </div>
    </header>
  );
}

export default function AppShell() {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const sidebar = useSidebarPreference("navigation");
  const { pathname } = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => { if (mainRef.current) mainRef.current.scrollTop = 0; }, [pathname]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "b") { e.preventDefault(); void sidebar.toggle(); return; }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sidebar.collapsed,sidebar.loading]);
  const chatLayout = pathname === "/chat" || pathname.startsWith("/chat/");
  const fullBleed = pathname.startsWith("/automation") || chatLayout;
  return (
    <div className="grid h-screen overflow-hidden bg-page text-ink transition-[grid-template-columns] duration-200" style={{gridTemplateColumns: `${sidebar.collapsed ? 56 : 256}px minmax(0,1fr)`}}>
      <Sidebar collapsed={sidebar.collapsed} loading={sidebar.loading} onToggle={()=>void sidebar.toggle()} />
      <div className="flex min-w-0 flex-col overflow-hidden">
        <TopBar onSearch={() => setPaletteOpen(true)} />
        {sidebar.error && <p role="alert" className="text-err">{sidebar.error}</p>}
        <main ref={mainRef} className={cn("flex-1", chatLayout ? "flex min-h-0 flex-col overflow-hidden" : "overflow-y-auto", !fullBleed && "px-10 py-8")} data-testid="main-content">
          <div key={pathname} className={cn(!fullBleed && "mx-auto max-w-[1400px]", fullBleed && "h-full min-h-0", chatLayout && "flex min-h-0 flex-1 flex-col")}>
            <Outlet />
          </div>
        </main>
      </div>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <Toaster position="bottom-right" />
      <CelebrationLayer />
    </div>
  );
}

export function ProOnly({ children, label }: { children: ReactNode; label: string }) {
  const { t } = useTranslation();
  const { isPro, setMode } = useMode();
  if (isPro) return <>{children}</>;
  return (
    <div className="flex min-h-[60vh] items-center animate-fade-up" data-testid="pro-gate">
      <div className="max-w-md">
        <div className="mb-5 grid size-9 place-items-center rounded-md border border-line bg-panel">
          <Lock className="size-4 text-amber" strokeWidth={1.6} />
        </div>
        <div className="micro-label mb-2">{t("shell.proEyebrow")}</div>
        <h1 className="text-[24px] font-medium leading-tight tracking-[-0.02em]">{t("shell.proTitle", { label })}</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-ink-2">
          {t("shell.proBody")}
        </p>
        <button
          type="button"
          onClick={() => setMode("pro")}
          data-testid="pro-gate-switch-button"
          className="mt-6 inline-flex h-8 items-center rounded-md bg-amber px-3 text-[14px] font-medium text-page transition-colors duration-150 hover:bg-[#EDB654]"
        >
          {t("shell.proSwitch")}
        </button>
      </div>
    </div>
  );
}
