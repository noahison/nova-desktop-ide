import type { IndexedElement } from "./dom-parser.js";

export interface HighlightBadge {
  index: number;
  uid: string;
  x: number;
  y: number;
}

export const HIGHLIGHT_MARK = "/* nova-browser-highlight */";
const UID = /^n[0-9]{1,4}$/;

/** Numbered badges for the interactive elements the model can address. */
export function highlightPlan(elements: readonly IndexedElement[]): HighlightBadge[] {
  return elements
    .filter((element) => UID.test(element.uid) && Number.isFinite(element.x) && Number.isFinite(element.y))
    .map((element) => ({ index: element.index, uid: element.uid, x: Math.round(element.x), y: Math.round(element.y) }));
}

/**
 * DOM injection that paints those badges. The payload is JSON of our own
 * indexes, so the page cannot be asked to read cookies or call the network.
 */
export function renderHighlightScript(badges: readonly HighlightBadge[]): string {
  const safe = badges.filter((badge) => UID.test(badge.uid) && Number.isInteger(badge.index) && badge.index > 0).slice(0, 200);
  const payload = JSON.stringify(safe.map((badge) => ({ index: badge.index, uid: badge.uid, x: Math.round(badge.x), y: Math.round(badge.y) })));
  return `${HIGHLIGHT_MARK}
(() => {
  const badges = ${payload};
  document.querySelectorAll("[data-nova-badge]").forEach((node) => node.remove());
  for (const badge of badges) {
    const target = document.querySelector("[data-nova-uid=\\"" + badge.uid + "\\"]");
    if (target) target.setAttribute("data-nova-index", String(badge.index));
    const mark = document.createElement("div");
    mark.setAttribute("data-nova-badge", String(badge.index));
    mark.textContent = String(badge.index);
    mark.style.position = "fixed";
    mark.style.left = badge.x + "px";
    mark.style.top = badge.y + "px";
    mark.style.zIndex = "2147483647";
    mark.style.background = "#ff5a1f";
    mark.style.color = "#fff";
    mark.style.font = "12px sans-serif";
    mark.style.padding = "1px 4px";
    mark.style.pointerEvents = "none";
    document.documentElement.appendChild(mark);
  }
  return badges.length;
})()`;
}
