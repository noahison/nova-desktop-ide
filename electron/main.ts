import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, Notification, safeStorage, screen, shell, Tray } from "electron";
import { chooseProjectDirectory } from "./directory-dialog.js";
import { isDevToolsToggle } from "./devtools.js";
import { menuCopy, menuLocale, type MenuLocale } from "./menus.js";
import { sendToBackend, startBackend } from "./backend-process.js";
import { stopActiveBrowser } from "./browser-session.js";
import { configureColibriPaths } from "./colibri-sidecar.js";
import { configureLlamaPaths, logStartupHealth, stopActiveSidecar } from "./llama-sidecar.js";
import { PRODUCT_NAME } from "./product.js";
import { chooseUserDataDir, fsUserDataProbe } from "./user-data-dir.js";
import { startWindowsKeyWatch } from "./dictation-keys.js";
import { DICTATION_ACCELERATOR, dictationCopy, DictationHotkey } from "./dictation-hotkey.js";
import { dictationOverlayDocument } from "./dictation-overlay.js";
import { pasteIntoForeground } from "./dictation-paste.js";
import type { SafeStorageLike } from "./vault-bridge.js";
import type { ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

// BEGIN_STDIO_GUARD
// Register before any application startup or safeStorage calls.
for (const stream of [process.stdout, process.stderr]) {
  stream?.on?.("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EPIPE") return;
    throw error;
  });
}
process.on("uncaughtException", (error: NodeJS.ErrnoException) => {
  // Only suppress a broken pipe caused by a write; other failures remain fatal.
  if (error.code === "EPIPE" && error.syscall === "write") return;
  throw error;
});
// END_STDIO_GUARD

