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
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { assessLlamaTree, expectedFlavor, isCudaStubName, isFragmentName, isLfsPointerFile, isPeFile } from "./llama-win-pack.mjs";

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
function purgeLeftovers(dir, flavor) {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    let stat;
    try {
      stat = statSync(file);
    } catch {
      continue;
    }
    if (!stat.isFile() || name === ".gitkeep") continue;
    const drop = isFragmentName(name) || isLfsPointerFile(file) || (flavor !== "cuda" && isCudaStubName(name));
    if (!drop) continue;
    rmSync(file, { force: true });
    console.log(`[fetch-llama-win] removed ${name}`);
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

function shouldKeep(name, packFlavor) {
  const lower = name.toLowerCase();
  if (isFragmentName(name)) return false;
  if (packFlavor !== "cuda" && isCudaStubName(name)) return false;
  if (lower === "llama-server.exe") return true;
  if (lower.endsWith(".dll")) return true;
  if (lower.startsWith("license")) return true;
  return false;
}

async function main() {
  mkdirSync(dest, { recursive: true });
  const packFlavor = expectedFlavor();
  purgeLeftovers(dest, packFlavor);
  const ready = assessLlamaTree(dest, packFlavor);
  if (ready.ok) {
    console.log(`[fetch-llama-win] already have ${packFlavor} engine in ${dest}; skip download`);
    return;
  }

  const work = path.join(tmpdir(), `nova-llama-win-${process.pid}`);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const zipPath = path.join(work, assetName);
  console.log(`[fetch-llama-win] downloading ${url}`);
  await download(url, zipPath);
  const zipSize = statSync(zipPath).size;
  console.log(`[fetch-llama-win] zip size ${zipSize} bytes`);
  if (zipSize < 5_000_000) {
    throw new Error(`[fetch-llama-win] zip is incomplete (${zipSize} bytes): ${url}`);
  }
  const unpacked = path.join(work, "out");
  extractZip(zipPath, unpacked);

  let copied = 0;
  for (const file of collectFiles(unpacked)) {
    const base = path.basename(file);
    if (!shouldKeep(base, packFlavor)) continue;
    if (isLfsPointerFile(file)) continue;
    const target = path.join(dest, base);
    if (base.toLowerCase().startsWith("license") && existsSync(target) && !isLfsPointerFile(target) && statSync(target).size > 200) {
      continue;
    }
    writeFileSync(target, readFileSync(file));
    copied += 1;
  }

  purgeLeftovers(dest, packFlavor);
  const report = assessLlamaTree(dest, packFlavor);
  if (!report.ok || !isPeFile(path.join(dest, "llama-server.exe"))) {
    throw new Error(`[fetch-llama-win] ${report.errors.join("; ") || "llama-server.exe is not a PE"}`);
  }
  const impl = path.join(dest, "llama-server-impl.dll");
  console.log(`[fetch-llama-win] wrote ${copied} files; flavor=${packFlavor} llama-server.exe=${statSync(path.join(dest, "llama-server.exe")).size} llama-server-impl.dll=${statSync(impl).size}`);
  rmSync(work, { recursive: true, force: true });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
