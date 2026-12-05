import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DICTATION_ACCELERATOR, DictationHotkey, dictationCopy, parseDictationReport, type DictationHost } from "../../electron/dictation-hotkey.js";
import { VK_CONTROL, VK_SPACE, WINDOWS_KEY_WATCH_SCRIPT, parseKeyWatchLine, pushToTalkHeld } from "../../electron/dictation-keys.js";
import { dictationOverlayDocument } from "../../electron/dictation-overlay.js";
import { pasteIntoForeground, WINDOWS_PASTE_SCRIPT, windowsPasteArgs } from "../../electron/dictation-paste.js";

function host(overrides: Partial<DictationHost> = {}) {
  const events: string[] = [];
  let onHeld: ((held: boolean) => void) | null = null;
  let paste: () => Promise<void> = async () => { events.push("paste"); };
  const base: DictationHost = {
    copy: () => dictationCopy("de"),
    watchKeys: (callback) => { events.push("watch"); onHeld = callback; return () => { events.push("unwatch"); }; },
    send: (action) => { events.push(`send:${action}`); },
    setOverlay: (message, visible) => { events.push(`overlay:${visible ? message : "hidden"}`); },
    hideLater: () => { events.push("hide"); },
    setTray: (tip) => { events.push(`tray:${tip}`); },
    setBackgroundWork: (active) => { events.push(active ? "background" : "foreground"); },
    writeClipboard: (text) => { events.push(`clip:${text}`); },
    pasteKeys: () => paste(),
  };
  const hotkey = new DictationHotkey({ ...base, ...overrides, pasteKeys: () => (overrides.pasteKeys ?? paste)() });
  return {
    events,
    hotkey,
    hold: () => (onHeld ? onHeld(true) : hotkey.noteHeld(true)),
    release: () => (onHeld ? onHeld(false) : hotkey.noteHeld(false)),
  };
}

describe("system dictation hotkey", () => {
  it("records while Ctrl and Space are held and stops when either key is released", () => {
    const { events, hotkey, hold, release } = host();
    expect(hotkey.register()).toBe(true);
    expect(events).toContain("watch");
    expect(DICTATION_ACCELERATOR).toBe("CommandOrControl+Space");
    expect(pushToTalkHeld((key) => key === VK_CONTROL || key === VK_SPACE)).toBe(true);
    expect(pushToTalkHeld((key) => key === VK_SPACE)).toBe(false);
    expect(pushToTalkHeld((key) => key === VK_CONTROL)).toBe(false);
    hold();
    expect(events).toContain("send:start");
    expect(events).toContain("overlay:Nova hört zu …");
    expect(events).toContain("background");
    const whileHeld = events.length;
    hold();
    expect(events).toHaveLength(whileHeld);
    release();
    expect(events).toContain("send:stop");
    expect(events).toContain("overlay:Nova schreibt …");
    const afterStop = events.length;
    release();
    expect(events).toHaveLength(afterStop);
    hotkey.unregister();
    expect(events).toContain("unwatch");
  });

  it("copies the transcript and simulates paste, and never pastes an empty or malformed result", async () => {
    const { events, hotkey, hold, release } = host();
    hold();
    await hotkey.report({ phase: "active" });
    expect(events.at(-1)).toBe("overlay:Nova diktiert …");
    await hotkey.report({ phase: "done", text: "Zeile eins\nZeile zwei" });
    expect(events).toContain("clip:Zeile eins Zeile zwei");
    expect(events).toContain("paste");
    expect(events).toContain("overlay:Eingefügt");
    expect(events).toContain("foreground");

    release();
    hold();
    events.length = 0;
    await hotkey.report({ phase: "done", text: "   \n\t" });
    expect(events).not.toContain("paste");
    expect(events.some((entry) => entry.startsWith("clip:"))).toBe(false);

    release();
    hold();
    events.length = 0;
    await hotkey.report({ phase: "nope" });
    expect(events).not.toContain("paste");
  });

  it("leaves the text on the clipboard when the keystroke cannot be delivered", async () => {
    const { events, hotkey, hold, release } = host({ pasteKeys: async () => { throw new Error("paste failed"); } });
    hold();
    release();
    await hotkey.report({ phase: "done", text: "Hallo" });
    expect(events).toContain("clip:Hallo");
    expect(events).toContain("overlay:Text liegt in der Zwischenablage");
  });

  it("keeps the paste script constant and free of the transcript", () => {
    expect(WINDOWS_PASTE_SCRIPT).toContain("keybd_event");
    expect(WINDOWS_PASTE_SCRIPT).toContain("0x11");
    expect(WINDOWS_PASTE_SCRIPT).toContain("0x56");
    expect(WINDOWS_PASTE_SCRIPT.includes("${")).toBe(false);
    expect(WINDOWS_PASTE_SCRIPT.includes("Hallo")).toBe(false);
    const encoded = windowsPasteArgs().at(-1) ?? "";
    expect(Buffer.from(encoded, "base64").toString("utf16le")).toBe(WINDOWS_PASTE_SCRIPT);
    expect(parseDictationReport({ phase: "done", text: "A\u0000B<script>" })).toEqual({ phase: "done", text: "A B<script>" });
    expect(dictationOverlayDocument("<b>Nova</b>")).toContain("&lt;b&gt;Nova&lt;/b&gt;");
    expect(dictationOverlayDocument("<b>Nova</b>").includes("<b>")).toBe(false);
    expect(WINDOWS_KEY_WATCH_SCRIPT).toContain("GetAsyncKeyState");
    expect(WINDOWS_KEY_WATCH_SCRIPT).toContain("0x11");
    expect(WINDOWS_KEY_WATCH_SCRIPT).toContain("0x20");
    expect(WINDOWS_KEY_WATCH_SCRIPT.includes("${")).toBe(false);
    expect(parseKeyWatchLine("1")).toBe(true);
    expect(parseKeyWatchLine("0\r")).toBe(false);
    expect(parseKeyWatchLine("down")).toBe(true);
    expect(parseKeyWatchLine("noise")).toBeNull();
  });

  it("falls through Linux paste tools and rejects when none can run", async () => {
    const calls: string[] = [];
    await pasteIntoForeground("linux", async (command) => {
      calls.push(command);
      if (command !== "ydotool") throw new Error("spawn ENOENT");
    });
    expect(calls).toEqual(["xdotool", "wtype", "ydotool"]);
    await expect(pasteIntoForeground("linux", async () => { throw new Error("spawn ENOENT"); })).rejects.toThrow("paste-unsupported");
    await expect(pasteIntoForeground("aix", async () => undefined)).rejects.toThrow("paste-unsupported");
  });

  it("wires push-to-talk through the Electron main process", () => {
    const main = readFileSync(fileURLToPath(new URL("../../electron/main.ts", import.meta.url)), "utf8");
    expect(main).toContain("startWindowsKeyWatch");
    expect(main).toContain("globalShortcut");
    expect(main).toContain("attachDictationHotkey");
    expect(main).toContain("pasteIntoForeground");
    expect(main).toContain("clipboard.writeText");
    expect(main).toContain("if (!smokeTest && !hybridVerify) attachDictationHotkey()");
  });
});

