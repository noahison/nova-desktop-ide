import { fork, type ChildProcess } from "node:child_process";
import path from "node:path";
import { parseBackendMessage, type MainMessage } from "./ipc-protocol.js";
import { dispatchBrowserCommand, stopActiveBrowser } from "./browser-session.js";
import { dispatchRuntimeRequest, stopActiveSidecar } from "./llama-sidecar.js";
import { handleVaultRequest, type SafeStorageLike } from "./vault-bridge.js";

export const BACKEND_START_TIMEOUT_MS = 15_000;

export type BackendOptions = {
  appRoot: string;
  userData: string;
  token: string;
  whisperDir: string;
  smokeTest: boolean;
  storage: SafeStorageLike;
  /** Electron process.resourcesPath when packaged (extraResources live here). */
  resourcesPath?: string;
  isPackaged?: boolean;
};

export type BackendEvents = {
  onMonitorStatus(active: boolean): void;
  onNotification(message: string): void;
  /** The backend exited after a successful start. */
  onExit(): void;
};

export function sendToBackend(child: ChildProcess, message: MainMessage): void {
  if (child.connected) child.send(message);
}

/**
 * Forks the desktop backend. The child is returned immediately so shutdown can
 * reach it during startup; `ready` resolves with its loopback port.
 */
export function startBackend(options: BackendOptions, events: BackendEvents): { child: ChildProcess; ready: Promise<number> } {
  const child = fork(path.join(options.appRoot, "dist", "desktop-backend.js"), [], {
    execPath: process.execPath,
    cwd: options.userData,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      AUTOMATON_USER_DATA_DIR: options.userData,
      AUTOMATON_DESKTOP_TOKEN: options.token,
      AUTOMATON_DESKTOP_SMOKE_TEST: options.smokeTest ? "1" : "0",
      AUTOMATON_WHISPER_DIR: options.whisperDir,
      // Desktop smoke expects classic testids; hybrid-verify keeps the default hybrid UI.
      NOVA_UI: options.smokeTest ? "classic" : (process.env.NOVA_UI || "hybrid"),
      NOVA_BUILD_ID: process.env.NOVA_BUILD_ID || "",
      // Backend is a plain Node fork — no process.resourcesPath. Colibri/llama probes need this.
      NOVA_IS_PACKAGED: options.isPackaged ? "1" : "0",
      NOVA_RESOURCES_PATH: options.resourcesPath || "",
      NOVA_APP_ROOT: options.appRoot,
      NOVA_APP_VERSION: process.env.NOVA_APP_VERSION || "0.2.1",
      NOVA_UPDATE_CHECK: options.smokeTest ? "0" : (process.env.NOVA_UPDATE_CHECK || "1"),
    },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  const ready = new Promise<number>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => finish(new Error("Der Hintergrunddienst ist nicht rechtzeitig gestartet.")), BACKEND_START_TIMEOUT_MS);
    function finish(error?: Error, port?: number) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) { child.kill(); reject(error); } else resolve(port!);
    }
    child.on("error", () => finish(new Error("Der Hintergrunddienst konnte nicht gestartet werden.")));
    child.on("exit", () => {
      stopActiveBrowser();
      void stopActiveSidecar();
      if (!settled) finish(new Error("Der Hintergrunddienst wurde unerwartet beendet."));
      else events.onExit();
    });
    child.on("message", (raw: unknown) => {
      const message = parseBackendMessage(raw);
      if (!message) return;
      switch (message.type) {
        case "desktop-monitor-status": events.onMonitorStatus(message.active); return;
        case "desktop-notification": events.onNotification(message.message); return;
        case "vault-request": {
          const { ok, result } = handleVaultRequest(message.operation, message.value, options.storage, process.platform);
          sendToBackend(child, { type: "vault-response", id: message.id, ok, result });
          return;
        }
        case "runtime-request":
          void dispatchRuntimeRequest(message.operation, message.modelPath, message.contextTokens, message.gpuLayers, message.vramBytes, message.engine ?? "llama").then((outcome) => {
            sendToBackend(child, { type: "runtime-response", id: message.id, ok: outcome.ok, result: outcome.result });
          });
          return;
        case "browser-request":
          void dispatchBrowserCommand(message).then((outcome) => {
            sendToBackend(child, { type: "browser-response", id: message.id, ok: outcome.ok, result: outcome.result });
          });
          return;
        case "desktop-ready":
          if (options.smokeTest && (!message.sqliteVerified || !message.vaultVerified)) finish(new Error("SQLite or safeStorage self-test failed"));
          else finish(undefined, message.port);
      }
    });
  });
  return { child, ready };
}
