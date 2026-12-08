/**
 * Colibri MoE model catalog (JustVugg setup_catalog + setup_download).
 * Live path: Python recommend/assess + model_fit. Fallback: catalog-static.json.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import {
  findColibriRoot,
  resolvePythonBinary,
  type ColibriTierMode,
} from "./colibri-status.js";

export const COLIBRI_UPSTREAM_SHA = "3f367b9bd0b426db1856948c0df94219e1b1a0b7";

export type ModelWeightFormat =
  | "gguf"
  | "colibri-int4"
  | "safetensors"
  | "fp8"
  | "qpack"
  | "unknown";

export type ColibriSizeTier = "sweet-spot" | "workstation" | "ultra" | "other";

export type ColibriModelFitStatus =
  | "vram"
  | "tiered"
  | "not-enough-disk"
  | "not-enough-ram"
  | "unknown";

export type ColibriCatalogModel = {
  id: string;
  name: string;
  family: string;
  repo: string;
  revision?: string;
  summary?: string;
  engine: "colibri";
  format: ModelWeightFormat;
  sizeTier: ColibriSizeTier;
  downloadGb: number;
  sizesEstimated?: boolean;
  ramMinGb?: number;
  ramGoodGb?: number;
  vramHintGb?: number;
  diskFreeGb?: number;
  fit: ColibriModelFitStatus;
  fitReason?: string;
  estimatedTokPerSec?: number;
  placementTier?: ColibriTierMode;
  ultraWarning?: string;
  installed?: boolean;
  recommended?: boolean;
};

export type ColibriCatalogResponse = {
  source: "live" | "static-fallback";
  upstreamSha: string;
  message?: string;
  models: ColibriCatalogModel[];
};

export type ColibriDownloadResult = {
  ok: boolean;
  id: string;
  message?: string;
  modelDir?: string;
  bytesTotal?: number;
  bytesDone?: number;
  diskRefused?: boolean;
  cancelled?: boolean;
};

export type ColibriActivateResult = {
  ok: boolean;
  id: string;
  engineSwitched: boolean;
  localEngine: "colibri";
  message?: string;
  needsDownload?: boolean;
  modelDir?: string;
};

const ULTRA_WARNING =
  "Ultra / NVMe-Tiering: benötigt viel RAM und mehrere hundert GB freien NVMe-Speicher, niedrige Token-Rate.";

const GB = 1_000_000_000;

type StaticEntry = {
  id: string;
  family: string;
  name: string;
  repo: string;
  disk_gb: number;
  ram_min_gb: number;
  ram_good_gb: number;
  dense_gb: number;
  size_class: string;
  summary: string;
  revision?: string;
  include?: string[];
  modality?: string;
  resident_gb?: number;
  experts_gb?: number;
  active_gb?: number;
  layers?: number;
  tpf?: number;
  cost?: string;
  default_pick?: boolean;
  rank?: number;
};

type LiveRow = {
  id: string;
  name: string;
  family: string;
  repo: string;
  revision?: string;
  download_gb: number;
  ram_min_gb: number;
  ram_good_gb: number;
  dense_gb?: number;
  kind?: string;
  summary?: string;
  status: string;
  fits?: boolean;
  reason?: string;
  recommended?: boolean;
  estimate?: { tier?: string; tok_s?: number; where?: string; why?: string } | null;
  include?: string[];
  size_class?: string;
  resident_gb?: number;
  installed?: boolean;
};

export function inferWeightFormat(include: readonly string[] | undefined, family: string): ModelWeightFormat {
  const joined = (include ?? []).join(" ").toLowerCase();
  if (joined.includes(".gguf")) return "gguf";
  if (joined.includes("fp8") || joined.includes(".fp8")) return "fp8";
  if (joined.includes("qpack") || joined.includes(".qpack")) return "qpack";
  if (joined.includes(".safetensors")) return "safetensors";
  // Colibri MoE containers (default for catalog families without GGUF includes).
  if (family) return "colibri-int4";
  return "unknown";
}

export function inferSizeTier(diskGb: number, sizeClass: string, modality?: string): ColibriSizeTier {
  if (modality === "image") return "other";
  if (diskGb >= 200) return "ultra";
  if (diskGb >= 40 || sizeClass === "large") return "workstation";
  if (sizeClass === "small" && diskGb > 0) return "sweet-spot";
  return "other";
}

export function mapAssessToFit(
  status: string,
  estimateTier?: string | null,
): { fit: ColibriModelFitStatus; placementTier?: ColibriTierMode } {
  if (status === "needs-disk") return { fit: "not-enough-disk" };
  if (status === "needs-ram") return { fit: "not-enough-ram" };
  if (status === "unsupported") return { fit: "unknown" };
  const tier = (estimateTier || "").toLowerCase();
  if (tier === "gpu") return { fit: "vram", placementTier: "gpu" };
  if (tier === "hybrid") return { fit: "tiered", placementTier: "hybrid" };
  if (tier === "ram") return { fit: "tiered", placementTier: "ram" };
  if (tier === "ssd") return { fit: "tiered", placementTier: "ssd" };
  if (status === "good" || status === "tight") {
    // Without a decode estimate, treat as tiered (RAM/NVMe capable) rather than inventing vram.
    return { fit: "tiered", placementTier: sizeClassProxyTier(status) };
  }
  return { fit: "unknown" };
}

function sizeClassProxyTier(_status: string): ColibriTierMode | undefined {
  return undefined;
}

/** Pure fit helper for tests with mocked hardware (no Python). */
export function fitCatalogEntryAgainstHardware(
  entry: { disk_gb: number; ram_min_gb: number; ram_good_gb: number; size_class: string; dense_gb?: number },
  hardware: { ramTotalGb: number | null; diskFreeGb: number | null; vramGb?: number | null },
  estimateTier?: string | null,
): { fit: ColibriModelFitStatus; fitReason: string; placementTier?: ColibriTierMode } {
  const ramBytes = hardware.ramTotalGb == null ? null : hardware.ramTotalGb * GB;
  const diskBytes = hardware.diskFreeGb == null ? null : hardware.diskFreeGb * GB;
  const needDisk = entry.disk_gb * GB * 1.02 + 2 * GB;
  if (ramBytes != null && ramBytes < entry.ram_min_gb * GB) {
    return {
      fit: "not-enough-ram",
      fitReason: `Benötigt mindestens ${entry.ram_min_gb} GB RAM (dichtes Residual + Experten-Cache); verfügbar ca. ${hardware.ramTotalGb?.toFixed(1)} GB.`,
    };
  }
  if (diskBytes != null && diskBytes < needDisk) {
    return {
      fit: "not-enough-disk",
      fitReason: `Download benötigt ca. ${(needDisk / GB).toFixed(0)} GB freien Speicher; frei ca. ${hardware.diskFreeGb?.toFixed(0)} GB.`,
    };
  }
  const mapped = mapAssessToFit(
    hardware.ramTotalGb != null && hardware.ramTotalGb < entry.ram_good_gb ? "tight" : "good",
    estimateTier,
  );
  if (mapped.fit === "vram") {
    return {
      fit: "vram",
      fitReason: "Gewichte passen weitgehend in den GPU-VRAM (model_fit: gpu).",
      placementTier: "gpu",
    };
  }
  if (mapped.fit === "tiered") {
    const place = mapped.placementTier ?? (entry.size_class === "small" ? "ram" : "ssd");
    return {
      fit: "tiered",
      fitReason:
        entry.size_class === "small"
          ? `Modell läuft aus dem RAM (Ziel ca. ${entry.ram_good_gb} GB).`
          : "Dichter Teil im RAM; Experten streamen von NVMe (Tiering).",
      placementTier: place,
    };
  }
  return { fit: mapped.fit, fitReason: "Fit konnte nicht bestimmt werden.", placementTier: mapped.placementTier };
}

