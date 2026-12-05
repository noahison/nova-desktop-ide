import type { CSSProperties, MouseEvent, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import type { Tone } from "@/components/nova/primitives";

export const HUES = {
  amber: "#E5A93B",
  sky: "#7AA2F7",
  sage: "#7FD1A8",
  coral: "#F2937E",
  teal: "#5EC4C4",
  rose: "#E58FB0",
  ok: "#34D399",
  warn: "#FBBF24",
  err: "#F87171",
  neutral: "#9898A2",
} as const;
export type Hue = keyof typeof HUES;

export const toneHue: Record<Tone, Hue> = { ok: "ok", warn: "warn", err: "err", amber: "amber", neutral: "neutral" };

export function Bento({
  children,
  className,
  hover = false,
  glow = false,
  testId,
  onClick,
  as = "div",
}: {
  children: ReactNode;
  className?: string;
  hover?: boolean;
  glow?: boolean;
  testId?: string;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  as?: "div" | "button" | "section";
}) {
  const Tag = as;
  return (
    <Tag
      type={as === "button" ? "button" : undefined}
      onClick={onClick}
      data-testid={testId}
      className={cn("bento animate-fade-up p-4 text-left", hover && "bento-hover cursor-pointer", glow && "glow-hero", className)}
    >
      {children}
    </Tag>
  );
}

export function CardHead({ title, icon: Icon, action }: { title: string; icon?: LucideIcon; action?: ReactNode; hue?: Hue }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        {Icon && <Icon className="size-3.5 text-ink-3" strokeWidth={1.6} />}
        <h3 className="text-[13px] font-medium text-ink">{title}</h3>
      </div>
      {action}
    </div>
  );
}

export function IconBadge({ icon: Icon, hue = "amber", size = "md", className }: { icon: LucideIcon; hue?: Hue; size?: "sm" | "md" | "lg" | "xl"; className?: string }) {
  const dims = { sm: "size-8 rounded-lg", md: "size-10 rounded-xl", lg: "size-12 rounded-xl", xl: "size-14 rounded-2xl" }[size];
  const icon = { sm: "size-4", md: "size-[18px]", lg: "size-[22px]", xl: "size-6" }[size];
  return (
    <span className={cn("tint grid shrink-0 place-items-center", dims, className)} style={{ "--hue": HUES[hue] } as CSSProperties}>
      <Icon className={icon} strokeWidth={1.75} />
    </span>
  );
}

export function Pill({ tone = "neutral", children, live = false, className, testId }: { tone?: Tone; children: ReactNode; live?: boolean; className?: string; testId?: string }) {
  return (
    <span
      data-testid={testId}
      className={cn("tint inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[12px] font-medium", className)}
      style={{ "--hue": HUES[toneHue[tone]] } as CSSProperties}
    >
      <span className={cn("size-1.5 rounded-full bg-current", live && "animate-live")} />
      {children}
    </span>
  );
}

export function Ring({ value, size = 120, stroke = 10, hue = "amber", children, testId }: { value: number; size?: number; stroke?: number; hue?: Hue; children?: ReactNode; testId?: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const off = c * (1 - Math.min(100, Math.max(0, value)) / 100);
  return (
    <div className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }} data-testid={testId}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#252730" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={HUES[hue]}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={off}
          style={{ transition: "stroke-dashoffset 700ms ease-out", filter: `drop-shadow(0 0 6px ${HUES[hue]}40)` }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  );
}

/** Semi-circular gauge */
export function Gauge({ value, max = 100, label, unit = "", hue = "amber", size = 150, testId }: { value: number; max?: number; label: string; unit?: string; hue?: Hue; size?: number; testId?: string }) {
  const stroke = 10;
  const r = (size - stroke) / 2;
  const half = Math.PI * r;
  const pct = Math.min(1, value / max);
  return (
    <div className="flex flex-col items-center" data-testid={testId}>
      <svg width={size} height={size / 2 + stroke} viewBox={`0 0 ${size} ${size / 2 + stroke}`}>
        <path d={`M ${stroke / 2} ${size / 2} A ${r} ${r} 0 0 1 ${size - stroke / 2} ${size / 2}`} fill="none" stroke="#252730" strokeWidth={stroke} strokeLinecap="round" />
        <path
          d={`M ${stroke / 2} ${size / 2} A ${r} ${r} 0 0 1 ${size - stroke / 2} ${size / 2}`}
          fill="none"
          stroke={HUES[hue]}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={half}
          strokeDashoffset={half * (1 - pct)}
          style={{ transition: "stroke-dashoffset 700ms ease-out", filter: `drop-shadow(0 0 6px ${HUES[hue]}40)` }}
        />
      </svg>
      <div className="-mt-7 text-center">
        <div className="num text-[22px] font-semibold leading-none text-ink">
          {value}
          <span className="ml-0.5 text-[13px] font-normal text-ink-3">{unit}</span>
        </div>
        <div className="mt-1.5 text-[12px] text-ink-3">{label}</div>
      </div>
    </div>
  );
}

