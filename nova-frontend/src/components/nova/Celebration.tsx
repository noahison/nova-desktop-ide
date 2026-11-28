import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import i18n from "@/lib/i18n";
import { onCelebrate, type Celebration } from "@/lib/milestones";

const COLORS = ["#E5A93B", "#F2C46D", "#FFE3A3", "#7FD1A8", "#7AA2F7", "#EDEDEF"];
const DURATION = 1900;

interface P {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  rot: number;
  vr: number;
  color: string;
  round: boolean;
}

function burst(canvas: HTMLCanvasElement, origin: { x: number; y: number }) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const dpr = window.devicePixelRatio || 1;
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  ctx.scale(dpr, dpr);
  const parts: P[] = Array.from({ length: 90 }, () => {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1;
    const speed = 6 + Math.random() * 8;
    return {
      x: origin.x,
      y: origin.y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      w: 5 + Math.random() * 5,
      h: 3 + Math.random() * 4,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.3,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      round: Math.random() < 0.3,
    };
  });
  const start = performance.now();
  let raf = 0;
  const frame = (now: number) => {
    const t = now - start;
    const alpha = Math.max(0, 1 - Math.max(0, t - DURATION * 0.55) / (DURATION * 0.45));
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    for (const p of parts) {
      p.vy += 0.28; // gravity
      p.vx *= 0.985; // drag
      p.vy *= 0.985;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.round) {
        ctx.beginPath();
        ctx.arc(0, 0, p.h / 1.4, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.rot * 2)) + 1);
      }
      ctx.restore();
    }
    if (t < DURATION) raf = requestAnimationFrame(frame);
    else ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  };
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}

/** Global listener: confetti + toast when a project's milestones reach 100%. Mounted once in AppShell. */
export default function CelebrationLayer() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [active, setActive] = useState<Celebration | null>(null);

  useEffect(
    () =>
      onCelebrate((c) => {
        toast.success(i18n.t("celebration.complete", { name: c.projectName }), { description: i18n.t("celebration.done") });
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        setActive(c);
      }),
    [],
  );

  useEffect(() => {
    if (!active || !canvasRef.current) return;
    const origin = active.origin ?? { x: window.innerWidth / 2, y: window.innerHeight / 3 };
    const stop = burst(canvasRef.current, origin);
    const t = window.setTimeout(() => setActive(null), DURATION + 100);
    return () => {
      stop();
      window.clearTimeout(t);
    };
  }, [active]);

  if (!active) return null;
  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none fixed inset-0 z-[100] h-screen w-screen"
      aria-hidden
      data-testid="celebration-confetti"
      data-project={active.projectId}
    />
  );
}
