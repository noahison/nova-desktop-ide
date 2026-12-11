import { spawn } from "node:child_process";

/**
 * Constant keystroke script. The transcript is never interpolated here:
 * it is placed on the clipboard, then this script sends Ctrl+V.
 */
export const WINDOWS_PASTE_SCRIPT = [
  "Add-Type -TypeDefinition @'",
  "using System;",
  "using System.Runtime.InteropServices;",
  "public static class NovaPaste {",
  "  [DllImport(\"user32.dll\")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);",
  "  [DllImport(\"user32.dll\")] public static extern short GetAsyncKeyState(int vKey);",
  "  public static bool IsDown(int key) { return (GetAsyncKeyState(key) & 0x8000) != 0; }",
  "  public static void Up(byte key) { keybd_event(key, 0, 2, UIntPtr.Zero); }",
  "  public static void Down(byte key) { keybd_event(key, 0, 0, UIntPtr.Zero); }",
  "}",
  "'@",
  "foreach ($key in @(0x11,0xA2,0xA3,0x12,0xA4,0xA5,0x10,0xA0,0xA1,0x5B,0x5C)) { [NovaPaste]::Up([byte]$key) }",
  "$deadline = [DateTime]::UtcNow.AddMilliseconds(1200)",
  "while (([NovaPaste]::IsDown(0x11) -or [NovaPaste]::IsDown(0xA2) -or [NovaPaste]::IsDown(0xA3)) -and [DateTime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 20 }",
  "Start-Sleep -Milliseconds 45",

  "[NovaPaste]::Down(0x11)",
  "[NovaPaste]::Down(0x56)",
  "[NovaPaste]::Up(0x56)",
  "[NovaPaste]::Up(0x11)",
].join("\n");

const DARWIN_PASTE_SCRIPT = 'tell application "System Events" to keystroke "v" using command down';

export function windowsPasteArgs(): string[] {
  const encoded = Buffer.from(WINDOWS_PASTE_SCRIPT, "utf16le").toString("base64");
  return ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", encoded];
}

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: "ignore" });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("paste timed out"));
    }, 3_000);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error("paste failed"));
    });
  });
}

const LINUX_PASTE_ATTEMPTS: ReadonlyArray<{ command: string; args: string[] }> = [
  { command: "xdotool", args: ["key", "--clearmodifiers", "ctrl+v"] },
  { command: "wtype", args: ["-M", "ctrl", "v", "-m", "ctrl"] },
  { command: "ydotool", args: ["key", "29:1", "47:1", "47:0", "29:0"] },
];

/**
 * Simulates a paste into whichever window currently has the caret.
 * Linux tries xdotool, then wtype, then ydotool. Other platforms reject.
 */
export function pasteIntoForeground(
  platform: NodeJS.Platform = process.platform,
  spawnRun: (command: string, args: string[]) => Promise<void> = run,
): Promise<void> {
  if (platform === "win32") return spawnRun("powershell.exe", windowsPasteArgs());
  if (platform === "darwin") return spawnRun("osascript", ["-e", DARWIN_PASTE_SCRIPT]);
  if (platform === "linux") return pasteOnLinux(spawnRun);
  return Promise.reject(new Error("paste-unsupported"));
}

async function pasteOnLinux(spawnRun: (command: string, args: string[]) => Promise<void>): Promise<void> {
  for (const attempt of LINUX_PASTE_ATTEMPTS) {
    try {
      await spawnRun(attempt.command, attempt.args);
      return;
    } catch {
      continue;
    }
  }
  return Promise.reject(new Error("paste-unsupported"));
}
