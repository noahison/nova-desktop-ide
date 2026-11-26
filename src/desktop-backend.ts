import path from "node:path";
import fs from "node:fs";
import { createDesktopServer } from "./desktop-server.js";
import { randomBytes } from "node:crypto";
import type { SecretVault } from "./desktop-data.js";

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
const server = createDesktopServer(token, { vault });
server.on("error", () => { process.exitCode = 1; process.disconnect?.(); });
server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Desktop backend failed to bind.");
  process.send?.({ type: "desktop-ready", port: address.port, sqliteVerified, vaultVerified });
});
process.on("disconnect", () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(1), 3000).unref(); });
