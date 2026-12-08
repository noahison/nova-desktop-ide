#!/usr/bin/env node
/**
 * Soft-verify Colibri Windows runtime in resources/ or packaged win-unpacked.
 * Never fails the llama path: exits 0 always; prints CLEAR ok/fail for reports.
 *
 * Usage: node scripts/verify-colibri-win.mjs [resources/colibri|win-unpacked]
 */
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = process.argv[2];
const MIN_EXE = 64 * 1024;

function resolveColibriRoot() {
  if (!arg) return path.join(root, "resources", "colibri");
  const resolved = path.resolve(arg);
  if (existsSync(path.join(resolved, "openai_server.py"))) return resolved;
  // win-unpacked layout
  const nested = path.join(resolved, "resources", "colibri");
  if (existsSync(nested)) return nested;
  return resolved;
}

const colibriRoot = resolveColibriRoot();
const candidates = [
  path.join(colibriRoot, "win32-x64", "colibri.exe"),
  path.join(colibriRoot, "win32-x64", "glm.exe"),
  path.join(colibriRoot, "colibri.exe"),
];

function peOk(file) {
  if (!existsSync(file)) return { ok: false, reason: "missing" };
  const size = statSync(file).size;
  if (size < MIN_EXE) return { ok: false, reason: `too small (${size})` };
  const magic = Buffer.alloc(2);
  const fd = openSync(file, "r");
  try { readSync(fd, magic, 0, 2, 0); } finally { closeSync(fd); }
  if (magic[0] !== 0x4d || magic[1] !== 0x5a) return { ok: false, reason: "not MZ/PE" };
  return { ok: true, size };
}

const scripts = ["openai_server.py", "resource_plan.py", "setup_hw.py", "model_fit.py"];
const missingScripts = scripts.filter((name) => !existsSync(path.join(colibriRoot, name)));
let binary = null;
let pe = { ok: false, reason: "none" };
for (const file of candidates) {
  pe = peOk(file);
  if (pe.ok) { binary = file; break; }
}

const statusPath = path.join(colibriRoot, "win32-x64", "BUILD-STATUS.txt");
const buildStatus = existsSync(statusPath) ? readFileSync(statusPath, "utf8").trim().split(/\r?\n/)[0] : "unknown";

if (!pe.ok || missingScripts.length) {
  console.error(`[verify-colibri-win] FAIL binary=${binary ?? candidates[0]} pe=${JSON.stringify(pe)} missingScripts=${missingScripts.join(",") || "none"} buildStatus=${buildStatus}`);
  console.error("[verify-colibri-win] Colibri runtime incomplete — installer may still ship llama; UI reports runtimeMissing.");
  process.exit(0);
}

console.log(`[verify-colibri-win] OK binary=${binary} size=${pe.size} scripts=ok buildStatus=${buildStatus}`);
process.exit(0);
