#!/usr/bin/env node
/**
 * Downloads a real Windows llama.cpp release into resources/llama/win32-x64/.
 * Replaces Git-LFS pointer stubs that checkout with lfs:false leaves behind.
 *
 * Default asset: win-vulkan-x64 (GPU via Vulkan without the ~1.4 GB CUDA redistributable).
 * Override with LLAMA_WIN_ASSET=cpu|vulkan|cuda12 and optionally LLAMA_CPP_TAG=b13019.
 */
import { execFileSync } from "node:child_process";
import {
  closeSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dest = path.join(root, "resources", "llama", "win32-x64");
const tag = process.env.LLAMA_CPP_TAG?.trim() || "b13019";
const flavor = (process.env.LLAMA_WIN_ASSET?.trim() || "vulkan").toLowerCase();
const assetName =
  flavor === "cpu"
    ? `llama-${tag}-bin-win-cpu-x64.zip`
    : flavor === "cuda" || flavor === "cuda12"
      ? `llama-${tag}-bin-win-cuda-12.4-x64.zip`
      : `llama-${tag}-bin-win-vulkan-x64.zip`;
const url = `https://github.com/ggml-org/llama.cpp/releases/download/${tag}/${assetName}`;
const LFS_PREFIX = "version https://git-lfs.github.com/spec/v1";
const MIN_EXE = 4096;

function isPointer(file) {
  try {
    const head = readFileSync(file, { encoding: "utf8", flag: "r" }).slice(0, 64);
    return head.startsWith(LFS_PREFIX);
  } catch {
    return false;
  }
}

function isPeExe(file) {
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size < MIN_EXE) return false;
    const buf = Buffer.alloc(2);
    const fd = openSync(file, "r");
    try {
      readSync(fd, buf, 0, 2, 0);
    } finally {
      closeSync(fd);
    }
    return buf[0] === 0x4d && buf[1] === 0x5a;
  } catch {
    return false;
  }
}

async function download(file, target) {
  const response = await fetch(file, { redirect: "follow" });
  if (!response.ok || !response.body) throw new Error(`download failed HTTP ${response.status} for ${file}`);
  await pipeline(response.body, createWriteStream(target));
}

function extractZip(zipPath, outDir) {
  mkdirSync(outDir, { recursive: true });
  try {
    execFileSync("7z", ["x", "-y", `-o${outDir}`, zipPath], { stdio: "inherit" });
    return;
  } catch {
    /* try powershell */
  }
  try {
    execFileSync(
      "powershell.exe",
      ["-NoProfile", "-Command", `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${outDir.replace(/'/g, "''")}' -Force`],
      { stdio: "inherit" },
    );
    return;
  } catch {
    /* try unzip */
  }
  execFileSync("unzip", ["-o", zipPath, "-d", outDir], { stdio: "inherit" });
}

function collectFiles(dir, acc = []) {
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, name.name);
    if (name.isDirectory()) collectFiles(full, acc);
    else acc.push(full);
  }
  return acc;
}

function shouldKeep(name) {
  const lower = name.toLowerCase();
  if (lower === "llama-server.exe") return true;
  if (lower.endsWith(".dll")) return true;
  if (lower.startsWith("license")) return true;
  return false;
}

async function main() {
  mkdirSync(dest, { recursive: true });
  const existing = path.join(dest, "llama-server.exe");
  if (existsSync(existing) && isPeExe(existing) && !isPointer(existing)) {
    const impl = path.join(dest, "llama-server-impl.dll");
    if (existsSync(impl) && statSync(impl).size > 1_000_000) {
      console.log(`[fetch-llama-win] already have PE engine at ${existing} (${statSync(existing).size} bytes); skip download`);
      return;
    }
  }

  const work = path.join(tmpdir(), `nova-llama-win-${process.pid}`);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const zipPath = path.join(work, assetName);
  console.log(`[fetch-llama-win] downloading ${url}`);
  await download(url, zipPath);
  console.log(`[fetch-llama-win] zip size ${statSync(zipPath).size} bytes`);
  const unpacked = path.join(work, "out");
  extractZip(zipPath, unpacked);

  let copied = 0;
  for (const file of collectFiles(unpacked)) {
    const base = path.basename(file);
    if (!shouldKeep(base)) continue;
    const target = path.join(dest, base);
    if (base.toLowerCase().startsWith("license") && existsSync(target) && !isPointer(target) && statSync(target).size > 200) {
      continue;
    }
    writeFileSync(target, readFileSync(file));
    copied += 1;
  }

  const server = path.join(dest, "llama-server.exe");
  if (!isPeExe(server)) {
    throw new Error(`[fetch-llama-win] llama-server.exe missing or not a PE after extract (${server})`);
  }
  const impl = path.join(dest, "llama-server-impl.dll");
  if (!existsSync(impl) || statSync(impl).size < 1_000_000) {
    throw new Error(`[fetch-llama-win] llama-server-impl.dll missing or too small after extract`);
  }
  console.log(`[fetch-llama-win] wrote ${copied} files; llama-server.exe=${statSync(server).size} llama-server-impl.dll=${statSync(impl).size}`);
  rmSync(work, { recursive: true, force: true });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
