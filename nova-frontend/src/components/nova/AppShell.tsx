import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Search, Lock } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import CelebrationLayer from "@/components/nova/Celebration";
import ErrorBoundary from "@/components/nova/ErrorBoundary";
import OnboardingTour from "@/components/OnboardingTour";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useMode, type Mode } from "@/lib/mode";
import { NAV, findNav, type NavItem } from "@/lib/nav";
import { Kbd } from "@/components/nova/primitives";
import LanguageSelect from "@/components/LanguageSelect";
import { RuntimeProvider, RuntimeSetup, RuntimeSwitch, LocalWelcome } from "@/components/nova/RuntimeControls";

const ACTIVITY = ["dashboard", "chat", "code", "automation", "monitor"] as const;

function ModeSwitch() {
  const { t } = useTranslation();
  const { mode, setMode, loading, error } = useMode();
  const opts: { value: Mode; label: string; mark: string }[] = [
    { value: "simple", label: t("shell.simple"), mark: "S" },
    { value: "pro", label: t("shell.pro"), mark: "P" },
  ];
  return (
    <div className="grid grid-cols-2 border-t border-line" data-testid="mode-toggle" role="tablist" aria-label={t("shell.modeLabel")}>
      {opts.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={mode === o.value}
          aria-label={o.label}
          data-testid={`mode-toggle-${o.value}`}
          onClick={() => setMode(o.value)}
          disabled={loading}
          title={error ?? o.label}
          className={cn(
            "h-7 font-mono text-[10px] tracking-wide transition-colors",
            mode === o.value ? "bg-amber text-page" : "text-ink-3 hover:bg-raised hover:text-ink",
          )}
        >
          {o.mark}
        </button>
      ))}
    </div>
  );
}

function ActivityButton({ id }: { id: string }) {
  const { t } = useTranslation();
  const item = NAV.find((n) => n.id === id);
  if (!item) return null;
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
          "grid h-10 w-12 place-items-center border-l-2 transition-colors",
          isActive ? "border-amber bg-amber-dim text-amber" : "border-transparent text-ink-3 hover:bg-raised hover:text-ink",
        )
      }
    >
      <Icon className="size-[18px]" strokeWidth={1.6} />
    </NavLink>
  );
}

function HomeMark() {
  const { t } = useTranslation();
  const label = t("shell.home");
  return (
    <NavLink
      to="/"
      end
      aria-label={label}
      title={label}
      data-testid="nav-home"
      className={({ isActive }) =>
        cn(
          "grid h-9 place-items-center border-b font-mono text-[11px] tracking-widest transition-colors",
          isActive ? "border-amber bg-amber-dim text-amber" : "border-line text-ink-3 hover:bg-raised hover:text-ink",
        )
      }
    >
      N
    </NavLink>
  );
}

function ActivityBar() {
  const { error } = useMode();
  return (
    <aside id="tour-mode" className="flex h-screen w-12 flex-col border-r border-line bg-panel" data-testid="sidebar">
      <HomeMark />
      <nav className="flex flex-1 flex-col" aria-label="NOVA">
        {ACTIVITY.map((id) => <ActivityButton key={id} id={id} />)}
      </nav>
      {error && <p role="alert" className="sr-only">{error}</p>}
      <ModeSwitch />
      <ActivityButton id="settings" />
    </aside>
  );
}

