#!/usr/bin/env node
/**
 * Fails the Windows package when llama-server is missing, a Git-LFS pointer,
 * not a PE, or when unused CUDA stubs / incomplete fragments are present.
 * Default flavor is win-vulkan (`ggml-vulkan.dll` required).
 *
 * Usage:
 *   node scripts/verify-llama-win-package.mjs [path-to-win-unpacked]
 *   node scripts/verify-llama-win-package.mjs --source resources/llama/win32-x64
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assessLlamaTree, expectedFlavor } from "./llama-win-pack.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const sourceFlag = args.indexOf("--source");
const sourceDir = sourceFlag >= 0 ? args[sourceFlag + 1] : "";
const unpackedArg = args.find((arg) => arg !== "--source" && arg !== sourceDir);

function resolveDir() {
  if (sourceDir) return path.resolve(sourceDir);
  const unpacked = path.resolve(unpackedArg || path.join(root, "release-final", "win-unpacked"));
  if (existsSync(path.join(unpacked, "llama-server.exe"))) return unpacked;
  return path.join(unpacked, "resources", "llama", "win32-x64");
}

const dir = resolveDir();
const flavor = expectedFlavor();
const report = assessLlamaTree(dir, flavor);

if (!report.ok) {
  for (const error of report.errors) console.error(`[verify-llama-win] ${error}`);
  console.error(`[verify-llama-win] FAIL flavor=${flavor} dir=${dir}`);
  process.exit(1);
}

const server = path.join(dir, "llama-server.exe");
console.log(`[verify-llama-win] OK flavor=${flavor} dir=${dir}`);

if (process.platform === "win32") {
  try {
    const out = execFileSync(server, ["--version"], { cwd: dir, encoding: "utf8", timeout: 30_000 });
    console.log(`[verify-llama-win] --version:\n${out.trim() || "(empty)"}`);
  } catch (error) {
    console.error(`[verify-llama-win] llama-server.exe --version failed: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
} else {
  console.log(`[verify-llama-win] skip --version on ${process.platform} (Windows PE)`);
}
