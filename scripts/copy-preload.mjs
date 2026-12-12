#!/usr/bin/env node
/**
 * Cross-platform: copy electron/preload.cjs → desktop-dist/preload.cjs
 * and embed the short git SHA as __NOVA_BUILD_ID__ for contextBridge.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "electron", "preload.cjs");
const destDir = path.join(root, "desktop-dist");
const dest = path.join(destDir, "preload.cjs");
const buildIdPath = path.join(destDir, "build-id.txt");

function shortSha() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: root,
      encoding: "utf8",
    }).trim();
  } catch {
    return process.env.NOVA_BUILD_ID?.trim() || "dev";
  }
}

const buildId = shortSha().replace(/[^A-Za-z0-9._-]/g, "").slice(0, 32) || "dev";
fs.mkdirSync(destDir, { recursive: true });
let text = fs.readFileSync(src, "utf8");
if (!text.includes("__NOVA_BUILD_ID_PLACEHOLDER__")) {
  console.warn("copy-preload: placeholder missing in electron/preload.cjs — copying verbatim");
} else {
  text = text.replaceAll("__NOVA_BUILD_ID_PLACEHOLDER__", buildId);
}
fs.writeFileSync(dest, text);
fs.writeFileSync(buildIdPath, `${buildId}\n`);
console.log(`copy-preload: wrote ${path.relative(root, dest)} (build ${buildId})`);