function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { t, i18n } = useTranslation();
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
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("shell.palettePlaceholder")}
            className="h-10 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3"
            data-testid="command-palette-input"
            onKeyDown={(e) => {
              if (e.key === "Enter" && items[0]) go(items[0]);
            }}
          />
          <Kbd>esc</Kbd>
        </div>
        <div className="max-h-80 overflow-y-auto p-1">
          {items.length === 0 && <div className="px-3 py-6 text-[13px] text-ink-3">{t("shell.paletteEmpty")}</div>}
          {items.map((n) => {
            const Icon = n.icon;
            const label = t(`nav.${n.id}`);
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => go(n)}
                data-testid={`command-item-${n.id}`}
                className="flex w-full items-center gap-3 rounded-sm px-2 py-1.5 text-left text-[13px] text-ink-2 transition-colors hover:bg-raised hover:text-ink"
              >
                <Icon className="size-3.5 text-ink-3" strokeWidth={1.6} />
                <span className="text-ink">{label}</span>
                <span className="truncate font-mono text-[11px] text-ink-3">{t(`nav.${n.id}Hint`)}</span>
                {n.pro && <span className="ml-auto font-mono text-[10px] uppercase tracking-widest text-ink-3">Pro</span>}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2 border-t border-line px-2 py-1.5">
          <button type="button" className="rounded-sm px-2 py-1 text-[12px] text-ink-2 hover:bg-raised hover:text-ink" onClick={() => startTour("standard")}>{t("tour.standard")}</button>
          {isPro && <button type="button" className="rounded-sm px-2 py-1 text-[12px] text-ink-2 hover:bg-raised hover:text-ink" onClick={() => startTour("pro")}>{t("tour.pro")}</button>}
          <span className="ml-auto font-mono text-[10px] text-ink-3">{i18n.language.startsWith("en") ? "Ctrl+K" : "Strg+K"}</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function HeaderModeSwitch() {
  const { t } = useTranslation();
  const { mode, setMode, loading } = useMode();
  const options: { value: Mode; label: string }[] = [
    { value: "simple", label: t("shell.simple") },
    { value: "pro", label: t("shell.pro") },
  ];
  return (
    <div className="flex h-6 overflow-hidden rounded-2xl border border-line" role="group" aria-label={t("shell.modeLabel")}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={mode === option.value}
          disabled={loading}
          onClick={() => setMode(option.value)}
          className={cn(
            "px-2.5 font-mono text-[10px] tracking-wide",
            mode === option.value ? "bg-amber text-page" : "text-ink-3 hover:bg-raised hover:text-ink",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function TopBar({ onSearch }: { onSearch: () => void }) {
  const { t, i18n } = useTranslation();
  const { pathname } = useLocation();
  const current = findNav(pathname);
  const shortcut = i18n.language.startsWith("en") ? "Ctrl+K" : "Strg+K";
  return (
    <header className="flex h-9 shrink-0 items-center justify-between gap-3 border-b border-line bg-page px-3" data-testid="top-bar">
      <span className="truncate text-[13px] text-ink" data-testid="breadcrumb-current">{current ? t(`nav.${current.id}`) : t("shell.notFoundCrumb")}</span>
      <div className="flex items-center gap-1.5">
        <HeaderModeSwitch />
        <RuntimeSwitch />
        <button
          type="button"
          onClick={onSearch}
          data-testid="open-command-palette"
          aria-label={t("shell.search")}
          className="flex h-6 items-center rounded-sm border border-line px-1.5 font-mono text-[11px] text-ink-3 transition-colors hover:bg-raised hover:text-ink"
        >
          {shortcut}
        </button>
        <LanguageSelect />
      </div>
    </header>
  );
}

export default function AppShell() {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const { pathname } = useLocation();
  const { error } = useMode();
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => { if (mainRef.current) mainRef.current.scrollTop = 0; }, [pathname]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const chatLayout = pathname === "/chat" || pathname.startsWith("/chat/");
  const fullBleed = pathname.startsWith("/automation") || pathname.startsWith("/code") || pathname.startsWith("/settings") || chatLayout;
  return (
    <RuntimeProvider>
    <div className="grid h-screen grid-cols-[48px_minmax(0,1fr)] overflow-hidden bg-page text-ink">
      <ActivityBar />
      <div className="flex min-w-0 flex-col overflow-hidden">
        <TopBar onSearch={() => setPaletteOpen(true)} />
        <RuntimeSetup />
        <LocalWelcome />
        {error && <p role="alert" className="border-b border-line px-3 py-1 text-[12px] text-err">{error}</p>}
        <main ref={mainRef} className={cn("flex-1", chatLayout || pathname.startsWith("/code") || pathname.startsWith("/automation") ? "flex min-h-0 flex-col overflow-hidden" : "overflow-y-auto", !fullBleed && "px-6 py-5")} data-testid="main-content">
          <div key={pathname} className={cn(!fullBleed && "mx-auto max-w-[1400px]", fullBleed && "h-full min-h-0", (chatLayout || pathname.startsWith("/code") || pathname.startsWith("/automation")) && "flex min-h-0 flex-1 flex-col")}>
            <ErrorBoundary>
              <Outlet />
            </ErrorBoundary>
          </div>
        </main>
      </div>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <OnboardingTour hidden />
      <Toaster position="bottom-right" />
      <CelebrationLayer />
    </div>
    </RuntimeProvider>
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
