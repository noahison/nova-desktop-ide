#!/usr/bin/env node
/**
 * Optional Windows code signing for CI.
 * Writes electron-builder variables to GITHUB_ENV only when both secrets are set.
 * An empty or partial pair leaves the installer unsigned and does not fail the job.
 *
 * Secrets: WIN_CSC_LINK (file path or base64 PFX) and WIN_CSC_KEY_PASSWORD.
 * CSC_LINK / CSC_KEY_PASSWORD are accepted as local aliases.
 */
import fs from "node:fs";

const link = (process.env.WIN_CSC_LINK || process.env.CSC_LINK || "").trim();
const password = process.env.WIN_CSC_KEY_PASSWORD || process.env.CSC_KEY_PASSWORD || "";
const githubEnv = process.env.GITHUB_ENV;

function writeEnv(name, value) {
  if (!githubEnv) return;
  if (value.includes("\n") || value.includes("\r")) {
    const marker = `NOVA_${name}_EOF`;
    fs.appendFileSync(githubEnv, `${name}<<${marker}\n${value}\n${marker}\n`);
    return;
  }
  fs.appendFileSync(githubEnv, `${name}=${value}\n`);
}

if (githubEnv) writeEnv("CSC_IDENTITY_AUTO_DISCOVERY", "false");

if (link && password) {
  writeEnv("CSC_LINK", link);
  writeEnv("CSC_KEY_PASSWORD", password);
  console.log("[win-sign] certificate secrets are set; electron-builder will sign the Windows installer.");
} else if (link || password) {
  console.log("[win-sign] signing secrets are incomplete (WIN_CSC_LINK and WIN_CSC_KEY_PASSWORD are both required). Installer stays unsigned.");
} else {
  console.log("[win-sign] no Windows certificate secrets. Installer stays unsigned.");
}
