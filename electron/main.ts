import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, safeStorage, shell, Tray } from "electron";
import { isDevToolsToggle } from "./devtools.js";
import { menuCopy, menuLocale, type MenuLocale } from "./menus.js";
import { fork, type ChildProcess } from "node:child_process";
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
    {label: copy.background, type: "checkbox", checked: monitorActive, click: item => { if (backend?.connected) backend.send({type: "desktop-monitor-set", active: item.checked}); }},
    {type: "separator"},
    {label: copy.quit, click: () => { stopping = true; app.quit(); }},
  ]));
}
function setAppMenu(): void {
  if (!licensePath) return;
  const copy = menuCopy(uiLocale);
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: "Local Agent Command Center", submenu: [{ label: copy.data, click: () => { void shell.openPath(app.getPath("userData")); } }, { label: copy.licenses, click: () => { void shell.openPath(licensePath); } }, { type: "separator" }, { role: "quit", label: copy.quit }] }]));
}
ipcMain.on("nova-locale", (event, value) => {
  if (!window || event.sender !== window.webContents) return;
  const next = menuLocale(value);
  if (next === uiLocale) return;
  uiLocale = next;
  updateTray();
  setAppMenu();
});
const token = randomBytes(32).toString("hex");
app.setName("Local Agent Command Center");
const smokeTest = process.argv.includes("--desktop-smoke-test");
const smokeDir = process.env.AUTOMATON_DESKTOP_SMOKE_DIR;
if (smokeTest) {
  if (!smokeDir || !path.isAbsolute(smokeDir)) throw new Error("A separate absolute smoke-test directory is required.");
  app.setPath("userData", smokeDir);
}
function writeSmokeResult(result: Record<string, unknown>): void {
  if (smokeTest && smokeDir) {
    mkdirSync(smokeDir, { recursive: true });
    writeFileSync(path.join(smokeDir, "smoke-result.json"), JSON.stringify(result, null, 2));
  }
}

