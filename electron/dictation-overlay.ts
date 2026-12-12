function escapeHtml(value: string): string {
  return value.replace(/[&<>]/g, (char) => (char === "&" ? "&amp;" : char === "<" ? "&lt;" : "&gt;"));
}

/** Small always-on-top pill. The transcript itself is not shown. */
export function dictationOverlayDocument(
  message: string,
  options?: { cancelHint?: boolean },
): string {
  const label = escapeHtml(message.replace(/\s+/g, " ").trim().slice(0, 180));
  const hint = options?.cancelHint
    ? `<span style="margin-left:auto;opacity:.55;font-size:11px;">Esc</span>`
    : "";
  const click = options?.cancelHint
    ? `document.addEventListener('click',function(){try{var d=window.novaDesktop;if(d&&typeof d.cancelDictation==='function')d.cancelDictation();}catch(e){}});`
    : "";
  return `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:transparent;font-family:Segoe UI,sans-serif;cursor:${options?.cancelHint ? "pointer" : "default"};">
<div style="display:flex;align-items:center;gap:8px;height:40px;margin:6px;padding:0 14px;border-radius:999px;background:rgba(18,18,22,0.94);color:#ECECEE;font-size:13px;border:1px solid rgba(229,169,59,0.7);box-shadow:0 10px 28px rgba(0,0,0,0.35);">
<span style="width:8px;height:8px;border-radius:99px;background:#E5A93B;display:inline-block;"></span>
<span>${label}</span>
${hint}
</div><script>${click}</script></body></html>`;
}