export function ThickBar({ value, hue = "amber", className, testId }: { value: number; hue?: Hue; className?: string; testId?: string }) {
  return (
    <div className={cn("h-2 w-full overflow-hidden rounded-full bg-[#22232B]", className)} data-testid={testId}>
      <div
        className="h-full rounded-full transition-[width] duration-700 ease-out"
        style={{ width: `${Math.min(100, value)}%`, background: `linear-gradient(90deg, ${HUES[hue]}B3, ${HUES[hue]})` }}
      />
    </div>
  );
}

export function MiniBars({ data, hue = "amber", h = 40, className }: { data: number[]; hue?: Hue; h?: number; className?: string }) {
  const max = Math.max(...data);
  return (
    <div className={cn("flex items-end gap-1", className)} style={{ height: h }} aria-hidden>
      {data.map((d, i) => (
        <span
          key={i}
          className="w-full flex-1 rounded-[3px]"
          style={{ height: `${Math.max(8, (d / max) * 100)}%`, background: i === data.length - 1 ? HUES[hue] : `${HUES[hue]}40` }}
        />
      ))}
    </div>
  );
}

export function AreaSpark({ data, hue = "amber", w = 160, h = 48, className }: { data: number[]; hue?: Hue; w?: number; h?: number; className?: string }) {
  const max = Math.max(...data);
  const min = Math.min(...data);
  const pts = data.map((d, i) => [(i / (data.length - 1)) * w, h - ((d - min) / (max - min || 1)) * (h - 6) - 3]);
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const id = `g${hue}${w}${h}`;
  return (
    <svg width="100%" height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className={className} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={HUES[hue]} stopOpacity={0.28} />
          <stop offset="100%" stopColor={HUES[hue]} stopOpacity={0} />
        </linearGradient>
      </defs>
      <polygon points={`0,${h} ${line} ${w},${h}`} fill={`url(#${id})`} />
      <polyline points={line} fill="none" stroke={HUES[hue]} strokeWidth={1.75} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

const AVATAR_HUES: Hue[] = ["amber", "sky", "sage", "coral", "teal", "rose"];
export function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  const initials = name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  const hue = AVATAR_HUES[name.length % AVATAR_HUES.length];
  return (
    <span
      title={name}
      className="grid shrink-0 place-items-center rounded-full border-2 border-panel font-medium"
      style={{ width: size, height: size, fontSize: size * 0.38, background: `color-mix(in srgb, ${HUES[hue]} 22%, #16171D)`, color: HUES[hue] }}
    >
      {initials}
    </span>
  );
}
export function AvatarStack({ names, size = 28, max = 4 }: { names: string[]; size?: number; max?: number }) {
  return (
    <div className="flex -space-x-2">
      {names.slice(0, max).map((n) => (
        <Avatar key={n} name={n} size={size} />
      ))}
      {names.length > max && (
        <span className="grid place-items-center rounded-full border-2 border-panel bg-raised text-[11px] text-ink-2" style={{ width: size, height: size }}>
          +{names.length - max}
        </span>
      )}
    </div>
  );
}

export function StatCard({
  label,
  value,
  sub,
  tone,
  icon,
  hue = "amber",
  children,
  testId,
  to,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: Tone;
  icon?: LucideIcon;
  hue?: Hue;
  children?: ReactNode;
  testId?: string;
  to?: string;
}) {
  const card = (
    <Bento className={cn("flex flex-col gap-4 p-5", to && "h-full")} hover={Boolean(to)} testId={to ? undefined : testId}>
      <div className="flex items-center justify-between">
        <span className="text-[13px] text-ink-2">{label}</span>
        {icon && <IconBadge icon={icon} hue={hue} size="sm" />}
      </div>
      <div className="num text-[28px] font-semibold leading-none tracking-[-0.02em] text-ink">{value}</div>
      {children}
      {sub && <div className="text-[13px]" style={{ color: tone ? HUES[toneHue[tone]] : "#606069" }}>{sub}</div>}
    </Bento>
  );
  if (!to) return card;
  return (
    <Link to={to} data-testid={testId} className="block h-full rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber">
      {card}
    </Link>
  );
}
