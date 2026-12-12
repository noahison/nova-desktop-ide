#!/usr/bin/env node
/**
 * Refresh Windows whisper-cli (no SDL2) + app-local MSVC/OpenMP DLLs into resources/models/whisper.
 * Keeps an existing ggml-*.bin model. Intended for maintainers / CI refresh.
 *
 * Usage:
 *   node scripts/fetch-whisper-win.mjs [--tag b5907]
 */
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const outDir = path.join(repoRoot, "resources", "models", "whisper");
const args = process.argv.slice(2);
const tagIdx = args.indexOf("--tag");
const tag = tagIdx >= 0 ? args[tagIdx + 1] : "b5907";
const whisperZipUrl = `https://github.com/ggerganov/whisper.cpp/releases/download/${tag}/whisper-bin-x64.zip`;
const vcRedistUrl = "https://aka.ms/vs/17/release/vc_redist.x64.exe";

async function download(url, dest) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`download failed ${res.status} ${url}`);
  await pipeline(res.body, createWriteStream(dest));
}

function run(cmd, cmdArgs, opts = {}) {
  const result = spawnSync(cmd, cmdArgs, { stdio: "inherit", ...opts });
  if (result.status !== 0) throw new Error(`${cmd} exited ${result.status}`);
}

async function extractZip(zipPath, dest) {
  await fs.mkdir(dest, { recursive: true });
  run("unzip", ["-qo", zipPath, "-d", dest]);
}

async function extractVcRuntimeDlls(exePath, dest) {
  const data = await fs.readFile(exePath);
  const marker = Buffer.from("MSCF");
  let offset = data.indexOf(marker);
  // Prefer the large attached container (second MSCF is often tiny UX cab).
  let best = -1;
  let bestSize = 0;
  while (offset >= 0) {
    if (offset + 12 <= data.length) {
      const size = data.readUInt32LE(offset + 8);
      if (size > bestSize && size < data.length) {
        best = offset;
        bestSize = size;
      }
    }
    offset = data.indexOf(marker, offset + 4);
  }
  if (best < 0) throw new Error("no CAB found in vc_redist");
  // Use 7z listing size from PE overlay when CAB header size is wrong.
  const cabPath = path.join(dest, "attached.cab");
  await fs.writeFile(cabPath, data.subarray(best));
  const attachedOut = path.join(dest, "attached_out");
  await fs.mkdir(attachedOut, { recursive: true });
  run("cabextract", ["-d", attachedOut, cabPath]);
  // a12 = vcRuntimeMinimum cab (contains vcomp/msvcp/vcruntime)
  const minCab = path.join(attachedOut, "a12");
  const cabMin = path.join(dest, "cab_min");
  await fs.mkdir(cabMin, { recursive: true });
  run("cabextract", ["-d", cabMin, minCab]);
  const map = {
    "msvcp140.dll_amd64": "msvcp140.dll",
    "vcruntime140.dll_amd64": "vcruntime140.dll",
    "vcruntime140_1.dll_amd64": "vcruntime140_1.dll",
    "vcomp140.dll_amd64": "vcomp140.dll",
  };
  for (const [from, to] of Object.entries(map)) {
    await fs.copyFile(path.join(cabMin, from), path.join(outDir, to));
  }
}

async function main() {
  await fs.mkdir(outDir, { recursive: true });
  const tmp = await fs.mkdtemp(path.join(repoRoot, "tmp-whisper-"));
  try {
    const zipPath = path.join(tmp, "whisper-bin-x64.zip");
    console.log(`[fetch-whisper-win] downloading ${whisperZipUrl}`);
    await download(whisperZipUrl, zipPath);
    const unzipped = path.join(tmp, "zip");
    await extractZip(zipPath, unzipped);
    const release = path.join(unzipped, "Release");
    const copyNames = [
      "whisper-cli.exe",
      "whisper.dll",
      "ggml.dll",
      "ggml-base.dll",
    ];
    for (const name of copyNames) {
      await fs.copyFile(path.join(release, name), path.join(outDir, name));
    }
    for (const name of await fs.readdir(release)) {
      if (/^ggml-cpu-.*\.dll$/i.test(name)) {
        await fs.copyFile(path.join(release, name), path.join(outDir, name));
      }
    }
    // Drop SDL2 if a previous bundle left it behind — whisper-cli does not import it.
    await fs.rm(path.join(outDir, "SDL2.dll"), { force: true });

    const vcPath = path.join(tmp, "vc_redist.x64.exe");
    console.log(`[fetch-whisper-win] downloading ${vcRedistUrl}`);
    await download(vcRedistUrl, vcPath);
    await extractVcRuntimeDlls(vcPath, path.join(tmp, "vc"));

    await fs.writeFile(
      path.join(outDir, "SOURCE.txt"),
      [
        `Whisper.cpp Windows CPU binaries: ggerganov/whisper.cpp release ${tag}`,
        "  asset: whisper-bin-x64.zip (non-BLAS)",
        "  used: whisper-cli.exe + whisper.dll + ggml*.dll (not whisper-stream / SDL2)",
        "Model: keep existing ggml-*.bin in this directory",
        "App-local MSVC runtime from VC++ 2015-2022 Redistributable (x64):",
        "  msvcp140.dll, vcruntime140.dll, vcruntime140_1.dll, vcomp140.dll",
        "",
      ].join("\n"),
    );
    console.log(`[fetch-whisper-win] OK wrote ${outDir}`);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(`[fetch-whisper-win] FAIL ${error instanceof Error ? error.stack || error.message : error}`);
  process.exit(1);
});
