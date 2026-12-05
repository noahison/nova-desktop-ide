import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, Notification, safeStorage, screen, shell, Tray } from "electron";
import { chooseProjectDirectory } from "./directory-dialog.js";
import { isDevToolsToggle } from "./devtools.js";
import { menuCopy, menuLocale, type MenuLocale } from "./menus.js";
import { sendToBackend, startBackend } from "./backend-process.js";
import { stopActiveBrowser } from "./browser-session.js";
import { configureLlamaPaths, stopActiveSidecar } from "./llama-sidecar.js";
import { startWindowsKeyWatch } from "./dictation-keys.js";
import { DICTATION_ACCELERATOR, dictationCopy, DictationHotkey } from "./dictation-hotkey.js";
import { dictationOverlayDocument } from "./dictation-overlay.js";
import { pasteIntoForeground } from "./dictation-paste.js";
import type { SafeStorageLike } from "./vault-bridge.js";
import type { ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: "Local Agent Command Center", submenu: [{ label: copy.data, click: () => { void shell.openPath(app.getPath("userData")); } }, { label: copy.licenses, click: () => { void shell.openPath(licensePath); } }, { type: "separator" }, { role: "quit", label: copy.quit }] }]));
}
ipcMain.handle("nova-pick-directory", async (event) => {
  const host = window;
  if (!host || event.sender !== host.webContents) return null;
  return chooseProjectDirectory({
    showOpenDialog: (options) => dialog.showOpenDialog(host, options),
  });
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
function showDictationOverlay(message: string): void {
  if (!message) {
    if (dictationOverlay && !dictationOverlay.isDestroyed()) dictationOverlay.hide();
    return;
  }
  if (!dictationOverlay || dictationOverlay.isDestroyed()) {
    dictationOverlay = new BrowserWindow({
      width: 300,
      height: 52,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      closable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      hasShadow: false,
      backgroundColor: "#00000000",
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
    });
    dictationOverlay.setIgnoreMouseEvents(true);
    dictationOverlay.setAlwaysOnTop(true, "screen-saver");
  }
  const area = screen.getPrimaryDisplay().workArea;
  dictationOverlay.setBounds({
    x: Math.round(area.x + (area.width - 300) / 2),
    y: Math.round(area.y + area.height - 52 - 64),
    width: 300,
    height: 52,
  });
  void dictationOverlay.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(dictationOverlayDocument(message))}`);
  if (!dictationOverlay.isVisible()) dictationOverlay.showInactive();
}
function attachDictationHotkey(): void {
  dictation = new DictationHotkey({
    copy: () => dictationCopy(uiLocale),
    watchKeys: (onHeld) => {
      const stopPoll = startWindowsKeyWatch(onHeld);
      const registered = globalShortcut.register(DICTATION_ACCELERATOR, () => onHeld(true));
      return () => {
        stopPoll();
        if (registered) globalShortcut.unregister(DICTATION_ACCELERATOR);
      };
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
      showDictationOverlay(message);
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
    writeClipboard: (text) => { clipboard.writeText(text); },
    pasteKeys: () => pasteIntoForeground(),
  });
  dictation.register();
}
ipcMain.on("nova-dictation-report", (event, value) => {
  if (!window || event.sender !== window.webContents) return;
  void dictation?.report(value);
});
const token = randomBytes(32).toString("hex");
app.setName("Local Agent Command Center");
const smokeTest = process.argv.includes("--desktop-smoke-test");
const hybridVerify = process.argv.includes("--hybrid-verify");
const smokeDir = process.env.AUTOMATON_DESKTOP_SMOKE_DIR;
if (smokeTest || hybridVerify) {
  if (!smokeDir || !path.isAbsolute(smokeDir)) throw new Error("A separate absolute smoke-test directory is required.");
  app.setPath("userData", smokeDir);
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

async function launchBackend(): Promise<number> {
  const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const userData = app.getPath("userData");
  configureLlamaPaths({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, appRoot, modelsDir: path.join(userData, "models"), userData });
  mkdirSync(app.getPath("userData"), { recursive: true, mode: 0o700 });
  const whisperDir = process.env.AUTOMATON_WHISPER_DIR || (app.isPackaged ? path.join(process.resourcesPath, "models", "whisper") : path.join(appRoot, "resources", "models", "whisper"));
  const { child, ready } = startBackend({ appRoot, userData: app.getPath("userData"), token, whisperDir, smokeTest, storage: vaultStorage }, {
    onMonitorStatus: (active) => { monitorActive = active; updateTray(); },
    onNotification: (message) => { if (Notification.isSupported()) new Notification({ title: "Automaton", body: message }).show(); },
    onExit: () => {
      if (stopping) return;
      dialog.showErrorBox("Local Agent Command Center", "Der Hintergrunddienst wurde beendet. Bitte starte die App neu.");
      app.quit();
    },
  });
  backend = child;
  return ready;
}

async function start(): Promise<void> {
  const port = await launchBackend();
  const url = `http://127.0.0.1:${port}/${token}`;
  // CommonJS preload (.cjs): ESM preload.js fails under Electron sandbox ("Cannot use import statement outside a module").
  const preloadPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "preload.cjs");
  window = new BrowserWindow({ width: 1200, height: 800, minWidth: 760, minHeight: 550, title: "Local Agent Command Center", autoHideMenuBar: true, webPreferences: { preload: preloadPath, nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, devTools: true } });
  window.webContents.on("preload-error", (_event, preload, error) => {
    console.error("preload-error", preload, error);
  });
  if (!smokeTest && !hybridVerify) {
    const icon = app.isPackaged ? path.join(process.resourcesPath, "tray", process.platform === "win32" ? "icon.ico" : "icon.png") : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "build", process.platform === "win32" ? "icon.ico" : "icon.png");
    tray = new Tray(icon); tray.setToolTip("Automaton"); updateTray(); tray.on("double-click", showWindow);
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
  window.webContents.on("will-navigate", (event, target) => { if (target !== url) event.preventDefault(); });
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
    if (!window.isVisible() || checks.title !== "Local Agent Command Center") throw new Error("React desktop window did not render");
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
    if (smokeTest || hybridVerify) { writeSmokeResult({ ok: false, error: error instanceof Error ? error.message : "Desktop startup failed" }); app.exit(1); }
    else { dialog.showErrorBox("Local Agent Command Center", "Die Desktop-App konnte nicht gestartet werden."); app.quit(); }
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
