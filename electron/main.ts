import { app, BrowserWindow, dialog, Menu, safeStorage, shell } from "electron";
import { fork, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
let stopping = false;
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
    const child = fork(path.join(appRoot, "dist", "desktop-backend.js"), [], {
      execPath: process.execPath,
      cwd: app.getPath("userData"),
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", AUTOMATON_USER_DATA_DIR: app.getPath("userData"), AUTOMATON_DESKTOP_TOKEN: token, AUTOMATON_DESKTOP_SMOKE_TEST: smokeTest ? "1" : "0" },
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
      const value = message as { type?: unknown; port?: unknown; sqliteVerified?: unknown; vaultVerified?: unknown; id?: unknown; operation?: unknown; value?: unknown };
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
  window = new BrowserWindow({ width: 1200, height: 800, minWidth: 760, minHeight: 550, title: "Local Agent Command Center", autoHideMenuBar: true, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true } });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, target) => { if (target !== url) event.preventDefault(); });
  const licensePath = app.isPackaged ? path.join(process.resourcesPath, "licenses", "THIRD_PARTY_LICENSES.txt") : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "THIRD_PARTY_LICENSES.txt");
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: "Local Agent Command Center", submenu: [{ label: "App-Datenordner öffnen", click: () => { void shell.openPath(app.getPath("userData")); } }, { label: "Drittanbieter-Lizenzen", click: () => { void shell.openPath(licensePath); } }, { type: "separator" }, { role: "quit", label: "Beenden" }] }]));
  await window.loadURL(url);
  if (smokeTest && process.env.AUTOMATON_LEGACY_SMOKE !== "1") {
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
  if (smokeTest && process.env.AUTOMATON_LEGACY_SMOKE === "1") {
    const checks = await window.webContents.executeJavaScript(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      const deadline = Date.now() + 10000;
      while (document.getElementById('spend').textContent === '—' && Date.now() < deadline) await sleep(100);
      const views = ['overview','chatview','memoryview','security','settings'];
      const visited = [];
      for (const id of views) {
        document.querySelector('[data-view="' + id + '"]').click();
        if (document.getElementById(id).hidden || document.querySelector('[data-view="' + id + '"]').getAttribute('aria-current') !== 'page') throw Error('View failed: ' + id);
        visited.push(id);
      }
      if (!document.getElementById('alert').hidden || document.getElementById('spend').textContent === '—') throw Error('Dashboard API failed');
      const root = location.pathname + '/api';
      for (const route of ['/status','/logs','/tasks','/audit','/memory','/config']) { const r = await fetch(root + route); if (!r.ok) throw Error('API failed: ' + route); await r.json(); }
      document.getElementById('key').value = 'isolated-smoke-test-key-only';
      document.getElementById('price-in').value = '2.5';
      document.getElementById('price-out').value = '4';
      document.getElementById('allow-unknown').checked = true;
      document.getElementById('settings-form').requestSubmit();
      while (document.getElementById('saved').textContent !== 'Gespeichert' && Date.now() < deadline) await sleep(100);
      if (document.getElementById('saved').textContent !== 'Gespeichert' || document.getElementById('key').value || !document.getElementById('key-status').textContent.includes('••••')) throw Error('Settings save or masking failed');
      const savedConfig = await (await fetch(root + '/config')).json();
      if (savedConfig.inputPriceUsdPerMillion !== 2.5 || savedConfig.outputPriceUsdPerMillion !== 4 || savedConfig.allowUnknownModelPrices !== true) throw Error('Model pricing settings were not saved');
      const blocked = [...document.querySelectorAll('#security button')].filter(x => x.disabled && x.textContent === 'Gesperrt').length;
      if (blocked !== 3) throw Error('Safety controls not blocked');
      while (document.getElementById('mode-message').textContent.includes('geladen') && Date.now() < deadline) await sleep(100);
      document.getElementById('mode-pro').click();
      while (document.getElementById('mode-pro').getAttribute('aria-pressed') !== 'true' && Date.now() < deadline) await sleep(100);
      if (document.getElementById('agent-management').hidden) throw Error('Pro view did not open');
      document.getElementById('agent-name').value = 'Smoke Agent';
      document.getElementById('agent-description').value = 'Isolated test';
      document.getElementById('agent-prompt').value = 'Be careful';
      document.getElementById('agent-model').value = 'gpt-4o';
      document.getElementById('agent-skills').value = 'test-skill';
      document.getElementById('agent-form').requestSubmit();
      while (document.getElementById('agent-saved').textContent !== 'Lokal gespeichert' && Date.now() < deadline) await sleep(100);
      if (document.getElementById('agent-saved').textContent !== 'Lokal gespeichert') throw Error('Agent save failed');
      const agents = await (await fetch(root + '/agents')).json();
      if (!agents.some(a => a.name === 'Smoke Agent' && a.skills[0] === 'test-skill')) throw Error('Agent persistence failed');
      document.getElementById('nav-prompts').click();
      if (document.getElementById('promptview').hidden) throw Error('Prompt view failed');
      document.getElementById('prompt-name').value = 'Smoke prompt';
      document.getElementById('prompt-body').value = 'Only for local tests';
      document.getElementById('prompt-form').requestSubmit();
      while (!document.getElementById('prompt-saved').textContent.includes('gespeichert') && Date.now() < deadline) await sleep(100);
      if (!document.getElementById('prompt-saved').textContent.includes('gespeichert')) throw Error('Prompt save failed');
      const post = (route, body) => fetch(root + route, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      document.querySelector('[data-view="memoryview"]').click();
      document.getElementById('document-title').value = 'Smoke document';
      document.getElementById('document-content').value = 'Isolated';
      document.getElementById('document-category').value = 'notes';
      document.getElementById('document-proposal').click();
      while (!document.getElementById('document-saved').textContent.includes('wartet') && Date.now() < deadline) await sleep(100);
      if (!document.getElementById('document-saved').textContent.includes('wartet')) throw Error('Approval proposal failed');
      const proposal = (await (await fetch(root + '/approvals')).json()).find(x => x.payload?.title === 'Smoke document');
      if (!proposal || proposal.status !== 'pending') throw Error('Approval missing');
      const decision = await post('/approvals/decision',{id:proposal.id,decision:'approved'});
      if (!decision.ok || !(await decision.json()).executed) throw Error('Approval did not execute');
      if (!(await (await fetch(root + '/documents')).json()).some(x=>x.title==='Smoke document')) throw Error('Approved document missing');
      if (getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().toLowerCase() !== '#0d0e12') throw Error('Graphite theme missing');
      document.getElementById('mode-simple').click();
      while (document.getElementById('mode-simple').getAttribute('aria-pressed') !== 'true' && Date.now() < deadline) await sleep(100);
      if (!document.getElementById('agent-management').hidden || (await (await fetch(root + '/mode')).json()).mode !== 'simple') throw Error('Simple mode did not persist');
      if (!(await (await fetch(root + '/agents')).json()).some(a => a.name === 'Smoke Agent')) throw Error('Mode switch lost agent data');
      const simulated = await fetch(root + '/pulse/simulate', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source:'Test source.',topics:[],complexity:'simple',length:'short'})});
      if (!simulated.ok || !(await simulated.json()).simulated) throw Error('Pulse simulation failed');
      return {title: document.title, visited, blocked, agentSaved: true, modeApiVerified: true, promptSaved: true, documentApprovalExecuted: true, graphiteTheme: true, pulseSimulationVerified: true};
    })()`, true) as { title: string; visited: string[]; blocked: number };
    const visible = window.isVisible();
    if (!visible || checks.title !== "Local Agent Command Center") throw new Error("Desktop window did not render");
    const disk = readFileSync(path.join(app.getPath("userData"), "desktop-config.json"), "utf8");
    const config = JSON.parse(disk) as { encryptedApiKey?: string; apiKey?: string };
    if (disk.includes("isolated-smoke-test-key-only") || config.apiKey || !config.encryptedApiKey || safeStorage.decryptString(Buffer.from(config.encryptedApiKey, "base64")) !== "isolated-smoke-test-key-only") throw new Error("Encrypted config verification failed");
    writeSmokeResult({ ok: true, windowVisible: visible, ...checks, port, sqliteVerified: true, vaultVerified: true, encryptedFileVerified: true, userData: app.getPath("userData") });
    app.quit();
  }
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } });
  app.whenReady().then(start).catch((error: unknown) => {
    if (smokeTest) { writeSmokeResult({ ok: false, error: error instanceof Error ? error.message : "Desktop startup failed" }); app.exit(1); }
    else { dialog.showErrorBox("Local Agent Command Center", "Die Desktop-App konnte nicht gestartet werden."); app.quit(); }
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => { stopping = true; if (backend?.connected) backend.disconnect(); else backend?.kill(); });
}
