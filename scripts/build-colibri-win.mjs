#!/usr/bin/env node
/**
 * Clone JustVugg/colibri @ pinned SHA and build colibri.exe with MinGW on windows-2022.
 * Never fails the overall job: writes a marker and exits 0 with COLIBRI_BUILD=ok|fail.
 *
 * Env:
 *   COLIBRI_GIT_SHA   default from resources/colibri/SOURCE.txt
 *   COLIBRI_OUT_DIR   default resources/colibri/win32-x64
 *   COLIBRI_SRC_DIR   default .colibri-build (workspace-relative)
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.resolve(process.env.COLIBRI_OUT_DIR || path.join(root, "resources", "colibri", "win32-x64"));
const srcDir = path.resolve(process.env.COLIBRI_SRC_DIR || path.join(root, ".colibri-build"));
const marker = path.join(outDir, "BUILD-STATUS.txt");
const MIN_EXE = 64 * 1024;

function log(msg) {
  console.log(`[build-colibri-win] ${msg}`);
}

function warn(msg) {
  console.error(`[build-colibri-win] ${msg}`);
}

function readPinnedSha() {
  if (process.env.COLIBRI_GIT_SHA?.trim()) return process.env.COLIBRI_GIT_SHA.trim();
  const source = path.join(root, "resources", "colibri", "SOURCE.txt");
  if (!existsSync(source)) return "3f367b9bd0b426db1856948c0df94219e1b1a0b7";
  const text = readFileSync(source, "utf8");
  const match = text.match(/^commit:\s*([0-9a-f]{7,40})/m);
  return match?.[1] ?? "3f367b9bd0b426db1856948c0df94219e1b1a0b7";
}

function isPe(file) {
  try {
    const buf = readFileSync(file).subarray(0, 2);
    return buf[0] === 0x4d && buf[1] === 0x5a && statSync(file).size >= MIN_EXE;
  } catch {
    return false;
  }
}

function writeStatus(ok, detail) {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(marker, `${ok ? "ok" : "fail"}\n${detail}\n`, "utf8");
  if (process.env.GITHUB_ENV) {
    writeFileSync(process.env.GITHUB_ENV, `COLIBRI_BUILD=${ok ? "ok" : "fail"}\n`, { flag: "a" });
  }
}

function findMingwMake() {
  const candidates = [
    "C:\\msys64\\ucrt64\\bin\\mingw32-make.exe",
    "C:\\msys64\\mingw64\\bin\\mingw32-make.exe",
    "mingw32-make",
    "make",
  ];
  for (const exe of candidates) {
    try {
      const r = spawnSync(exe, ["--version"], { encoding: "utf8", windowsHide: true });
      if (r.status === 0) return exe;
    } catch { /* next */ }
  }
  return null;
}

function bashEnvPath() {
  const extras = [
    "C:\\msys64\\ucrt64\\bin",
    "C:\\msys64\\mingw64\\bin",
    "C:\\msys64\\usr\\bin",
  ];
  const cur = process.env.Path || process.env.PATH || "";
  return [...extras, cur].join(";");
}

function failSoft(detail) {
  warn(detail);
  writeStatus(false, detail);
  process.exit(0);
}

const sha = readPinnedSha();
log(`pinned SHA=${sha}`);
mkdirSync(outDir, { recursive: true });

if (process.platform !== "win32") {
  failSoft(`skip native build on ${process.platform}; CI must run on windows-2022`);
}

const make = findMingwMake();
if (!make) {
  failSoft("MinGW make not found (expected MSYS2 UCRT64 mingw32-make). Colibri binary missing → runtimeMissing.");
}

try {
  if (existsSync(srcDir)) rmSync(srcDir, { recursive: true, force: true });
  mkdirSync(srcDir, { recursive: true });
  execFileSync("git", ["init"], { cwd: srcDir, stdio: "inherit" });
  execFileSync("git", ["remote", "add", "origin", "https://github.com/JustVugg/colibri.git"], {
    cwd: srcDir,
    stdio: "inherit",
  });
  // Shallow fetch of the pinned commit (GitHub supports fetch-by-SHA).
  execFileSync("git", ["fetch", "--depth", "1", "origin", sha], { cwd: srcDir, stdio: "inherit" });
  execFileSync("git", ["checkout", "FETCH_HEAD"], { cwd: srcDir, stdio: "inherit" });
  const got = execFileSync("git", ["rev-parse", "HEAD"], { cwd: srcDir, encoding: "utf8" }).trim();
  log(`checked out ${got}`);
  if (!got.startsWith(sha.slice(0, 7))) {
    failSoft(`checkout mismatch: wanted ${sha}, got ${got}`);
  }
} catch (error) {
  failSoft(`git clone/checkout failed: ${error instanceof Error ? error.message : error}`);
}

const cDir = path.join(srcDir, "c");
const env = { ...process.env, Path: bashEnvPath(), PATH: bashEnvPath() };
log(`building with ${make} portable (CPU; VK=0) in ${cDir}`);
const build = spawnSync(make, ["portable"], {
  cwd: cDir,
  env,
  encoding: "utf8",
  windowsHide: true,
  timeout: 45 * 60 * 1000,
});
if (build.stdout) process.stdout.write(build.stdout);
if (build.stderr) process.stderr.write(build.stderr);
if (build.status !== 0) {
  failSoft(`make portable failed with status ${build.status}`);
}

const built = path.join(cDir, "colibri.exe");
if (!existsSync(built) || !isPe(built)) {
  failSoft(`colibri.exe missing or not a PE after build: ${built}`);
}

const dest = path.join(outDir, "colibri.exe");
copyFileSync(built, dest);
// legacy alias for older probes
try { copyFileSync(built, path.join(outDir, "glm.exe")); } catch { /* optional */ }

const shaderSrc = path.join(cDir, "shaders");
const shaderDst = path.join(outDir, "shaders");
mkdirSync(shaderDst, { recursive: true });
if (existsSync(shaderSrc)) {
  for (const name of readdirSync(shaderSrc)) {
    if (!name.endsWith(".spv")) continue;
    copyFileSync(path.join(shaderSrc, name), path.join(shaderDst, name));
  }
}

const size = statSync(dest).size;
log(`OK colibri.exe=${size} bytes → ${dest}`);
writeStatus(true, `colibri.exe ${size} bytes sha=${sha}`);
process.exit(0);