function toModel(
  raw: {
    id: string;
    name: string;
    family: string;
    repo: string;
    revision?: string;
    downloadGb: number;
    ramMinGb?: number;
    ramGoodGb?: number;
    denseGb?: number;
    summary?: string;
    include?: string[];
    sizeClass?: string;
    modality?: string;
    status?: string;
    reason?: string;
    recommended?: boolean;
    estimate?: LiveRow["estimate"];
    installed?: boolean;
    sizesEstimated?: boolean;
    diskFreeGb?: number;
  },
): ColibriCatalogModel {
  const sizeClass = raw.sizeClass ?? "small";
  const sizeTier = inferSizeTier(raw.downloadGb, sizeClass, raw.modality);
  const mapped = mapAssessToFit(raw.status ?? "unknown", raw.estimate?.tier);
  let fit = mapped.fit;
  let fitReason = translateReason(raw.reason, fit, raw.estimate);
  if (raw.status === "needs-disk") fit = "not-enough-disk";
  if (raw.status === "needs-ram") fit = "not-enough-ram";
  if (!fitReason) {
    if (fit === "vram") fitReason = "Läuft mit Gewichten im GPU-VRAM.";
    else if (fit === "tiered") fitReason = "Läuft mit RAM/NVMe-Tiering.";
    else if (fit === "not-enough-disk") fitReason = "Zu wenig freier Speicherplatz für den Download.";
    else if (fit === "not-enough-ram") fitReason = "Zu wenig RAM für den dichten Residual-Anteil.";
    else fitReason = "Fit unbekannt (Hardware nicht gemessen).";
  }
  return {
    id: raw.id,
    name: raw.name,
    family: raw.family,
    repo: raw.repo,
    revision: raw.revision,
    summary: raw.summary,
    engine: "colibri",
    format: inferWeightFormat(raw.include, raw.family),
    sizeTier,
    downloadGb: raw.downloadGb,
    sizesEstimated: raw.sizesEstimated,
    ramMinGb: raw.ramMinGb,
    ramGoodGb: raw.ramGoodGb,
    vramHintGb: raw.denseGb,
    diskFreeGb: raw.diskFreeGb,
    fit,
    fitReason,
    estimatedTokPerSec: raw.estimate?.tok_s,
    placementTier: mapped.placementTier,
    ultraWarning: sizeTier === "ultra" ? ULTRA_WARNING : undefined,
    installed: raw.installed,
    recommended: raw.recommended,
  };
}

