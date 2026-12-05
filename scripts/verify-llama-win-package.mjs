#!/usr/bin/env node
/**
 * Post-build check for the Windows hybrid installer layout.
 * Fails if llama-server.exe is missing, a Git-LFS pointer, or not a PE.
 * On win32 also runs `llama-server.exe --version`.
 *
 * Usage: node scripts/verify-llama-win-package.mjs [path-to-win-unpacked]
 * Default root: release-final/win-unpacked
 */
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const unpacked = path.resolve(process.argv[2] || path.join(root, "release-final", "win-unpacked"));
const server = path.join(unpacked, "resources", "llama", "win32-x64", "llama-server.exe");
const impl = path.join(unpacked, "resources", "llama", "win32-x64", "llama-server-impl.dll");
const LFS_PREFIX = "version https://git-lfs.github.com/spec/v1";
const MIN_EXE = 4096;

function fail(message) {
  console.error(`[verify-llama-win] ${message}`);
  process.exit(1);
}

if (!existsSync(unpacked)) fail(`win-unpacked missing: ${unpacked}`);
if (!existsSync(server)) fail(`llama-server.exe missing: ${server}`);

const size = statSync(server).size;
const head = readFileSync(server).subarray(0, 64).toString("utf8");
if (head.startsWith(LFS_PREFIX)) fail(`llama-server.exe is a Git-LFS pointer (${size} bytes): ${server}`);
if (size < MIN_EXE) fail(`llama-server.exe too small (${size} bytes): ${server}`);

const magic = Buffer.alloc(2);
const fd = openSync(server, "r");
try {
  readSync(fd, magic, 0, 2, 0);
} finally {
  closeSync(fd);
}
if (magic[0] !== 0x4d || magic[1] !== 0x5a) fail(`llama-server.exe is not a PE/MZ binary: ${server}`);

if (!existsSync(impl) || statSync(impl).size < 1_000_000) {
  fail(`llama-server-impl.dll missing or too small beside the server`);
}

console.log(`[verify-llama-win] OK llama-server.exe=${size} bytes impl=${statSync(impl).size} bytes path=${server}`);

if (process.platform === "win32") {
  try {
    const out = execFileSync(server, ["--version"], { cwd: path.dirname(server), encoding: "utf8", timeout: 30_000 });
    console.log(`[verify-llama-win] --version:\n${out.trim() || "(empty)"}`);
  } catch (error) {
    fail(`llama-server.exe --version failed: ${error instanceof Error ? error.message : error}`);
  }
} else {
  console.log(`[verify-llama-win] skip --version on ${process.platform} (Windows PE)`);
}
