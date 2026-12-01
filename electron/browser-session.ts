import { BrowserWindow, session } from "electron";
import {
  COLLECT_EXPRESSION,
  EXTRACT_EXPRESSION,
  acceptHighlightScript,
  clickExpression,
  isSafePageUrl,
  scrollExpression,
  typeExpression,
} from "./browser-page.js";

export interface BrowserCommand {
  operation: "navigate" | "collect" | "highlight" | "click" | "type" | "scroll" | "extract" | "close";
  url?: string;
  script?: string;
  uid?: string;
  text?: string;
  direction?: "up" | "down";
}

const PARTITION = "nova-browser";
let view: BrowserWindow | undefined;

function browserWindow(): BrowserWindow {
  if (view && !view.isDestroyed()) return view;
  const ses = session.fromPartition(PARTITION);
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  ses.on("will-download", (event) => event.preventDefault());
  view = new BrowserWindow({
    show: false,
    skipTaskbar: true,
    webPreferences: {
      partition: PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });
  view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  view.webContents.on("will-navigate", (event, target) => { if (!isSafePageUrl(target)) event.preventDefault(); });
  view.webContents.on("will-redirect", (event, target) => { if (!isSafePageUrl(target)) event.preventDefault(); });
  return view;
}

async function run<T>(expression: string): Promise<T> {
  return browserWindow().webContents.executeJavaScript(expression, true) as Promise<T>;
}

export async function dispatchBrowserCommand(command: BrowserCommand): Promise<{ ok: boolean; result: unknown }> {
  try {
    switch (command.operation) {
      case "navigate": {
        if (!command.url || !isSafePageUrl(command.url)) return { ok: false, result: null };
        await browserWindow().loadURL(command.url);
        return { ok: true, result: null };
      }
      case "collect":
        return { ok: true, result: await run(COLLECT_EXPRESSION) };
      case "highlight": {
        if (!command.script || !acceptHighlightScript(command.script)) return { ok: false, result: null };
        await run(command.script);
        return { ok: true, result: null };
      }
      case "click": {
        const expression = command.uid ? clickExpression(command.uid) : null;
        if (!expression) return { ok: false, result: null };
        return { ok: await run<boolean>(expression), result: null };
      }
      case "type": {
        const expression = command.uid && command.text !== undefined ? typeExpression(command.uid, command.text) : null;
        if (!expression) return { ok: false, result: null };
        return { ok: await run<boolean>(expression), result: null };
      }
      case "scroll":
        if (command.direction !== "up" && command.direction !== "down") return { ok: false, result: null };
        await run(scrollExpression(command.direction));
        return { ok: true, result: null };
      case "extract":
        return { ok: true, result: await run<string>(EXTRACT_EXPRESSION) };
      case "close":
        if (view && !view.isDestroyed()) view.destroy();
        view = undefined;
        return { ok: true, result: null };
      default:
        return { ok: false, result: null };
    }
  } catch {
    return { ok: false, result: null };
  }
}

export function stopActiveBrowser(): void {
  if (view && !view.isDestroyed()) view.destroy();
  view = undefined;
}