function translateReason(
  reason: string | undefined,
  fit: ColibriModelFitStatus,
  estimate: LiveRow["estimate"],
): string | undefined {
  if (estimate?.where) return String(estimate.where).slice(0, 240);
  if (estimate?.why && fit !== "vram" && fit !== "tiered") return String(estimate.why).slice(0, 240);
  if (!reason) return undefined;
  // Keep upstream English reason but prefix for DE UI clarity.
  if (fit === "not-enough-disk") return `Zu wenig Speicherplatz: ${reason}`;
  if (fit === "not-enough-ram") return `Zu wenig RAM: ${reason}`;
  return reason.slice(0, 240);
}

function readStaticCatalog(root: string): StaticEntry[] {
  const file = path.join(root, "catalog-static.json");
  if (!fs.existsSync(file)) return [];
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { models?: StaticEntry[] };
  return Array.isArray(parsed.models) ? parsed.models : [];
}

function probeHwQuick(root: string, python: string | null, modelsDir: string): {
  ramTotalGb: number | null;
  diskFreeGb: number | null;
  vramGb: number | null;
} {
  if (!python) {
    return {
      ramTotalGb: Math.round((os.totalmem() / GB) * 100) / 100,
      diskFreeGb: freeDiskGb(modelsDir),
      vramGb: null,
    };
  }
  const code = [
    "import json,sys,os",
    "sys.path.insert(0, sys.argv[1])",
    "target=sys.argv[2] if len(sys.argv)>2 else None",
    "out={'ramTotalGb':None,'diskFreeGb':None,'vramGb':None}",
    "try:",
    "  from setup_hw import detect",
    "  hw=detect(target_dir=target or None, probe_gpu=True)",
    "  mem=hw.get('memory') or {}",
    "  disk=hw.get('disk') or {}",
    "  gpu=hw.get('gpu') or {}",
    "  vk=gpu.get('vulkan') or {}",
    "  nvidia=(gpu.get('nvidia') or hw.get('nvidia') or [])",
    "  if mem.get('total') is not None: out['ramTotalGb']=round(mem['total']/1e9,2)",
    "  if disk.get('free_bytes') is not None: out['diskFreeGb']=round(disk['free_bytes']/1e9,2)",
    "  vram=vk.get('budget_bytes') or vk.get('device_local_bytes')",
    "  if vram is None and nvidia: vram=nvidia[0].get('total_bytes')",
    "  if vram is not None: out['vramGb']=round(vram/1e9,2)",
    "except Exception as e:",
    "  out['error']=str(e)[:200]",
    "print(json.dumps(out))",
  ].join("\n");
  const result = spawnSync(python, ["-c", code, root, modelsDir], {
    encoding: "utf8",
    timeout: 12_000,
    windowsHide: true,
  });
  if (result.status !== 0 || !result.stdout?.trim()) {
    return {
      ramTotalGb: Math.round((os.totalmem() / GB) * 100) / 100,
      diskFreeGb: freeDiskGb(modelsDir),
      vramGb: null,
    };
  }
  try {
    const parsed = JSON.parse(result.stdout.trim()) as {
      ramTotalGb?: number | null;
      diskFreeGb?: number | null;
      vramGb?: number | null;
    };
    return {
      ramTotalGb: parsed.ramTotalGb ?? Math.round((os.totalmem() / GB) * 100) / 100,
      diskFreeGb: parsed.diskFreeGb ?? freeDiskGb(modelsDir),
      vramGb: parsed.vramGb ?? null,
    };
  } catch {
    return {
      ramTotalGb: Math.round((os.totalmem() / GB) * 100) / 100,
      diskFreeGb: freeDiskGb(modelsDir),
      vramGb: null,
    };
  }
}

