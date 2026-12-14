import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DICTATION_ACCELERATOR,
  DictationHotkey,
  dictationCopy,
  MIN_HOLD_MS,
  normalizeTranscript,
  parseDictationReport,
  TRANSCRIBE_WATCHDOG_MS,
  type DictationHost,
} from "../../electron/dictation-hotkey.js";
import { VK_CONTROL, VK_SPACE, WINDOWS_KEY_WATCH_SCRIPT, parseKeyWatchLine, pushToTalkHeld } from "../../electron/dictation-keys.js";
import { dictationOverlayDocument } from "../../electron/dictation-overlay.js";
import { pasteIntoForeground, WINDOWS_PASTE_SCRIPT, windowsPasteArgs } from "../../electron/dictation-paste.js";

afterEach(() => {
  vi.useRealTimers();
});

function host(overrides: Partial<DictationHost> = {}) {
  const events: string[] = [];
  let onHeld: ((held: boolean) => void) | null = null;
  let paste: () => Promise<void> = async () => { events.push("paste"); };
  let clock = 1_000;
  const base: DictationHost = {
    copy: () => dictationCopy("de"),
    watchKeys: (callback) => { events.push("watch"); onHeld = callback; return () => { events.push("unwatch"); }; },
    send: (action) => { events.push(`send:${action}`); },
    setOverlay: (message, visible) => { events.push(`overlay:${visible ? message : "hidden"}`); },
    hideLater: (ms) => { events.push(`hide:${ms}`); },
    setTray: (tip) => { events.push(`tray:${tip}`); },
    setBackgroundWork: (active) => { events.push(active ? "background" : "foreground"); },
    writeClipboard: (text) => { events.push(`clip:${text}`); return "prev"; },
    restoreClipboard: (previous) => { events.push(`restore:${previous}`); },
    pasteKeys: () => paste(),
    now: () => clock,
  };
  const hotkey = new DictationHotkey({
    ...base,
    ...overrides,
    pasteKeys: () => (overrides.pasteKeys ?? paste)(),
    now: overrides.now ?? (() => clock),
  });
  return {
    events,
    hotkey,
    hold: () => (onHeld ? onHeld(true) : hotkey.noteHeld(true)),
    release: () => (onHeld ? onHeld(false) : hotkey.noteHeld(false)),
    advance: (ms: number) => { clock += ms; },
  };
}

