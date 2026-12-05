import { useEffect } from "react";

const COMPACT_PULL = 4;
const COMPACT_RESISTANCE = 0.12;
const WIDE_PULL = 1.5;
const WIDE_RESISTANCE = 0.06;
const WIDE_SCALE = 1.01;
const SELECTOR = "button, a[href], summary, [role='tab'], [role='button'], [role='menuitem'], [role='option'], [role='radio'], .bento-hover";

export interface MagneticSize {
  width: number;
  height: number;
  /** Sidebar rows and other lively surfaces keep the full pull even when wide. */
  lively?: boolean;
}

/** Wide, short bars (the model chip, long toolbar labels) only nudge. Tiles stay lively. */
export function isWideBar(size: MagneticSize): boolean {
  if (size.lively) return false;
  return size.height > 0 && size.height <= 36 && size.width >= 132;
}

export function magneticOffset(dx: number, dy: number, size?: MagneticSize): { x: number; y: number; scale: number } {
  const wide = size ? isWideBar(size) : false;
  const max = wide ? WIDE_PULL : COMPACT_PULL;
  const resistance = wide ? WIDE_RESISTANCE : COMPACT_RESISTANCE;
  return {
    x: clamp(dx * resistance, -max, max),
    y: clamp(dy * resistance, -max, max),
    scale: wide ? WIDE_SCALE : 1,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function reducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function translateOf(el: HTMLElement): { x: number; y: number } {
  const transform = window.getComputedStyle(el).transform;
  if (!transform || transform === "none") return { x: 0, y: 0 };
  if (typeof DOMMatrix !== "undefined") {
    const matrix = new DOMMatrix(transform);
    return { x: matrix.m41, y: matrix.m42 };
  }
  const match = transform.match(/matrix(?:3d)?\(([^)]+)\)/);
  if (!match?.[1]) return { x: 0, y: 0 };
  const parts = match[1].split(",").map((part) => Number(part.trim()));
  if (parts.length === 6) return { x: parts[4] ?? 0, y: parts[5] ?? 0 };
  if (parts.length === 16) return { x: parts[12] ?? 0, y: parts[13] ?? 0 };
  return { x: 0, y: 0 };
}

function magneticElement(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const el = target.closest(SELECTOR);
  if (!(el instanceof HTMLElement)) return null;
  if (el.closest("[data-magnetic='off']")) return null;
  if (el.classList.contains("nova-still")) return null;
  if (el.matches(":disabled")) return null;
  const role = el.getAttribute("role");
  if (role === "menu" || role === "listbox") return null;
  return el;
}

function place(el: HTMLElement, x: number, y: number, scale = 1) {
  el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${scale})`;
}

function keepsFullPull(el: HTMLElement, height: number): boolean {
  return height > 40 || el.classList.contains("bento-hover") || Boolean(el.closest("[data-testid='sidebar']"));
}

/** Follows the pointer with a hard pull limit, then eases home on leave. */
export function useMagneticHover() {
  useEffect(() => {
    let active: HTMLElement | null = null;
    let frame = 0;
    let pending: MouseEvent | null = null;

    function release(el: HTMLElement | null) {
      if (!el) return;
      place(el, 0, 0);
    }

    function track(event: MouseEvent) {
      if (reducedMotion()) {
        release(active);
        active = null;
        return;
      }
      const next = magneticElement(event.target);
      if (next !== active) {
        release(active);
        active = next;
      }
      if (!active) return;
      const shift = translateOf(active);
      const rect = active.getBoundingClientRect();
      const width = active.offsetWidth || rect.width;
      const height = active.offsetHeight || rect.height;
      const dx = event.clientX - (rect.left + rect.width / 2 - shift.x);
      const dy = event.clientY - (rect.top + rect.height / 2 - shift.y);
      const pull = magneticOffset(dx, dy, { width, height, lively: keepsFullPull(active, height) });
      place(active, pull.x, pull.y, pull.scale);
    }

    function onMove(event: MouseEvent) {
      pending = event;
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const next = pending;
        pending = null;
        if (next) track(next);
      });
    }

    function onLeave() {
      release(active);
      active = null;
    }

    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseleave", onLeave);
    return () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseleave", onLeave);
      if (frame) window.cancelAnimationFrame(frame);
      release(active);
    };
  }, []);
}
