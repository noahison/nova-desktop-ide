import { spawn, type ChildProcess } from "node:child_process";

export const VK_CONTROL = 0x11;
export const VK_LCONTROL = 0xA2;
export const VK_RCONTROL = 0xA3;
export const VK_SPACE = 0x20;

/**
 * Constant watcher. It only prints whether Ctrl and Space are both down.
 * The transcript never enters this process.
 */
export const WINDOWS_KEY_WATCH_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -TypeDefinition @'",
  "using System;",
  "using System.Runtime.InteropServices;",
  "public static class NovaKeys {",
  "  [DllImport(\"user32.dll\")] public static extern short GetAsyncKeyState(int vKey);",
  "  public static bool IsDown(int key) { return (GetAsyncKeyState(key) & 0x8000) != 0; }",
  "}",
  "'@",
  "$held = $false",
  "$stdout = [Console]::OpenStandardOutput()",
  "while ($true) {",
  "  $ctrl = [NovaKeys]::IsDown(0x11) -or [NovaKeys]::IsDown(0xA2) -or [NovaKeys]::IsDown(0xA3)",
  "  $space = [NovaKeys]::IsDown(0x20)",
  "  $now = $ctrl -and $space",
  "  if ($now -ne $held) {",
  "    $held = $now",
  "    $stdout.WriteByte($(if ($held) { [byte]49 } else { [byte]48 }))",
  "    $stdout.WriteByte(10)",
  "    $stdout.Flush()",
  "  }",
  "  Start-Sleep -Milliseconds 20",
  "}",
].join("\n");

/** Both Ctrl and Space are physically down. Either key coming up ends the chord. */
export function pushToTalkHeld(isDown: (virtualKey: number) => boolean): boolean {
  const ctrl = isDown(VK_CONTROL) || isDown(VK_LCONTROL) || isDown(VK_RCONTROL);
  return ctrl && isDown(VK_SPACE);
}

export function parseKeyWatchLine(line: string): boolean | null {
  const text = line.replace(/^\uFEFF/, "").trim();
  if (text === "1" || text === "down") return true;
  if (text === "0" || text === "up") return false;
  return null;
}

function decodeWatchChunk(chunk: Buffer): string {
  if (chunk.length >= 2 && chunk[1] === 0) return chunk.toString("utf16le");
  return chunk.toString("utf8");
}

/**
 * Polls GetAsyncKeyState from a hidden PowerShell process.
 * Electron's globalShortcut reports the chord press and never the release.
 */
export function startWindowsKeyWatch(onHeld: (held: boolean) => void, platform: NodeJS.Platform = process.platform): () => void {
  if (platform !== "win32") return () => undefined;
  const encoded = Buffer.from(WINDOWS_KEY_WATCH_SCRIPT, "utf16le").toString("base64");
  let child: ChildProcess;
  try {
    child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", encoded], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return () => undefined;
  }
  let buffer = "";
  child.stdout?.on("data", (chunk: Buffer | string) => {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    buffer += decodeWatchChunk(bytes);
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const held = parseKeyWatchLine(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      if (held !== null) onHeld(held);
      newline = buffer.indexOf("\n");
    }
  });
  child.once("error", () => undefined);
  return () => {
    if (!child.killed) child.kill();
  };
}