function startBackend(): Promise<number> {
  return new Promise((resolve, reject) => {
    const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    mkdirSync(app.getPath("userData"), { recursive: true, mode: 0o700 });
    const whisperDir = process.env.AUTOMATON_WHISPER_DIR || (app.isPackaged ? path.join(process.resourcesPath, "models", "whisper") : path.join(appRoot, "resources", "models", "whisper"));
    const child = fork(path.join(appRoot, "dist", "desktop-backend.js"), [], {
      execPath: process.execPath,
      cwd: app.getPath("userData"),
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", AUTOMATON_USER_DATA_DIR: app.getPath("userData"), AUTOMATON_DESKTOP_TOKEN: token, AUTOMATON_DESKTOP_SMOKE_TEST: smokeTest ? "1" : "0", AUTOMATON_WHISPER_DIR: whisperDir },
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    backend = child;
    let settled = false;
    const timer = setTimeout(() => finish(new Error("Der Hintergrunddienst ist nicht rechtzeitig gestartet.")), 15_000);
    function finish(error?: Error, port?: number) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) { child.kill(); reject(error); } else resolve(port!);
    }
    child.on("error", () => finish(new Error("Der Hintergrunddienst konnte nicht gestartet werden.")));
    child.on("exit", () => {
      if (!settled) finish(new Error("Der Hintergrunddienst wurde unerwartet beendet."));
      else if (!stopping) { dialog.showErrorBox("Local Agent Command Center", "Der Hintergrunddienst wurde beendet. Bitte starte die App neu."); app.quit(); }
    });
    child.on("message", (message: unknown) => {
      if (typeof message !== "object" || message === null) return;
      const value = message as { type?: unknown; port?: unknown; sqliteVerified?: unknown; vaultVerified?: unknown; id?: unknown; operation?: unknown; value?: unknown; status?: {active?: unknown}; message?: unknown };
      if (value.type === "desktop-monitor-status" && typeof value.status?.active === "boolean") { monitorActive = value.status.active; updateTray(); return; }
      if (value.type === "desktop-notification" && typeof value.message === "string" && value.message.length <= 200 && Notification.isSupported()) { new Notification({title: "Automaton", body: value.message}).show(); return; }
      if (value.type === "vault-request" && typeof value.id === "string" && /^[a-f0-9]{32}$/.test(value.id)) {
        const reply = (result: unknown, ok: boolean) => { if (child.connected) child.send({ type: "vault-response", id: value.id, ok, result }); };
        try {
          const available = safeStorage.isEncryptionAvailable() && (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text");
          if (value.operation === "available") reply(available, true);
          else if (!available) throw new Error("Secure OS storage unavailable");
          else if (value.operation === "encrypt" && typeof value.value === "string" && value.value.length <= 512) reply(safeStorage.encryptString(value.value).toString("base64"), true);
          else if (value.operation === "decrypt" && typeof value.value === "string" && value.value.length <= 16384 && /^[A-Za-z0-9+/]+={0,2}$/.test(value.value)) reply(safeStorage.decryptString(Buffer.from(value.value, "base64")), true);
          else throw new Error("Invalid vault request");
        } catch { reply(null, false); }
        return;
      }
      if (value.type === "desktop-ready" && typeof value.port === "number" && Number.isInteger(value.port) && value.port > 0 && value.port <= 65535) {
        if (smokeTest && (value.sqliteVerified !== true || value.vaultVerified !== true)) finish(new Error("SQLite or safeStorage self-test failed"));
        else finish(undefined, value.port);
      }
    });
  });
}

async function start(): Promise<void> {
  const port = await startBackend();
  const url = `http://127.0.0.1:${port}/${token}`;
  window = new BrowserWindow({ width: 1200, height: 800, minWidth: 760, minHeight: 550, title: "Local Agent Command Center", autoHideMenuBar: true, webPreferences: { preload: path.join(path.dirname(fileURLToPath(import.meta.url)), "preload.js"), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, devTools: true } });
  if (!smokeTest) {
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
  if (smokeTest) {
    const checks = await window.webContents.executeJavaScript(`(async () => {
      const deadline = Date.now() + 10000;
      while (!document.querySelector('[data-testid="nav-dashboard"]') && Date.now() < deadline) await new Promise(r => setTimeout(r, 100));
      const names = ['dashboard', 'chat', 'assistants', 'projects', 'pulse', 'knowledge', 'settings'];
      const missing = names.filter(name => !document.querySelector('[data-testid="nav-' + name + '"]'));
      if (missing.length) throw Error('React navigation missing: ' + missing.join(','));
      const root = location.pathname + '/api';
      const mode = await (await fetch(root + '/mode')).json();
      const status = await (await fetch(root + '/status')).json();
      if (!['simple','pro'].includes(mode.mode) || status.autonomousAvailable || status.heartbeatAvailable || status.selfModificationAvailable) throw Error('Mode or safety state invalid');
      const rootElement = document.querySelector('[data-testid="main-content"]')?.parentElement?.parentElement;
      if (!rootElement) throw Error('App shell missing');
      const pageBackground = getComputedStyle(rootElement).backgroundColor;
      if (pageBackground !== 'rgb(13, 14, 18)') throw Error('NOVA stylesheet missing: ' + pageBackground);
      return { title: document.title, reactNavigation: true, mode: mode.mode, locksVerified: true, pageBackground };
    })()`, true) as { title: string; reactNavigation: boolean; mode: string; locksVerified: boolean; pageBackground: string };
    if (!window.isVisible() || checks.title !== "Local Agent Command Center") throw new Error("React desktop window did not render");
    writeSmokeResult({ ok: true, windowVisible: true, ...checks, port, sqliteVerified: true, vaultVerified: true, userData: app.getPath("userData") });
    app.quit();
    return;
  }
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", showWindow);
  app.whenReady().then(start).catch((error: unknown) => {
    if (smokeTest) { writeSmokeResult({ ok: false, error: error instanceof Error ? error.message : "Desktop startup failed" }); app.exit(1); }
    else { dialog.showErrorBox("Local Agent Command Center", "Die Desktop-App konnte nicht gestartet werden."); app.quit(); }
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => { stopping = true; tray?.destroy(); tray = undefined; if (backend?.connected) backend.disconnect(); else backend?.kill(); });
}