let backend: ChildProcess | undefined;
let window: BrowserWindow | undefined;
let tray: Tray | undefined;
let dictation: DictationHotkey | undefined;
let dictationOverlay: BrowserWindow | undefined;
let dictationHide: ReturnType<typeof setTimeout> | undefined;
let monitorActive = true;
let stopping = false;
let uiLocale: MenuLocale = "de";
let licensePath = "";
function showWindow(): void { if (!window) return; window.show(); if (window.isMinimized()) window.restore(); window.focus(); }
function updateTray(): void {
  const copy = menuCopy(uiLocale);
  tray?.setContextMenu(Menu.buildFromTemplate([
    {label: copy.open, click: showWindow},
    {type: "separator"},
    {label: copy.background, type: "checkbox", checked: monitorActive, click: item => { if (backend) sendToBackend(backend, {type: "desktop-monitor-set", active: item.checked}); }},
    {type: "separator"},
    {label: copy.quit, click: () => { stopping = true; app.quit(); }},
  ]));
}
function setAppMenu(): void {
  if (!licensePath) return;
  const copy = menuCopy(uiLocale);
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: PRODUCT_NAME, submenu: [{ label: copy.data, click: () => { void shell.openPath(app.getPath("userData")); } }, { label: copy.licenses, click: () => { void shell.openPath(licensePath); } }, { type: "separator" }, { role: "quit", label: copy.quit }] }]));
}
ipcMain.handle("nova-pick-directory", async (event) => {
  const host = window;
  if (!host || event.sender !== host.webContents) return null;
  return chooseProjectDirectory({
    showOpenDialog: (options) => dialog.showOpenDialog(host, options),
  });
});
ipcMain.handle("nova-open-path", async (event, target: unknown) => {
  if (!window || event.sender !== window.webContents || typeof target !== "string" || target.includes("\0") || target.length > 1024) return false;
  const resolved = path.resolve(target);
  const roots = [path.resolve(app.getPath("userData")), path.resolve(os.homedir(), ".nova")];
  const allowed = roots.some((root) => {
    const relative = path.relative(root, resolved);
    return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
  });
  if (!allowed) return false;
  const error = await shell.openPath(resolved);
  return error === "";
});
ipcMain.handle("nova-pick-model", async (event) => {
  if (!window || event.sender !== window.webContents) return null;
  const result = await dialog.showOpenDialog(window, {
    title: "GGUF-Modell",
    properties: ["openFile"],
    filters: [{ name: "GGUF", extensions: ["gguf"] }],
  });
  const file = result.filePaths[0];
  if (result.canceled || !file || file.length > 1024 || file.includes("\0") || !file.toLowerCase().endsWith(".gguf")) return null;
  return file;
});
ipcMain.on("nova-window-minimize", (event) => {
  if (!window || event.sender !== window.webContents) return;
  window.minimize();
});
ipcMain.on("nova-window-maximize", (event) => {
  if (!window || event.sender !== window.webContents) return;
  if (window.isMaximized()) window.unmaximize();
  else window.maximize();
});
ipcMain.on("nova-window-close", (event) => {
  if (!window || event.sender !== window.webContents) return;
  window.close();
});
ipcMain.on("nova-open-external", (event, value: unknown) => {
  if (!window || event.sender !== window.webContents) return;
  if (typeof value !== "string" || value.length > 2048 || !/^https?:\/\//i.test(value)) return;
  void shell.openExternal(value);
});
ipcMain.on("nova-locale", (event, value) => {
  if (!window || event.sender !== window.webContents) return;
  const next = menuLocale(value);
  if (next === uiLocale) return;
  uiLocale = next;
  updateTray();
  setAppMenu();
});
function clearDictationHide(): void {
  if (!dictationHide) return;
  clearTimeout(dictationHide);
  dictationHide = undefined;
}
function showDictationOverlay(message: string, interactive = false): void {
  if (!message) {
    if (dictationOverlay && !dictationOverlay.isDestroyed()) dictationOverlay.hide();
    return;
  }
  if (!dictationOverlay || dictationOverlay.isDestroyed()) {
    const preloadPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "preload.cjs");
    dictationOverlay = new BrowserWindow({
      width: 320,
      height: 52,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      closable: false,
      // Never steal focus from the target caret window.
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      hasShadow: false,
      backgroundColor: "#00000000",
      webPreferences: {
        preload: preloadPath,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });
    dictationOverlay.setAlwaysOnTop(true, "screen-saver");
  }
  // Allow a click on the pill to cancel while listening/transcribing; ignore otherwise.
  try {
    dictationOverlay.setIgnoreMouseEvents(!interactive, { forward: true });
  } catch {
    dictationOverlay.setIgnoreMouseEvents(!interactive);
  }
  const area = screen.getPrimaryDisplay().workArea;
  dictationOverlay.setBounds({
    x: Math.round(area.x + (area.width - 320) / 2),
    y: Math.round(area.y + area.height - 52 - 64),
    width: 320,
    height: 52,
  });
  const html = dictationOverlayDocument(message, { cancelHint: interactive });
  void dictationOverlay.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  if (!dictationOverlay.isVisible()) dictationOverlay.showInactive();
}
const DICTATION_LOG_MAX_BYTES = 256 * 1024;
function dictationLog(line: string): void {
  try {
    const dir = path.join(app.getPath("userData"), "logs");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "dictation.log");
    if (existsSync(file) && statSync(file).size > DICTATION_LOG_MAX_BYTES) writeFileSync(file, "");
    appendFileSync(file, `${new Date().toISOString()} ${line}\n`);
  } catch { /* diagnostics must never break dictation */ }
}
function attachDictationHotkey(): void {
  dictation = new DictationHotkey({
    log: dictationLog,
    copy: () => dictationCopy(uiLocale),
    watchKeys: (onHeld) => {
      const stopPoll = startWindowsKeyWatch(onHeld);
      const registered = globalShortcut.register(DICTATION_ACCELERATOR, () => onHeld(true));
      return () => {
        stopPoll();
        if (registered) globalShortcut.unregister(DICTATION_ACCELERATOR);
        try { globalShortcut.unregister("Escape"); } catch { /* may be inactive */ }
      };
    },
    setCancelShortcut: (active) => {
      if (active) {
        try {
          globalShortcut.register("Escape", () => {
            if (dictation && dictation.getPhase() !== "idle") dictation.cancel();
          });
        } catch { /* already registered */ }
      } else {
        try { globalShortcut.unregister("Escape"); } catch { /* ignore */ }
      }
    },
    send: (action) => {
      if (window && !window.isDestroyed()) window.webContents.send("nova-dictation-toggle", action);
    },
    setOverlay: (message, visible) => {
      clearDictationHide();
      if (!visible) {
        if (dictationOverlay && !dictationOverlay.isDestroyed()) dictationOverlay.hide();
        return;
      }
      const phase = dictation?.getPhase() ?? "idle";
      const interactive = phase === "listening" || phase === "transcribing";
      showDictationOverlay(message, interactive);
    },
    hideLater: (ms) => {
      clearDictationHide();
      dictationHide = setTimeout(() => {
        if (dictationOverlay && !dictationOverlay.isDestroyed()) dictationOverlay.hide();
      }, ms);
    },
    setTray: (tip) => { tray?.setToolTip(tip); },
    setBackgroundWork: (active) => {
      if (window && !window.isDestroyed()) window.webContents.setBackgroundThrottling(!active);
    },
    writeClipboard: async (text: string) => {
      const previous = await Promise.resolve(clipboard.readText());
      await Promise.resolve(clipboard.writeText(text));
      return previous;
    },
    restoreClipboard: async (previous: string) => {
      await Promise.resolve(clipboard.writeText(previous ?? ""));
    },
    pasteKeys: () => pasteIntoForeground(),
  });
  dictation.register();
}
ipcMain.on("nova-dictation-report", (event, value) => {
  // Accept reports from the main renderer (and ignore unrelated windows).
  if (!window || event.sender !== window.webContents) return;
  void dictation?.report(value);
});
ipcMain.on("nova-dictation-cancel", () => {
  dictation?.cancel();
});
const token = randomBytes(32).toString("hex");
app.setName(PRODUCT_NAME);
const smokeTest = process.argv.includes("--desktop-smoke-test");
const hybridVerify = process.argv.includes("--hybrid-verify");
const smokeDir = process.env.AUTOMATON_DESKTOP_SMOKE_DIR;
if (smokeTest || hybridVerify) {
  if (!smokeDir || !path.isAbsolute(smokeDir)) throw new Error("A separate absolute smoke-test directory is required.");
  app.setPath("userData", smokeDir);
} else {
  const choice = chooseUserDataDir(app.getPath("appData"), fsUserDataProbe());
  if (choice.explicit) app.setPath("userData", choice.dir);
  console.info(`[nova] userData reason=${choice.reason} dir=${choice.dir}`);
}
function writeSmokeResult(result: Record<string, unknown>): void {
  if ((smokeTest || hybridVerify) && smokeDir) {
    mkdirSync(smokeDir, { recursive: true });
    writeFileSync(path.join(smokeDir, "smoke-result.json"), JSON.stringify(result, null, 2));
  }
}

