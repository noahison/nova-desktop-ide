#!/usr/bin/env node
/**
 * Production notice inventory for the desktop app:
 * backend (pnpm --prod), shipped Electron, nova-frontend-hybrid, and nova-frontend.
 * Writes THIRD_PARTY_LICENSES.json, .txt and .md.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COPYLEFT = /\b(LGPL|GPL|AGPL|SSPL|EUPL|OSL|CPAL|MS-RL|CECILL)\b/i;
const PERMISSIVE = /\b(MIT|Apache-2\.0|BSD-[23]-Clause|ISC|0BSD|Unlicense|BlueOak-1\.0\.0|Python-2\.0|Zlib|CC0-1\.0|WTFPL)\b/i;

function packageNameFromLockKey(key) {
  const marker = "node_modules/";
  const idx = key.lastIndexOf(marker);
  return idx === -1 ? key : key.slice(idx + marker.length);
}

function npmProduction(lockPath, source) {
  const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  const rows = [];
  for (const [key, meta] of Object.entries(lock.packages ?? {})) {
    if (!key.startsWith("node_modules/") || !meta || typeof meta !== "object") continue;
    if (meta.dev === true) continue;
    if (typeof meta.version !== "string") continue;
    rows.push({
      name: packageNameFromLockKey(key),
      version: meta.version,
      license: typeof meta.license === "string" && meta.license.trim() ? meta.license.trim() : "UNKNOWN",
      source,
    });
  }
  return rows;
}

function pnpmProduction() {
  const raw = execFileSync("pnpm", ["licenses", "list", "--prod", "--json"], {
    cwd: root,
    encoding: "utf8",
    shell: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  const parsed = JSON.parse(raw);
  const rows = [];
  for (const [license, entries] of Object.entries(parsed)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      const versions = Array.isArray(entry.versions) ? entry.versions : [entry.version].filter(Boolean);
      for (const version of versions) {
        rows.push({
          name: String(entry.name),
          version: String(version),
          license: license || "UNKNOWN",
          source: "backend",
        });
      }
    }
  }
  return rows;
}

function electronPackage() {
  const file = path.join(root, "node_modules", "electron", "package.json");
  const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
  return [{ name: "electron", version: String(pkg.version), license: pkg.license || "MIT", source: "electron" }];
}

function classify(license) {
  const text = license || "UNKNOWN";
  if (text === "UNKNOWN") return "unknown";
  const copyleft = COPYLEFT.test(text);
  const orChoice = /\sOR\s/i.test(text);
  const permissive = PERMISSIVE.test(text);
  if (copyleft && orChoice && permissive) return "dual";
  if (copyleft) return "copyleft";
  if (/\bMPL-/i.test(text)) return "weak";
  return "other";
}

function unique(rows) {
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const key = `${row.source}\0${row.name}\0${row.version}\0${row.license}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  out.sort((a, b) => a.source.localeCompare(b.source) || a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  return out;
}

function countsOf(rows) {
  const counts = {};
  for (const row of rows) counts[row.source] = (counts[row.source] ?? 0) + 1;
  return counts;
}

const bundled = [
  { name: "llama.cpp (Windows/macOS/Linux runtime)", license: "MIT" },
  { name: "whisper.cpp", license: "MIT" },
  { name: "LLVM OpenMP runtime (shipped beside llama.cpp on Windows)", license: "Apache-2.0" },
  { name: "Colibri", license: "Apache-2.0" },
];

const rows = unique([
  ...pnpmProduction(),
  ...electronPackage(),
  ...npmProduction(path.join(root, "nova-frontend-hybrid", "source", "package-lock.json"), "nova-frontend-hybrid"),
  ...npmProduction(path.join(root, "nova-frontend", "package-lock.json"), "nova-frontend"),
]);

const copyleft = rows.filter((row) => classify(row.license) === "copyleft");
const dual = rows.filter((row) => classify(row.license) === "dual");
const weak = rows.filter((row) => classify(row.license) === "weak");
const unknown = rows.filter((row) => classify(row.license) === "unknown");
const generated = new Date().toISOString().slice(0, 10);
const counts = countsOf(rows);

const summary = {
  product: "NOVA Desktop IDE",
  appLicense: "MIT",
  generated,
  counts,
  copyleft,
  dual,
  weak,
  unknown: unknown.map(({ name, version, license, source }) => ({ name, version, license, source })),
  bundled,
};

const lines = [
  "THIRD-PARTY LICENSE NOTICES",
  `NOVA Desktop IDE production inventory, generated ${generated}.`,
  "Trees: backend (pnpm licenses list --prod), electron (shipped runtime), nova-frontend-hybrid, nova-frontend.",
  "Each row is name | version | SPDX from package metadata | tree.",
  "UNKNOWN means the lockfile or pnpm metadata did not report an SPDX id.",
  "This inventory is not a legal opinion.",
  "Electron's packaged binary also includes Chromium's LICENSES.chromium.html from the Electron distribution.",
  "GGUF and other model weights are not covered by the app license; each model file keeps its own license.",
  "",
  copyleft.length
    ? `Copyleft-only packages: ${copyleft.length}. See THIRD_PARTY_LICENSES.md.`
    : "No LGPL, GPL, or AGPL-only package was reported in these production trees.",
  "",
  "PACKAGE INVENTORY",
  "=================",
  ...rows.map((row) => `${row.name}@${row.version} | ${row.license} | ${row.source}`),
  "",
  "BUNDLED NATIVE COMPONENTS",
  "=========================",
  ...bundled.map((row) => `${row.name} | ${row.license}`),
  "",
];

const md = `# Third-party notices — NOVA Desktop IDE

Generated ${generated} by \`node scripts/collect-third-party-notices.mjs\`.

The app itself is MIT. This file plus \`THIRD_PARTY_LICENSES.txt\` is the production notice set for the backend, the shipped Electron runtime, \`nova-frontend-hybrid\`, and the classic \`nova-frontend\`. Package counts: backend ${counts.backend ?? 0}, electron ${counts.electron ?? 0}, nova-frontend-hybrid ${counts["nova-frontend-hybrid"] ?? 0}, nova-frontend ${counts["nova-frontend"] ?? 0}.

## Copyleft

${copyleft.length ? copyleft.map((row) => `- \`${row.name}@${row.version}\` — ${row.license} (${row.source}). LGPL/GPL obligations can include notices, corresponding source, and a way for recipients to relink where the license requires it.`).join("\n") : "The scanned production npm trees do not report an LGPL, GPL, or AGPL-only package. The earlier `rpc-websockets` LGPL-3.0-only entry is not in the current lockfiles."}

${dual.length ? `\nDual-licensed packages that also mention a copyleft id are used under the permissive alternative:\n\n${dual.map((row) => `- \`${row.name}@${row.version}\` — ${row.license} (${row.source})`).join("\n")}\n` : ""}
${weak.length ? `\nWeak-copyleft (MPL) packages:\n\n${weak.map((row) => `- \`${row.name}@${row.version}\` — ${row.license} (${row.source})`).join("\n")}\n` : ""}
${unknown.length ? `\nPackages whose metadata did not report an SPDX id (${unknown.length}) are listed in the inventory as UNKNOWN and still need a look at the package's own LICENSE file before a release that adds new dependencies.\n` : "\nEvery scanned production package reported an SPDX id.\n"}

## Electron and Chromium

\`electron\` is MIT. The packaged Electron binary additionally ships Chromium's third-party notices as \`LICENSES.chromium.html\` inside the Electron distribution. electron-builder includes that file with the app. Those Chromium notices are not copied line by line into this repository.

## Bundled native components

${bundled.map((row) => `- ${row.name}: ${row.license}`).join("\n")}

License files live under \`resources/\` and are packed with the installer.

## Model weights

Downloaded GGUF, Colibri, and other model files are not part of this MIT application. Each file keeps the license chosen by its publisher. Installing a model does not relicense it under MIT.

## What stays on the machine

Chats, the SQLite database, local knowledge, inference, and the OS vault stay on this computer. The app opens a network connection for model downloads, for an optional update check when that feature exists, for web search only after the user turns it on, and for optional cloud API keys.
`;

fs.writeFileSync(path.join(root, "THIRD_PARTY_LICENSES.json"), `${JSON.stringify(summary, null, 2)}\n`);
fs.writeFileSync(path.join(root, "THIRD_PARTY_LICENSES.txt"), `${lines.join("\n")}\n`);
fs.writeFileSync(path.join(root, "THIRD_PARTY_LICENSES.md"), md);
console.log(`[notices] packages=${rows.length} copyleft=${copyleft.length} unknown=${unknown.length} dual=${dual.length} weak=${weak.length}`);