export function freeDiskGb(dir: string): number | null {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const st = fs.statfsSync(dir);
    return Math.round(((st.bavail * st.bsize) / GB) * 100) / 100;
  } catch {
    try {
      // Node < 18.15 fallback via df is omitted; null = unknown.
      return null;
    } catch {
      return null;
    }
  }
}

function loadLiveCatalog(root: string, python: string, modelsDir: string): ColibriCatalogResponse | null {
  const code = [
    "import json,sys,os",
    "root,models_dir=sys.argv[1],sys.argv[2]",
    "sys.path.insert(0, root)",
    "from setup_catalog import catalog, recommend, as_dict",
    "from setup_hw import detect",
    "import setup_download",
    "hw=detect(target_dir=models_dir, probe_gpu=True)",
    "mem=hw.get('memory') or {}",
    "disk=hw.get('disk') or {}",
    "ram=mem.get('total'); free=disk.get('free_bytes')",
    "os_name=hw.get('os') or ('windows' if os.name=='nt' else 'linux')",
    "machine=(hw.get('cpu') or {}).get('machine') or 'x86_64'",
    "downloaded={}",
    "for entry in catalog():",
    "  d=os.path.join(models_dir, 'colibri', entry.id)",
    "  man=setup_download.read_manifest(d) if os.path.isdir(d) else None",
    "  if man:",
    "    downloaded[entry.id]=setup_download.bytes_present(d, man.get('files') or [])",
    "fit=None",
    "try:",
    "  from model_fit import machine_from_hw, disk_kind",
    "  fit=machine_from_hw(hw, disk=disk_kind(models_dir))",
    "except Exception:",
    "  pass",
    "rows=recommend(ram, free, os_name=os_name, machine=machine, downloaded=downloaded, include_images=False, fit=fit)",
    "out=[]",
    "for row in rows:",
    "  d=as_dict(row)",
    "  entry=row['entry']",
    "  d['include']=list(entry.include or ())",
    "  d['size_class']=entry.size_class",
    "  d['dense_gb']=entry.dense_gb",
    "  d['resident_gb']=entry.resident_gb",
    "  model_dir=os.path.join(models_dir, 'colibri', entry.id)",
    "  d['installed']=bool(setup_download.is_complete(model_dir)) if os.path.isdir(model_dir) else False",
    "  out.append(d)",
    "print(json.dumps({'source':'live','diskFreeGb': None if free is None else round(free/1e9,2), 'models': out}))",
  ].join("\n");

  const result = spawnSync(python, ["-c", code, root, modelsDir], {
    encoding: "utf8",
    timeout: 25_000,
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.status !== 0 || !result.stdout?.trim()) return null;
  try {
    const parsed = JSON.parse(result.stdout.trim()) as {
      models: LiveRow[];
      diskFreeGb?: number | null;
    };
    const models = (parsed.models || []).map((row) =>
      toModel({
        id: row.id,
        name: row.name,
        family: row.family,
        repo: row.repo,
        revision: row.revision,
        downloadGb: row.download_gb,
        ramMinGb: row.ram_min_gb,
        ramGoodGb: row.ram_good_gb,
        denseGb: row.dense_gb ?? row.resident_gb,
        summary: row.summary,
        include: row.include,
        sizeClass: row.size_class,
        modality: row.kind,
        status: row.status,
        reason: row.reason,
        recommended: row.recommended,
        estimate: row.estimate,
        installed: row.installed,
        diskFreeGb: parsed.diskFreeGb ?? undefined,
      }),
    );
    return {
      source: "live",
      upstreamSha: COLIBRI_UPSTREAM_SHA,
      models,
    };
  } catch {
    return null;
  }
}

function loadStaticFallback(
  root: string,
  hardware: { ramTotalGb: number | null; diskFreeGb: number | null; vramGb: number | null },
  message: string,
): ColibriCatalogResponse {
  const entries = readStaticCatalog(root);
  const models = entries
    .filter((e) => (e.modality ?? "text") === "text")
    .map((entry) => {
      const assessed = fitCatalogEntryAgainstHardware(entry, hardware);
      // Prefer vram when mocked/probed estimate says gpu and enough VRAM for dense part.
      let estimateTier: string | null = null;
      if (
        hardware.vramGb != null
        && entry.dense_gb > 0
        && hardware.vramGb >= entry.dense_gb
        && assessed.fit === "tiered"
        && entry.size_class === "small"
      ) {
        estimateTier = "gpu";
      } else if (assessed.placementTier) {
        estimateTier = assessed.placementTier;
      }
      const remapped = estimateTier
        ? fitCatalogEntryAgainstHardware(entry, hardware, estimateTier)
        : assessed;
      return toModel({
        id: entry.id,
        name: entry.name,
        family: entry.family,
        repo: entry.repo,
        revision: entry.revision,
        downloadGb: entry.disk_gb,
        ramMinGb: entry.ram_min_gb,
        ramGoodGb: entry.ram_good_gb,
        denseGb: entry.dense_gb,
        summary: entry.summary,
        include: entry.include,
        sizeClass: entry.size_class,
        modality: entry.modality,
        status:
          remapped.fit === "not-enough-disk"
            ? "needs-disk"
            : remapped.fit === "not-enough-ram"
              ? "needs-ram"
              : "good",
        reason: remapped.fitReason,
        estimate: remapped.placementTier
          ? { tier: remapped.placementTier }
          : remapped.fit === "vram"
            ? { tier: "gpu" }
            : null,
        sizesEstimated: false,
        diskFreeGb: hardware.diskFreeGb ?? undefined,
        installed: false,
      });
    });
  return {
    source: "static-fallback",
    upstreamSha: COLIBRI_UPSTREAM_SHA,
    message,
    models,
  };
}

export function loadColibriCatalog(options?: {
  modelsDir?: string;
  roots?: string[];
  env?: NodeJS.ProcessEnv;
  /** Test injection: force static path. */
  forceStatic?: boolean;
  hardwareOverride?: { ramTotalGb: number | null; diskFreeGb: number | null; vramGb?: number | null };
}): ColibriCatalogResponse {
  const env = options?.env ?? process.env;
  const root = findColibriRoot(options?.roots) ?? findColibriRoot();
  const modelsDir = options?.modelsDir ?? path.join(os.homedir(), ".nova", "models");
  if (!root) {
    return {
      source: "static-fallback",
      upstreamSha: COLIBRI_UPSTREAM_SHA,
      message: "Colibri-Skripte fehlen — kein Katalog verfügbar.",
      models: [],
    };
  }
  const python = resolvePythonBinary(env);
  const hardware = options?.hardwareOverride
    ? {
        ramTotalGb: options.hardwareOverride.ramTotalGb,
        diskFreeGb: options.hardwareOverride.diskFreeGb,
        vramGb: options.hardwareOverride.vramGb ?? null,
      }
    : probeHwQuick(root, python, modelsDir);

  if (!options?.forceStatic && python && fs.existsSync(path.join(root, "setup_catalog.py"))) {
    const live = loadLiveCatalog(root, python, modelsDir);
    if (live && live.models.length) return live;
  }

  const why = !python
    ? "Python fehlt — statischer Katalog (JustVugg@3f367b9) als Fallback."
    : !fs.existsSync(path.join(root, "setup_catalog.py"))
      ? "setup_catalog.py fehlt — statischer Katalog als Fallback."
      : "Live-Katalog fehlgeschlagen — statischer Katalog (JustVugg@3f367b9) als Fallback.";
  return loadStaticFallback(root, hardware, why);
}

export function colibriModelDir(modelsDir: string, id: string): string {
  return path.join(modelsDir, "colibri", id);
}

export function assertDiskForDownload(
  downloadGb: number,
  diskFreeGb: number | null,
): { ok: true } | { ok: false; message: string } {
  const need = downloadGb * 1.02 + 2;
  if (diskFreeGb == null) {
    return {
      ok: false,
      message: `Freier Speicherplatz konnte nicht ermittelt werden. Für „${downloadGb.toFixed(1)} GB“ Download bitte mindestens ca. ${need.toFixed(0)} GB frei halten.`,
    };
  }
  if (diskFreeGb < need) {
    return {
      ok: false,
      message: `Zu wenig freier Speicherplatz: Download ca. ${downloadGb.toFixed(1)} GB (plus Reserve → ~${need.toFixed(0)} GB nötig), frei ca. ${diskFreeGb.toFixed(0)} GB.`,
    };
  }
  return { ok: true };
}

export async function downloadColibriCatalogModel(input: {
  id: string;
  modelsDir: string;
  onProgress?: (p: { received: number; total: number; phase: "downloading" | "verifying" }) => void;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
  roots?: string[];
}): Promise<ColibriDownloadResult> {
  const root = findColibriRoot(input.roots) ?? findColibriRoot();
  if (!root) {
    return { ok: false, id: input.id, message: "Colibri-Skripte fehlen — Download nicht möglich." };
  }
  const python = resolvePythonBinary(input.env);
  if (!python) {
    return { ok: false, id: input.id, message: "Python 3 fehlt — Colibri-Download benötigt setup_download.py." };
  }
  if (!fs.existsSync(path.join(root, "setup_download.py")) || !fs.existsSync(path.join(root, "setup_catalog.py"))) {
    return { ok: false, id: input.id, message: "setup_catalog.py / setup_download.py fehlen im Bundle." };
  }

  const catalog = loadColibriCatalog({
    modelsDir: input.modelsDir,
    roots: root ? [root] : input.roots,
    env: input.env,
  });
  const entry = catalog.models.find((m) => m.id === input.id);
  if (!entry) return { ok: false, id: input.id, message: `Unbekanntes Colibri-Modell: ${input.id}` };

  const disk = freeDiskGb(input.modelsDir) ?? entry.diskFreeGb ?? null;
  const gate = assertDiskForDownload(entry.downloadGb, disk);
  if (!gate.ok) {
    return { ok: false, id: input.id, message: gate.message, diskRefused: true };
  }

  const modelDir = colibriModelDir(input.modelsDir, input.id);
  fs.mkdirSync(modelDir, { recursive: true });

  const progressFile = path.join(modelDir, ".nova-download-progress.json");
  const code = [
    "import json,sys,os,traceback",
    "root, mid, dest, progress_path = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]",
    "sys.path.insert(0, root)",
    "import setup_catalog, setup_download",
    "entry = setup_catalog.by_id(mid)",
    "if entry is None:",
    "  print(json.dumps({'ok':False,'error':'unknown id'})); sys.exit(2)",
    "token = setup_download.hf_token()",
    "files = setup_download.list_repo_files(entry.repo, entry.revision, include=entry.include, exclude=entry.exclude, token=token)",
    "total = sum(int(s['size']) for s in files)",
    "def progress(ev):",
    "  payload={'received': int(ev.get('done') or 0),'total': int(ev.get('total') or total),'phase':'downloading'}",
    "  tmp=progress_path+'.tmp'",
    "  open(tmp,'w').write(json.dumps(payload))",
    "  os.replace(tmp, progress_path)",
    "setup_download.download_repo(entry.repo, entry.revision, dest, files, token=token, progress=progress)",
    "open(progress_path,'w').write(json.dumps({'received': total,'total': total,'phase':'verifying'}))",
    "print(json.dumps({'ok':True,'total': total,'dir': dest}))",
  ].join("\n");

  return await new Promise<ColibriDownloadResult>((resolve) => {
    const child = spawn(python, ["-c", code, root, input.id, modelDir, progressFile], {
      env: input.env ?? process.env,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let killed = false;
    let settled = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (result: ColibriDownloadResult) => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      if (killTimer) clearTimeout(killTimer);
      input.signal?.removeEventListener("abort", onAbort);
      resolve(result);
    };

    const forceKill = () => {
      const pid = child.pid;
      if (!pid) {
        try { child.kill(); } catch { /* already gone */ }
        return;
      }
      if (process.platform === "win32") {
        // Kill the whole tree — setup_download may spawn curl/HF helpers.
        try {
          spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], {
            windowsHide: true,
            timeout: 8_000,
          });
        } catch {
          try { child.kill(); } catch { /* ignore */ }
        }
        return;
      }
      try { child.kill("SIGTERM"); } catch { /* ignore */ }
      killTimer = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch { /* ignore */ }
      }, 1_500);
    };

    const timer = setInterval(() => {
      try {
        if (!fs.existsSync(progressFile)) return;
        const p = JSON.parse(fs.readFileSync(progressFile, "utf8")) as {
          received?: number;
          total?: number;
          phase?: "downloading" | "verifying";
        };
        input.onProgress?.({
          received: p.received ?? 0,
          total: p.total ?? Math.round(entry.downloadGb * GB),
          phase: p.phase ?? "downloading",
        });
      } catch { /* ignore */ }
    }, 500);

    const onAbort = () => {
      killed = true;
      forceKill();
    };
    if (input.signal?.aborted) onAbort();
    else input.signal?.addEventListener("abort", onAbort);

    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
    child.on("error", (error) => {
      finish({
        ok: false,
        id: input.id,
        modelDir,
        cancelled: killed,
        message: killed ? "Download abgebrochen." : (error.message || "Download-Fehler").slice(0, 400),
      });
    });
    child.on("close", (codeExit) => {
      if (killed || input.signal?.aborted) {
        finish({ ok: false, id: input.id, message: "Download abgebrochen.", modelDir, cancelled: true });
        return;
      }
      try {
        const line = stdout.trim().split(/\r?\n/).filter(Boolean).pop();
        const parsed = line ? JSON.parse(line) as { ok?: boolean; total?: number; error?: string } : null;
        if (codeExit === 0 && parsed?.ok) {
          input.onProgress?.({ received: parsed.total ?? 0, total: parsed.total ?? 0, phase: "verifying" });
          try {
            fs.writeFileSync(
              path.join(modelDir, ".nova-complete"),
              JSON.stringify({ id: input.id, total: parsed.total ?? null, at: new Date().toISOString() }),
              { encoding: "utf8", mode: 0o600 },
            );
            for (const junk of [
              progressFile,
              `${progressFile}.tmp`,
            ]) {
              try { fs.rmSync(junk, { force: true }); } catch { /* ignore */ }
            }
          } catch { /* marker is best-effort */ }
          finish({
            ok: true,
            id: input.id,
            modelDir,
            bytesTotal: parsed.total,
            bytesDone: parsed.total,
            message: "Colibri-Modell heruntergeladen.",
          });
          return;
        }
        finish({
          ok: false,
          id: input.id,
          modelDir,
          message: (parsed?.error || stderr || stdout || `Download fehlgeschlagen (exit ${codeExit})`).slice(0, 400),
        });
      } catch (error) {
        finish({
          ok: false,
          id: input.id,
          modelDir,
          message: (error instanceof Error ? error.message : stderr || "Download-Fehler").slice(0, 400),
        });
      }
    });
  });
}

export function isColibriModelInstalled(modelsDir: string, id: string, roots?: string[]): boolean {
  const dir = colibriModelDir(modelsDir, id);
  if (!fs.existsSync(dir)) return false;
  const root = findColibriRoot(roots) ?? findColibriRoot();
  const python = resolvePythonBinary();
  if (!root || !python || !fs.existsSync(path.join(root, "setup_download.py"))) {
    return fs.existsSync(path.join(dir, "config.json")) || fs.existsSync(path.join(dir, ".colibri-download.json"));
  }
  const code = [
    "import json,sys",
    "sys.path.insert(0, sys.argv[1])",
    "import setup_download",
    "print('1' if setup_download.is_complete(sys.argv[2]) else '0')",
  ].join("\n");
  const result = spawnSync(python, ["-c", code, root, dir], { encoding: "utf8", timeout: 8_000, windowsHide: true });
  return result.status === 0 && result.stdout.trim() === "1";
}
