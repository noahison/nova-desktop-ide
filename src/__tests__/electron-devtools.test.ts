import { describe, expect, it } from "vitest";
import { isDevToolsToggle } from "../../electron/devtools.js";

describe("packaged devtools shortcut", () => {
  it("toggles on F12 and Ctrl or Cmd Shift I, and ignores unrelated keys", () => {
    expect(isDevToolsToggle({ type: "keyDown", key: "F12" })).toBe(true);
    expect(isDevToolsToggle({ type: "keyDown", key: "I", control: true, shift: true })).toBe(true);
    expect(isDevToolsToggle({ type: "keyDown", key: "i", meta: true, shift: true })).toBe(true);
    expect(isDevToolsToggle({ type: "keyUp", key: "F12" })).toBe(false);
    expect(isDevToolsToggle({ type: "keyDown", key: "F12", alt: true })).toBe(false);
    expect(isDevToolsToggle({ type: "keyDown", key: "i", control: true })).toBe(false);
    expect(isDevToolsToggle({ type: "keyDown", key: "F5" })).toBe(false);
  });
});