/**
 * Fixed page scripts for the hidden Electron window. Parameters are inserted
 * only through JSON literals, and cookie storage is never read.
 */

const UID = /^n[0-9]{1,4}$/;

export function isSafePageUrl(raw: string): boolean {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2_000 || /[\r\n\0\s]/.test(raw)) return false;
  try {
    const url = new URL(raw);
    if (url.username || url.password) return false;
    if (!url.hostname) return false;
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export const COLLECT_EXPRESSION = `(() => {
  const selector = "a, button, input, textarea, select, [role='button'], [role='link'], [role='textbox'], [role='searchbox'], [role='checkbox'], [role='radio'], [contenteditable='true']";
  const nodes = Array.from(document.querySelectorAll(selector));
  const visible = [];
  for (const el of nodes) {
    if (visible.length >= 200) break;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (rect.width <= 0 || rect.height <= 0 || style.visibility === "hidden" || style.display === "none") continue;
    const uid = "n" + visible.length;
    el.setAttribute("data-nova-uid", uid);
    visible.push({
      uid,
      role: (el.getAttribute("role") || el.tagName || "").toLowerCase(),
      name: (el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("name") || el.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 160),
      tag: (el.tagName || "").toLowerCase(),
      inputType: (el.getAttribute("type") || "").toLowerCase(),
      x: rect.x, y: rect.y, width: rect.width, height: rect.height
    });
  }
  return { url: location.href, title: document.title, elements: visible };
})()`;

export function acceptHighlightScript(script: string): boolean {
  if (!script.startsWith("/* nova-browser-highlight */") || script.length > 200_000) return false;
  return !/document\.cookie|localStorage|sessionStorage|indexedDB|XMLHttpRequest|WebSocket|fetch\s*\(|eval\s*\(|Function\s*\(/.test(script);
}

export function clickExpression(uid: string): string | null {
  if (!UID.test(uid)) return null;
  const selector = JSON.stringify(`[data-nova-uid="${uid}"]`);
  return `(() => { const el = document.querySelector(${selector}); if (!el) return false; el.click(); return true; })()`;
}

export function typeExpression(uid: string, text: string): string | null {
  if (!UID.test(uid) || typeof text !== "string" || text.length > 2_000) return null;
  const selector = JSON.stringify(`[data-nova-uid="${uid}"]`);
  const value = JSON.stringify(text);
  return `(() => { const el = document.querySelector(${selector}); if (!el) return false; el.focus(); if ("value" in el) { el.value = ${value}; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); } else { el.textContent = ${value}; } return true; })()`;
}

export function scrollExpression(direction: "up" | "down"): string {
  const top = direction === "up" ? -600 : 600;
  return `(() => { window.scrollBy(0, ${top}); return true; })()`;
}

export const EXTRACT_EXPRESSION = `(() => (document.body && document.body.innerText ? document.body.innerText : "").slice(0, 4000))()`;