const vaultStorage: SafeStorageLike = {
  isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
  selectedStorageBackend: () => process.platform === "linux" ? safeStorage.getSelectedStorageBackend() : undefined,
  encryptString: (value) => safeStorage.encryptString(value),
  decryptString: (value) => safeStorage.decryptString(value),
};

function resolveDesktopBuildId(appRoot: string): string {
  const fromEnv = (process.env.NOVA_BUILD_ID || "").trim();
  if (fromEnv) return fromEnv.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 32);
  try {
    const fromFile = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "build-id.txt"), "utf8").trim();
    if (fromFile) return fromFile.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 32);
  } catch { /* missing in older builds */ }
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: appRoot, encoding: "utf8" }).trim().slice(0, 32);
  } catch {
    return "dev";
  }
}

function rendererErrorPage(title: string, detail: string): string {
  const safeTitle = title.replace(/[<>&]/g, "");
  const safeDetail = detail.replace(/[<>&]/g, "").slice(0, 2000);
  return `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html><head><meta charset="utf-8"><title>${safeTitle}</title>
<style>html,body{margin:0;height:100%;font-family:system-ui,sans-serif;background:#f4f4f5;color:#18181b}
main{box-sizing:border-box;min-height:100%;display:flex;align-items:center;justify-content:center;padding:2rem}
.card{max-width:36rem;background:#fff;border:1px solid #d4d4d8;border-radius:12px;padding:1.5rem;box-shadow:0 10px 30px #00000014}
h1{margin:0 0 .75rem;font-size:1.25rem}p{margin:0;line-height:1.5;color:#3f3f46;white-space:pre-wrap}</style></head>
<body><main><div class="card"><h1>${safeTitle}</h1><p>${safeDetail}</p></div></main></body></html>`)}`;
}

async function launchBackend(): Promise<number> {
  const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const userData = app.getPath("userData");
  const backendEntry = path.join(appRoot, "dist", "desktop-backend.js");
  if (!existsSync(backendEntry)) throw new Error(`Backend-Datei fehlt: ${backendEntry}`);
  const buildId = resolveDesktopBuildId(appRoot);
  process.env.NOVA_BUILD_ID = buildId;
  process.env.NOVA_APP_VERSION = app.getVersion();
  configureLlamaPaths({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, appRoot, modelsDir: path.join(userData, "models"), userData });
  configureColibriPaths({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, appRoot });
  await logStartupHealth();
  mkdirSync(app.getPath("userData"), { recursive: true, mode: 0o700 });
  const resourcesPath = process.env.NOVA_RESOURCES_PATH || process.resourcesPath;
  const whisperDir = process.env.AUTOMATON_WHISPER_DIR
    || (app.isPackaged
      ? path.join(resourcesPath, "models", "whisper")
      : path.join(appRoot, "resources", "models", "whisper"));
  process.env.AUTOMATON_WHISPER_DIR = whisperDir;
  process.env.NOVA_RESOURCES_PATH = resourcesPath;
  const { child, ready } = startBackend({
    appRoot,
    userData: app.getPath("userData"),
    token,
    whisperDir,
    smokeTest,
    storage: vaultStorage,
    isPackaged: app.isPackaged,
    resourcesPath,
  }, {
    onMonitorStatus: (active) => { monitorActive = active; updateTray(); },
    onNotification: (message) => { if (Notification.isSupported()) new Notification({ title: PRODUCT_NAME, body: message }).show(); },
    onExit: () => {
      if (stopping) return;
      dialog.showErrorBox(PRODUCT_NAME, "Der Hintergrunddienst wurde beendet. Bitte starte die App neu.");
      app.quit();
    },
  });
  backend = child;
  return ready;
}

async function start(): Promise<void> {
  const port = await launchBackend();
  // Trailing slash so relative asset URLs and SPA routing resolve under /{token}/.
  const url = `http://127.0.0.1:${port}/${token}/`;
  // CommonJS preload (.cjs): ESM preload.js fails under Electron sandbox ("Cannot use import statement outside a module").
  const preloadPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "preload.cjs");
  window = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 760,
    minHeight: 550,
    title: PRODUCT_NAME,
    autoHideMenuBar: true,
    backgroundColor: "#f4f4f5",
    webPreferences: { preload: preloadPath, nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, devTools: true },
  });
  window.webContents.on("preload-error", (_event, preload, error) => {
    console.error("preload-error", preload, error);
  });
  window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    console.error("did-fail-load", { errorCode, errorDescription, validatedURL, isMainFrame });
    if (!isMainFrame || smokeTest || hybridVerify) return;
    void window?.loadURL(rendererErrorPage(
      "Oberfläche konnte nicht geladen werden",
      `Fehler ${errorCode}: ${errorDescription}\nURL: ${validatedURL}\nBitte die App neu starten. Wenn das Problem bleibt, DevTools (Ctrl+Shift+I) prüfen.`,
    ));
  });
  window.webContents.on("render-process-gone", (_event, details) => {
    console.error("render-process-gone", details);
    if (smokeTest || hybridVerify) return;
    void window?.loadURL(rendererErrorPage(
      "Renderer abgestürzt",
      `Grund: ${details.reason} (exit ${details.exitCode}). Die Oberfläche wird neu geladen…`,
    ));
    setTimeout(() => { if (window && !window.isDestroyed()) void window.loadURL(url); }, 800);
  });
  window.webContents.on("unresponsive", () => {
    console.error("webContents unresponsive");
  });
  window.webContents.on("responsive", () => {
    console.error("webContents responsive again");
  });
  if (!smokeTest && !hybridVerify) {
    const icon = app.isPackaged ? path.join(process.resourcesPath, "tray", process.platform === "win32" ? "icon.ico" : "icon.png") : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "build", process.platform === "win32" ? "icon.ico" : "icon.png");
    tray = new Tray(icon); tray.setToolTip(PRODUCT_NAME); updateTray(); tray.on("double-click", showWindow);
    window.on("close", event => { if (!stopping) { event.preventDefault(); window?.hide(); } });
  }
  const allowMicrophone = (_contents: unknown, permission: string) => permission === "media";
  window.webContents.session.setPermissionRequestHandler((_contents, permission, callback) => { callback(allowMicrophone(_contents, permission)); });
  window.webContents.session.setPermissionCheckHandler((_contents, permission) => allowMicrophone(_contents, permission));
  window.webContents.on("before-input-event", (event, input) => {
    if (!isDevToolsToggle(input)) return;
    event.preventDefault();
    if (window?.webContents.isDevToolsOpened()) window.webContents.closeDevTools();
    else window?.webContents.openDevTools({ mode: "detach" });
  });
  if (!smokeTest && (process.env.AUTOMATON_DEVTOOLS === "1" || process.argv.includes("--devtools"))) window.webContents.openDevTools({ mode: "detach" });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, target) => {
    const allowed = new Set([url, url.replace(/\/$/, ""), `${url.replace(/\/$/, "")}/`]);
    if (!allowed.has(target)) event.preventDefault();
  });
  licensePath = app.isPackaged ? path.join(process.resourcesPath, "licenses", "THIRD_PARTY_LICENSES.txt") : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "THIRD_PARTY_LICENSES.txt");
  setAppMenu();
  await window.loadURL(url);
  if (!smokeTest && !hybridVerify) attachDictationHotkey();
  if (smokeTest) {
    const checks = await window.webContents.executeJavaScript(`(async () => {
      const deadline = Date.now() + 10000;
      while (!document.querySelector('[data-testid="nav-dashboard"]') && Date.now() < deadline) await new Promise(r => setTimeout(r, 100));
      const names = ['chat', 'code', 'automation', 'monitor', 'settings'];
      const missing = names.filter(name => !document.querySelector('[data-testid="nav-' + name + '"]'));
      if (missing.length) throw Error('React navigation missing: ' + missing.join(','));
      const root = location.pathname + '/api';
      const mode = await (await fetch(root + '/mode')).json();
      const status = await (await fetch(root + '/status')).json();
      if (!['simple','pro'].includes(mode.mode) || status.autonomousAvailable || status.heartbeatAvailable || status.selfModificationAvailable) throw Error('Mode or safety state invalid');
      const rootElement = document.querySelector('[data-testid="main-content"]')?.parentElement?.parentElement;
      if (!rootElement) throw Error('App shell missing');
      const pageBackground = getComputedStyle(rootElement).backgroundColor;
      if (pageBackground !== 'rgb(9, 9, 11)') throw Error('NOVA stylesheet missing: ' + pageBackground);
      return { title: document.title, reactNavigation: true, mode: mode.mode, locksVerified: true, pageBackground };
    })()`, true) as { title: string; reactNavigation: boolean; mode: string; locksVerified: boolean; pageBackground: string };
    if (!window.isVisible() || checks.title !== PRODUCT_NAME) throw new Error("React desktop window did not render");
    writeSmokeResult({ ok: true, windowVisible: true, ...checks, port, sqliteVerified: true, vaultVerified: true, userData: app.getPath("userData") });
    app.quit();
    return;
  }
  if (hybridVerify) {
    const checks = await window.webContents.executeJavaScript(`(async () => {
      const deadline = Date.now() + 20000;
      let verbunden = false;
      while (Date.now() < deadline) {
        const body = document.body?.innerText || "";
        if (body.includes("Verbunden")) { verbunden = true; break; }
        if (body.includes("Backend nicht erreichbar")) throw Error("Backend nicht erreichbar");
        await new Promise(r => setTimeout(r, 200));
      }
      if (!verbunden) throw Error("Verbunden indicator missing: " + (document.body?.innerText || "").slice(0, 400));
      const hasBridge = typeof (window).novaDesktop?.pickDirectory === "function"
        && typeof (window).electronAPI?.pickDirectory === "function";
      const root = location.pathname.replace(/\\/?$/, "") + "/api";
      const status = await (await fetch(root + "/status")).json();
      const bodySnippet = (document.body?.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 300);
      const rootHtml = (document.querySelector("#root")?.innerHTML || "").slice(0, 200);
      return { title: document.title, verbunden: true, hasBridge, budgetState: status.budgetState, href: location.href, bodySnippet, rootHtml, novaType: typeof (window).novaDesktop };
    })()`, true) as { title: string; verbunden: boolean; hasBridge: boolean; budgetState: string; href: string };
    const shot = await window.webContents.capturePage();
    const shotPath = path.join(smokeDir || app.getPath("userData"), "hybrid-verbunden.png");
    mkdirSync(path.dirname(shotPath), { recursive: true });
    writeFileSync(shotPath, shot.toPNG());
    writeSmokeResult({ ok: true, windowVisible: !!window.isVisible(), screenshot: shotPath, port, ...checks, userData: app.getPath("userData") });
    app.quit();
    return;
  }
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", showWindow);
  app.whenReady().then(start).catch((error: unknown) => {
    console.error("desktop startup failed", error);
    if (smokeTest || hybridVerify) { writeSmokeResult({ ok: false, error: error instanceof Error ? error.message : "Desktop startup failed" }); app.exit(1); }
    else {
      const detail = error instanceof Error && error.message ? `\n\n${error.message}` : "";
      dialog.showErrorBox(PRODUCT_NAME, `Die Desktop-App konnte nicht gestartet werden.${detail}`);
      app.quit();
    }
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => {
    stopping = true;
    dictation?.unregister();
    dictation = undefined;
    clearDictationHide();
    if (dictationOverlay && !dictationOverlay.isDestroyed()) dictationOverlay.destroy();
    dictationOverlay = undefined;
    tray?.destroy();
    tray = undefined;
    stopActiveBrowser();
    void stopActiveSidecar();
    if (backend?.connected) backend.disconnect();
    else backend?.kill();
  });
}
