import path from "node:path";
import fs from "node:fs";
import { createDesktopServer } from "./desktop-server.js";
import { createProcessBrowserTransport } from "./infrastructure/browser/electron-browser-transport.js";
import { createProcessRuntimeController } from "./infrastructure/inference/runtime-bridge.js";
import { randomBytes } from "node:crypto";
import { DesktopData, type SecretVault } from "./desktop-data.js";
import { DesktopMonitor } from "./heartbeat/desktop-monitor.js";
import { PulseNewsService } from "./desktop-pulse-service.js";
import type { DesktopWorkflowScheduler } from "./desktop-workflow-scheduler.js";

const dataDir = process.env.AUTOMATON_USER_DATA_DIR;
const token = process.env.AUTOMATON_DESKTOP_TOKEN;
if (!dataDir || !path.isAbsolute(dataDir) || !token || !process.send) {
  throw new Error("Desktop backend requires its parent process and an absolute userData directory.");
}
fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
let sqliteVerified = false;
if (process.env.AUTOMATON_DESKTOP_SMOKE_TEST === "1") {
  // The self-test always runs with an isolated userData directory supplied by the caller.
  const { createDatabase } = await import("./state/database.js");
  const db = createDatabase();
  try {
    db.raw.exec("CREATE TABLE IF NOT EXISTS desktop_smoke_test (value INTEGER NOT NULL)");
    db.raw.exec("INSERT INTO desktop_smoke_test(value) VALUES (42)");
    const row = db.raw.prepare("SELECT value FROM desktop_smoke_test ORDER BY rowid DESC LIMIT 1").get() as { value: number };
    sqliteVerified = row.value === 42;
    if (!sqliteVerified) throw new Error("SQLite self-test failed");
  } finally { db.close(); }
}
function vaultCall(operation: "available" | "encrypt" | "decrypt", value?: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const id = randomBytes(16).toString("hex");
    const timer = setTimeout(() => finish(new Error("Secure storage timed out")), 5000);
    function finish(error?: Error, result?: unknown) { clearTimeout(timer); process.off("message", onMessage); error ? reject(error) : resolve(result); }
    function onMessage(message: unknown) {
      if (!message || typeof message !== "object") return;
      const reply = message as { type?: unknown; id?: unknown; ok?: unknown; result?: unknown };
      if (reply.type === "vault-response" && reply.id === id) finish(reply.ok === true ? undefined : new Error("Secure storage unavailable"), reply.result);
    }
    process.on("message", onMessage);
    if (!process.connected || !process.send) finish(new Error("Secure storage disconnected"));
    else process.send({ type: "vault-request", id, operation, value }, err => { if (err) finish(new Error("Secure storage disconnected")); });
  });
}
const vault: SecretVault = {
  async available() { return (await vaultCall("available")) === true; },
  async encrypt(value) { const result = await vaultCall("encrypt", value); if (typeof result !== "string") throw new Error("Encryption failed"); return result; },
  async decrypt(value) { const result = await vaultCall("decrypt", value); if (typeof result !== "string") throw new Error("Decryption failed"); return result; },
};
let vaultVerified = false;
if (process.env.AUTOMATON_DESKTOP_SMOKE_TEST === "1") {
  const testValue = "isolated-smoke-test-key-only";
  const encrypted = await vault.encrypt(testValue);
  vaultVerified = encrypted !== testValue && await vault.decrypt(encrypted) === testValue;
  if (!vaultVerified) throw new Error("Secure storage self-test failed");
}
const monitoringData = new DesktopData(dataDir, vault);
const pulse = new PulseNewsService(monitoringData);
let workflowScheduler: DesktopWorkflowScheduler | undefined;
let previousNotice = "";
const configuredInterval = Number(process.env.AUTOMATON_DESKTOP_HEARTBEAT_MS || 600_000);
const monitor = new DesktopMonitor(async () => {
  const pending = monitoringData.tasks().filter(task => task.status === "pending" || task.status === "ready").length;
  const status = await monitoringData.status();
  const notice = status.budgetState === "exhausted" ? "Das lokale KI-Budget ist erreicht." : pending ? `${pending} Aufgaben warten auf Prüfung.` : "";
  if (notice && notice !== previousNotice && process.connected) process.send?.({type:"desktop-notification", message:notice});
  previousNotice = notice;
  workflowScheduler?.runIfDue(() => monitor.status().active);
  await pulse.runIfDue(() => monitor.status().active);
}, configuredInterval, () => { if (process.connected) process.send?.({type:"desktop-monitor-status", status:monitor.status()}); });
function readLocalEngine(): "llama" | "colibri" {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir!, "desktop-config.json"), "utf8")) as { localEngine?: unknown };
    return raw.localEngine === "colibri" ? "colibri" : "llama";
  } catch {
    return "llama";
  }
}
const server = createDesktopServer(token, {
  vault,
  desktopMonitor: monitor,
  pulseService: pulse,
  localRuntime: createProcessRuntimeController(() => readLocalEngine()),
  browserTransport: createProcessBrowserTransport(),
  prepareLocalRuntime: process.env.AUTOMATON_DESKTOP_SMOKE_TEST !== "1",
  onWorkflowSchedulerReady: scheduler => { workflowScheduler = scheduler; },
});
process.on("message", (message: unknown) => {
  if (message && typeof message === "object" && "type" in message && message.type === "desktop-monitor-set" && "active" in message && typeof message.active === "boolean") monitor.setActive(message.active);
});
server.on("error", () => { process.exitCode = 1; process.disconnect?.(); });
server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Desktop backend failed to bind.");
  process.send?.({ type: "desktop-ready", port: address.port, sqliteVerified, vaultVerified });
  if (process.env.AUTOMATON_DESKTOP_SMOKE_TEST !== "1") monitor.setActive(true);
});
process.on("disconnect", () => { monitor.close(); monitoringData.close(); server.close(() => process.exit(0)); setTimeout(() => process.exit(1), 3000).unref(); });
