import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useLocation } from "react-router-dom";
import { useMode } from "@/lib/mode";
import { findNav } from "@/lib/nav";
import { IconBadge, type Hue } from "@/components/nova/visual";

const PAGE_HUE: Record<string, Hue> = {
  dashboard: "amber", chat: "sky", assistants: "amber", projects: "sage", pulse: "coral", knowledge: "teal",
  orchestrator: "amber", automation: "sage", prompts: "sky", code: "sky", routing: "teal", security: "coral", analytics: "amber", settings: "neutral",
};

export type Tone = "ok" | "warn" | "err" | "amber" | "neutral";

const toneText: Record<Tone, string> = {
  ok: "text-ok",
  warn: "text-warn",
  err: "text-err",
  amber: "text-amber",
  neutral: "text-ink-2",
};
const toneBg: Record<Tone, string> = {
  ok: "bg-ok",
  warn: "bg-warn",
  err: "bg-err",
  amber: "bg-amber",
  neutral: "bg-ink-3",
};

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  const { pathname } = useLocation();
  const { isPro } = useMode();
  const nav = findNav(pathname);
  return (
    <header className="flex flex-wrap items-end justify-between gap-6 pb-2 animate-fade-up">
      <div className="flex max-w-3xl items-start gap-5">
        {nav && <IconBadge icon={nav.icon} hue={PAGE_HUE[nav.id] ?? "amber"} size={isPro ? "lg" : "xl"} className="mt-1" />}
        <div>
          {eyebrow && <div className="mb-2 text-[13px] font-medium uppercase tracking-[0.12em] text-ink-3" data-testid="page-eyebrow">{eyebrow}</div>}
          <h1 className={cn("font-semibold leading-[1.12] tracking-[-0.03em] text-ink", isPro ? "text-[30px]" : "text-[38px]")} data-testid="page-title">
            {title}
          </h1>
          {description && <p className={cn("mt-2.5 leading-relaxed text-ink-2", isPro ? "text-[15px]" : "text-[17px]")}>{description}</p>}
        </div>
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Section({
  title,
  action,
  children,
  className,
  testId,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <section className={cn("animate-fade-up", className)} data-testid={testId}>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="micro-label">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function StatusDot({ tone = "ok", live = false, className }: { tone?: Tone; live?: boolean; className?: string }) {
  return <span className={cn("inline-block size-1.5 shrink-0 rounded-full", toneBg[tone], live && "animate-live", className)} />;
}

export function Tag({ tone = "neutral", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-sm border border-line px-1.5 py-0.5 text-[12px] font-medium leading-none",
        toneText[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Metric({
  label,
  value,
  sub,
  tone,
  spark,
  testId,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: Tone;
  spark?: number[];
  testId?: string;
}) {
  return (
    <div className="flex flex-col gap-3 px-5 py-5" data-testid={testId}>
      <div className="micro-label">{label}</div>
      <div className="flex items-end justify-between gap-3">
        <div className="num text-[26px] font-normal leading-none tracking-[-0.02em] text-ink">{value}</div>
        {spark && <Sparkline data={spark} />}
      </div>
      {sub && <div className={cn("text-[13px]", tone ? toneText[tone] : "text-ink-3")}>{sub}</div>}
    </div>
  );
}

export function Sparkline({ data, w = 84, h = 24, color = "#9898A2" }: { data: number[]; w?: number; h?: number; color?: string }) {
  const max = Math.max(...data);
  const min = Math.min(...data);
  const pts = data
    .map((d, i) => {
      const x = (i / (data.length - 1)) * w;
      const y = h - ((d - min) / (max - min || 1)) * (h - 2) - 1;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg width={w} height={h} className="shrink-0" aria-hidden>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.25" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function Bar({ value, tone = "amber", className }: { value: number; tone?: Tone; className?: string }) {
  return (
    <div className={cn("h-1 w-full overflow-hidden rounded-full bg-line", className)}>
      <div className={cn("h-full rounded-full transition-[width] duration-500 ease-out", toneBg[tone])} style={{ width: `${Math.min(100, value)}%` }} />
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  testId,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  testId?: string;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full border transition-colors duration-150",
        checked ? "border-amber/60 bg-amber/90" : "border-line bg-raised",
      )}
    >
      <span
        className={cn(
          "inline-block size-3 rounded-full transition-transform duration-150 ease-out",
          checked ? "translate-x-[15px] bg-page" : "translate-x-[2px] bg-ink-3",
        )}
      />
    </button>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  testIdPrefix,
  size = "sm",
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  testIdPrefix: string;
  size?: "sm" | "xs";
}) {
  return (
    <div className="inline-flex items-center rounded-md border border-line bg-panel p-0.5" role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          data-testid={`${testIdPrefix}-${o.value}`}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded-[4px] font-medium transition-colors duration-150",
            size === "sm" ? "px-3 py-1 text-[13px]" : "px-2 py-0.5 text-[12px]",
            value === o.value ? "bg-raised text-ink" : "text-ink-3 hover:text-ink-2",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Chip({
  active,
  onClick,
  children,
  testId,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-full border px-3 py-1 text-[13px] transition-colors duration-150",
        active ? "border-amber/50 bg-amber-dim text-amber" : "border-line text-ink-2 hover:bg-raised hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}

export function SkeletonRows({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("divide-y divide-line", className)} data-testid="skeleton-rows">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-4 py-4">
          <div className="skeleton h-3 w-3" />
          <div className="skeleton h-3 flex-1" style={{ maxWidth: `${60 - i * 7}%` }} />
          <div className="skeleton ml-auto h-3 w-16" />
        </div>
      ))}
    </div>
  );
}

export function Empty({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 border border-dashed border-line px-6 py-10" data-testid="empty-state">
      <div className="text-[15px] text-ink">{title}</div>
      {hint && <div className="text-[14px] text-ink-3">{hint}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-[3px] border border-line bg-raised px-1 font-mono text-[10px] text-ink-3">
      {children}
    </kbd>
  );
}

/** Row container: hairline separated list */
export function Rows({ children, className, testId }: { children: ReactNode; className?: string; testId?: string }) {
  return (
    <div className={cn("divide-y divide-line border-y border-line", className)} data-testid={testId}>
      {children}
    </div>
  );
}

export const btn = {
  primary:
    "inline-flex shrink-0 whitespace-nowrap items-center justify-center gap-2 rounded-lg bg-amber px-4 h-9 text-[14px] font-medium text-page glow-amber transition-[background-color,box-shadow] duration-150 hover:bg-[#EDB654] disabled:opacity-40 disabled:pointer-events-none disabled:shadow-none",
  ghost:
    "inline-flex shrink-0 whitespace-nowrap items-center justify-center gap-2 rounded-lg border border-line bg-panel px-4 h-9 text-[14px] text-ink-2 transition-colors duration-150 hover:bg-raised hover:text-ink disabled:opacity-40 disabled:pointer-events-none",
  quiet:
    "inline-flex items-center justify-center gap-1.5 rounded-md px-2 h-7 text-[13px] text-ink-2 transition-colors duration-150 hover:bg-raised hover:text-ink",
};

export function LineTabs<T extends string>({
  tabs,
  value,
  onChange,
  testIdPrefix,
}: {
  tabs: { value: T; label: string; badge?: string }[];
  value: T;
  onChange: (v: T) => void;
  testIdPrefix: string;
}) {
  return (
    <div className="flex items-center gap-6 border-b border-line" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.value}
          type="button"
          role="tab"
          aria-selected={value === t.value}
          data-testid={`${testIdPrefix}-${t.value}`}
          onClick={() => onChange(t.value)}
          className={cn(
            "relative -mb-px flex items-center gap-2 border-b py-2.5 text-[14px] transition-colors duration-150",
            value === t.value ? "border-amber text-ink" : "border-transparent text-ink-3 hover:text-ink-2",
          )}
        >
          {t.label}
          {t.badge && <span className="num rounded-sm bg-raised px-1.5 text-[10px] text-ink-2">{t.badge}</span>}
        </button>
      ))}
    </div>
  );
}
