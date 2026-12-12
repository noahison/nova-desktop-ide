#!/usr/bin/env node
/**
 * Verify Colibri Windows runtime in resources/ or packaged win-unpacked.
 *
 * Usage:
 *   node scripts/verify-colibri-win.mjs [resources/colibri|win-unpacked] [--strict] [--list]
 *
 * --strict  exit 1 when required scripts/binary missing (use after NSIS package)
 * Default (pre-build PE step): soft — exit 0 so a missing native binary does not block llama.
 */
import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const strict = args.includes("--strict") || process.env.COLIBRI_VERIFY_STRICT === "1";
const listFiles = args.includes("--list");
const positional = args.find((a) => !a.startsWith("-"));
const MIN_EXE = 64 * 1024;

const REQUIRED_SCRIPTS = [
  "openai_server.py",
  "resource_plan.py",
  "setup_hw.py",
  "model_fit.py",
  "doctor.py",
  "setup_catalog.py",
  "setup_download.py",
  "family_registry.py",
  "catalog-static.json",
];

function resolveColibriRoot() {
  if (!positional) return path.join(root, "resources", "colibri");
  const resolved = path.resolve(positional);
  if (existsSync(path.join(resolved, "openai_server.py")) || existsSync(path.join(resolved, "win32-x64"))) {
    return resolved;
  }
  const nested = path.join(resolved, "resources", "colibri");
  if (existsSync(nested)) return nested;
  return resolved;
}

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

function walkRel(dir, prefix = "") {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    try {
      const st = statSync(full);
      if (st.isDirectory()) out.push(...walkRel(full, rel));
      else out.push(`${rel}\t${st.size}`);
    } catch { /* skip */ }
  }
  return out;
}

const colibriRoot = resolveColibriRoot();
const candidates = [
  path.join(colibriRoot, "win32-x64", "colibri.exe"),
  path.join(colibriRoot, "win32-x64", "glm.exe"),
  path.join(colibriRoot, "colibri.exe"),
];

const missingScripts = REQUIRED_SCRIPTS.filter((name) => !existsSync(path.join(colibriRoot, name)));
let binary = null;
let pe = { ok: false, reason: "none" };
for (const file of candidates) {
  pe = peOk(file);
  if (pe.ok) { binary = file; break; }
}

const statusPath = path.join(colibriRoot, "win32-x64", "BUILD-STATUS.txt");
const buildStatus = existsSync(statusPath) ? readFileSync(statusPath, "utf8").trim().split(/\r?\n/)[0] : "unknown";

console.log(`[verify-colibri-win] root=${colibriRoot} strict=${strict}`);
if (listFiles || strict) {
  const listing = walkRel(colibriRoot);
  console.log(`[verify-colibri-win] file count=${listing.length}`);
  for (const line of listing.sort()) console.log(`[verify-colibri-win]   ${line}`);
}

if (!pe.ok || missingScripts.length) {
  console.error(
    `[verify-colibri-win] FAIL binary=${binary ?? candidates[0]} pe=${JSON.stringify(pe)} `
    + `missingScripts=${missingScripts.join(",") || "none"} buildStatus=${buildStatus}`,
  );
  if (strict) {
    console.error("[verify-colibri-win] STRICT: required Colibri scripts/binary missing in packaged resources/colibri.");
    process.exit(1);
  }
  console.error("[verify-colibri-win] Soft fail — llama packaging may continue; UI will report runtimeMissing if shipped.");
  process.exit(0);
}

console.log(`[verify-colibri-win] OK binary=${binary} size=${pe.size} scripts=ok buildStatus=${buildStatus}`);
process.exit(0);