describe("system dictation hotkey", () => {
  it("records while Ctrl and Space are held and stops when either key is released", () => {
    const { events, hotkey, hold, release, advance } = host();
    expect(hotkey.register()).toBe(true);
    expect(events).toContain("watch");
    expect(DICTATION_ACCELERATOR).toBe("CommandOrControl+Space");
    expect(pushToTalkHeld((key) => key === VK_CONTROL || key === VK_SPACE)).toBe(true);
    hold();
    expect(events).toContain("send:start");
    expect(events).toContain("overlay:Nova hört zu …");
    expect(events).toContain("background");
    advance(MIN_HOLD_MS + 10);
    release();
    expect(events).toContain("send:stop");
    expect(events).toContain("overlay:Nova schreibt …");
    hotkey.unregister();
    expect(events).toContain("unwatch");
    expect(events).toContain("foreground");
  });

  it("aborts taps shorter than MIN_HOLD_MS without calling Whisper (send:cancel)", () => {
    const { events, hold, release, advance } = host();
    hold();
    advance(MIN_HOLD_MS - 50);
    release();
    expect(events).toContain("send:cancel");
    expect(events).not.toContain("send:stop");
    expect(events.some((e) => e.includes("Zu kurz"))).toBe(true);
    expect(events).toContain("foreground");
  });

  it("watchdogs a stuck TRANSCRIBING phase and auto-closes", () => {
    vi.useFakeTimers();
    const { events, hold, release, advance, hotkey } = host();
    hold();
    advance(MIN_HOLD_MS + 20);
    release();
    expect(hotkey.getPhase()).toBe("transcribing");
    vi.advanceTimersByTime(TRANSCRIBE_WATCHDOG_MS + 50);
    expect(events).toContain("send:cancel");
    expect(events.some((e) => e.includes("Zeitüberschreitung"))).toBe(true);
    expect(hotkey.getPhase()).toBe("idle");
    expect(events).toContain("foreground");
  });

  it("logs the session trail without ever writing transcript text", async () => {
    vi.useFakeTimers();
    const lines: string[] = [];
    const { hold, release, advance, hotkey } = host({ log: (line) => { lines.push(line); } });
    hold();
    advance(MIN_HOLD_MS + 20);
    release();
    await hotkey.report({ phase: "transcribing" });
    vi.advanceTimersByTime(TRANSCRIBE_WATCHDOG_MS + 50);
    expect(lines.some((line) => line.startsWith("begin"))).toBe(true);
    expect(lines.some((line) => line.startsWith("release: held"))).toBe(true);
    expect(lines.some((line) => line.startsWith("watchdog"))).toBe(true);

    const secret = host({ log: (line) => { lines.push(line); } });
    secret.hold();
    secret.advance(MIN_HOLD_MS + 20);
    secret.release();
    await secret.hotkey.report({ phase: "done", text: "geheimer Diktattext" });
    expect(lines.join("\n")).not.toContain("geheimer");
    expect(lines.some((line) => line === "report: done (19 chars)")).toBe(true);
  });

  it("copies the transcript, pastes, restores clipboard, and rejects blank markers", async () => {
    const { events, hotkey, hold, release, advance } = host();
    hold();
    advance(MIN_HOLD_MS + 20);
    release();
    await hotkey.report({ phase: "active" });
    await hotkey.report({ phase: "done", text: "Zeile eins\nZeile zwei" });
    expect(events).toContain("clip:Zeile eins Zeile zwei");
    expect(events).toContain("paste");
    expect(events).toContain("restore:prev");
    expect(events).toContain("overlay:Eingefügt");
    expect(events).toContain("foreground");

    hold();
    advance(MIN_HOLD_MS + 20);
    release();
    events.length = 0;
    await hotkey.report({ phase: "done", text: "[BLANK_AUDIO]" });
    expect(events).not.toContain("paste");
    expect(events.some((e) => e.includes("Nichts erkannt"))).toBe(true);

    expect(normalizeTranscript("[BLANK_AUDIO]")).toBe("");
    expect(parseDictationReport({ phase: "done", text: "A\u0000B" })).toEqual({ phase: "done", text: "A B" });
  });

  it("leaves the text on the clipboard when paste fails", async () => {
    const { events, hotkey, hold, release, advance } = host({
      pasteKeys: async () => { throw new Error("paste failed"); },
    });
    hold();
    advance(MIN_HOLD_MS + 20);
    release();
    await hotkey.report({ phase: "done", text: "Hallo" });
    expect(events).toContain("clip:Hallo");
    expect(events).toContain("overlay:In Zwischenablage kopiert");
  });

  it("ignores a new start while TRANSCRIBING and supports cancel()", async () => {
    const { events, hotkey, hold, release, advance } = host();
    hold();
    advance(MIN_HOLD_MS + 20);
    release();
    const before = events.filter((e) => e === "send:start").length;
    hold();
    expect(events.filter((e) => e === "send:start")).toHaveLength(before);
    hotkey.cancel();
    expect(events).toContain("send:cancel");
    expect(hotkey.getPhase()).toBe("idle");
    expect(events).toContain("foreground");
  });

  it("keeps paste/key scripts free of the transcript and resolves packaged paths in main", () => {
    expect(WINDOWS_PASTE_SCRIPT).toContain("keybd_event");
    expect(WINDOWS_PASTE_SCRIPT.includes("${")).toBe(false);
    const encoded = windowsPasteArgs().at(-1) ?? "";
    expect(Buffer.from(encoded, "base64").toString("utf16le")).toBe(WINDOWS_PASTE_SCRIPT);
    expect(dictationOverlayDocument("<b>Nova</b>", { cancelHint: true })).toContain("&lt;b&gt;Nova&lt;/b&gt;");
    expect(dictationOverlayDocument("x", { cancelHint: true })).toContain("cancelDictation");
    expect(WINDOWS_KEY_WATCH_SCRIPT).toContain("GetAsyncKeyState");
    expect(parseKeyWatchLine("1")).toBe(true);
    expect(parseKeyWatchLine("0\r")).toBe(false);

    const main = readFileSync(fileURLToPath(new URL("../../electron/main.ts", import.meta.url)), "utf8");
    expect(main).toContain("startWindowsKeyWatch");
    expect(main).toContain("attachDictationHotkey");
    expect(main).toContain("NOVA_RESOURCES_PATH");
    expect(main).toContain("focusable: false");
    expect(main).toContain("showInactive");
    expect(main).toContain("nova-dictation-cancel");
  });

  it("falls through Linux paste tools", async () => {
    const calls: string[] = [];
    await pasteIntoForeground("linux", async (command) => {
      calls.push(command);
      if (command !== "ydotool") throw new Error("spawn ENOENT");
    });
    expect(calls).toEqual(["xdotool", "wtype", "ydotool"]);
  });
});
