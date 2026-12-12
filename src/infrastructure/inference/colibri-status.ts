/**
 * Probe Colibri (JustVugg/colibri) scripts/binary without starting the server.
 * Used by GET /inference `colibri` block. Llama paths are never touched here.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

export type LocalEngineId = "llama" | "colibri";

export type ColibriFit = "fits" | "tiered" | "streaming" | "too-large" | "unknown";

/** Placement / tiering mode from setup_hw + model_fit (+ resource_plan). */
export type ColibriTierMode =
  | "gpu"
  | "hybrid"
  | "ram"
  | "ssd"
  | "unavailable"
  | "unknown";

export type ColibriHardware = {
  cpu?: string;
  gpu?: string;
  gpuBackend?: string;
  ramGb?: number;
  ramFreeGb?: number;
  vramGb?: number;
  diskFreeGb?: number;
};

export type ColibriPlanView = {
  mode: string;
  fit: ColibriFit;
  tierMode?: ColibriTierMode;
  hardware?: ColibriHardware;
  estimatedTokPerSec?: number;
  gpu?: string;
  vramGb?: number;
  ramGb?: number;
  notes?: string[];
};

export type ColibriStatusView = {
  available: boolean;
  /** Always optional. The standard engine stays llama.cpp. */
  tier: "optional-pro";
  runtimeMissing?: string[];
  message?: string;
  plan?: ColibriPlanView;
  pythonVersion?: string | null;
  enginePath?: string | null;
};

/** Colibri scripts target CPython 3.10 or newer. */
export const MIN_COLIBRI_PYTHON: readonly [number, number] = [3, 10];

export function parsePythonVersion(text: string): { major: number; minor: number } | null {
  const match = text.trim().match(/(\d+)\.(\d+)/);
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]) };
}

export function pythonMeetsMinimum(version: { major: number; minor: number } | null, min: readonly [number, number] = MIN_COLIBRI_PYTHON): boolean {
  if (!version) return false;
  return version.major > min[0] || (version.major === min[0] && version.minor >= min[1]);
}

export function readPythonVersion(python: string, run: (binary: string) => string | null = defaultPythonVersion): { version: string | null; ok: boolean } {
  const parsed = parsePythonVersion(run(python) ?? "");
  return { version: parsed ? `${parsed.major}.${parsed.minor}` : null, ok: pythonMeetsMinimum(parsed) };
}

function defaultPythonVersion(python: string): string | null {
  try {
    const result = spawnSync(python, ["-c", "import sys; print(f'{sys.version_info[0]}.{sys.version_info[1]}')"], {
      encoding: "utf8",
      timeout: 4_000,
      windowsHide: true,
    });
    if (result.status !== 0) return null;
    return String(result.stdout ?? "").trim();
  } catch {
    return null;
  }
}

export function isLocalEngineId(value: unknown): value is LocalEngineId {
  return value === "llama" || value === "colibri";
}

export function tierModeToFit(tier: ColibriTierMode | string | null | undefined): ColibriFit {
  switch (tier) {
    case "gpu":
      return "fits";
    case "hybrid":
    case "ram":
      return "tiered";
    case "ssd":
      return "streaming";
    case "unavailable":
      return "too-large";
    default:
      return "unknown";
  }
}

/**
 * Packaged Electron: `process.resourcesPath/colibri` (outside asar — Python cannot read asar).
 * The forked backend has no Electron APIs; main passes NOVA_IS_PACKAGED + NOVA_RESOURCES_PATH.
 */
export function resolvePackagedResourcesPath(env: NodeJS.ProcessEnv = process.env): string | null {
  const fromEnv = (env.NOVA_RESOURCES_PATH || env.ELECTRON_RESOURCES_PATH || "").trim();
  if (fromEnv) return path.resolve(fromEnv);
  const fromProcess = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  return fromProcess ? path.resolve(fromProcess) : null;
}

export function isPackagedRuntime(env: NodeJS.ProcessEnv = process.env, explicit?: boolean): boolean {
  if (explicit === true) return true;
  if (explicit === false) return false;
  return env.NOVA_IS_PACKAGED === "1" || env.NOVA_IS_PACKAGED === "true";
}

/** Packaged `resources/colibri` or repo `resources/colibri`. */
export function colibriResourceRoots(options?: {
  isPackaged?: boolean;
  resourcesPath?: string;
  appRoot?: string;
  env?: NodeJS.ProcessEnv;
}): string[] {
  const env = options?.env ?? process.env;
  const packaged = isPackagedRuntime(env, options?.isPackaged);
  const resourcesPath = (options?.resourcesPath?.trim() || resolvePackagedResourcesPath(env) || "").trim();
  const roots: string[] = [];

  if (packaged && resourcesPath) {
    // Installed app: only the extraResources tree. Never guess asar-relative or cwd paths.
    roots.push(path.join(resourcesPath, "colibri"));
    return [...new Set(roots.map((dir) => path.resolve(dir)))];
  }

  if (resourcesPath) roots.push(path.join(resourcesPath, "colibri"));
  if (options?.appRoot) roots.push(path.join(options.appRoot, "resources", "colibri"));
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    roots.push(path.resolve(here, "../../../resources/colibri"));
  } catch { /* non-file URL */ }
  roots.push(path.resolve("resources/colibri"));
  return [...new Set(roots.map((dir) => path.resolve(dir)))];
}

export function findColibriRoot(roots = colibriResourceRoots()): string | null {
  for (const root of roots) {
    if (fs.existsSync(path.join(root, "openai_server.py")) && fs.existsSync(path.join(root, "resource_plan.py"))) {
      return root;
    }
  }
  return null;
}

export function resolvePythonBinary(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | null {
  const preferred = platform === "win32" ? ["python", "python3", "py"] : ["python3", "python"];
  for (const name of preferred) {
    const hit = which(name, env, platform);
    if (hit) return hit;
  }
  return null;
}

function which(command: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | null {
  const pathKey = platform === "win32" ? "Path" : "PATH";
  const raw = env.PATH ?? env.Path ?? process.env[pathKey] ?? process.env.PATH ?? "";
  const parts = raw.split(path.delimiter).filter(Boolean);
  for (const dir of parts) {
    const variants = platform === "win32"
      ? [path.join(dir, command), path.join(dir, `${command}.exe`), path.join(dir, `${command}.cmd`), path.join(dir, `${command}.bat`)]
      : [path.join(dir, command)];
    for (const file of variants) {
      try {
        if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
      } catch { /* continue */ }
    }
  }
  return null;
}

/**
 * Resolve Colibri native engine binary.
 * Prefer `colibri.exe` / `colibri` (JustVugg); accept legacy `glm.exe` / `glm`.
 */
export function resolveColibriEngineBinary(root: string, platform: NodeJS.Platform = process.platform, arch: string = process.arch): string | null {
  const archDir = `${platform}-${arch === "x64" ? "x64" : arch}`;
  const names = platform === "win32"
    ? ["colibri.exe", "glm.exe"]
    : ["colibri", "glm"];
  const candidates: string[] = [];
  for (const name of names) {
    candidates.push(path.join(root, archDir, name));
    if (platform === "win32") candidates.push(path.join(root, "win32-x64", name));
    candidates.push(path.join(root, name));
  }
  for (const file of candidates) {
    try {
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
      if (platform === "win32") {
        const fd = fs.openSync(file, "r");
        const head = Buffer.alloc(2);
        try { fs.readSync(fd, head, 0, 2, 0); } finally { fs.closeSync(fd); }
        if (head[0] !== 0x4d || head[1] !== 0x5a) continue;
        if (fs.statSync(file).size < 4096) continue;
      }
      return file;
    } catch { /* next */ }
  }
  return null;
}

export function missingEngineLabel(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? "colibri.exe" : "colibri";
}

/** Lightweight plan without loading a huge model (no model dir → unknown fit, hardware still probed). */
export function probeColibriStatus(options?: {
  roots?: string[];
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  arch?: string;
  modelDir?: string | null;
  isPackaged?: boolean;
  resourcesPath?: string;
  appRoot?: string;
}): ColibriStatusView {
  const platform = options?.platform ?? process.platform;
  const env = options?.env ?? process.env;
  const packaged = isPackagedRuntime(env, options?.isPackaged);
  const resourcesPath = (options?.resourcesPath?.trim() || resolvePackagedResourcesPath(env) || "").trim();
  const roots = options?.roots ?? colibriResourceRoots({
    isPackaged: options?.isPackaged,
    resourcesPath: options?.resourcesPath,
    appRoot: options?.appRoot,
    env,
  });
  const root = findColibriRoot(roots);
  const missing: string[] = [];
  if (!root) {
    const expected = ["openai_server.py", "resource_plan.py", "setup_hw.py"];
    missing.push(...expected);
    const searched = roots.length ? roots.join(" | ") : "(keine Suchpfade)";
    return {
      available: false,
      tier: "optional-pro",
      runtimeMissing: missing,
      message: `Colibri ist optional (Pro, Python ${MIN_COLIBRI_PYTHON.join(".")}+ erforderlich). Installationsdateien fehlen unter resources/colibri (gesucht: ${searched}).`,
      plan: {
        mode: "unavailable",
        fit: "unknown",
        tierMode: "unavailable",
        notes: [`Scripts nicht gefunden. Erwartet: ${expected.join(", ")}.`],
      },
    };
  }
  const python = resolvePythonBinary(options?.env ?? process.env, platform);
  let pythonVersion: string | null = null;
  if (!python) missing.push("python");
  else {
    const checked = readPythonVersion(python);
    pythonVersion = checked.version;
    if (!checked.ok) missing.push(`python>=${MIN_COLIBRI_PYTHON.join(".")}`);
  }
  const requiredScripts = ["openai_server.py", "resource_plan.py", "setup_hw.py", "model_fit.py"];
  for (const script of requiredScripts) {
    if (!fs.existsSync(path.join(root, script))) missing.push(script);
  }
  const engine = resolveColibriEngineBinary(root, platform, options?.arch ?? String(process.arch));
  if (!engine) missing.push(missingEngineLabel(platform));

  const plan = readPlanHint({
    root,
    python,
    modelDir: options?.modelDir ?? null,
    env: options?.env ?? process.env,
  });

  if (missing.length) {
    const label = missing.join(", ");
    const packagedHint = packaged
      ? ` Gesucht unter ${path.join(resourcesPath || "(NOVA_RESOURCES_PATH)", "colibri")}.`
      : "";
    const pythonHint = missing.some((item) => item === "python" || item.startsWith("python>="))
      ? ` Python ${MIN_COLIBRI_PYTHON.join(".")} oder neuer installieren und in PATH legen (Windows: python.org, „Add python.exe to PATH“).`
      : "";
    const exeHint = missing.some((item) => item === "colibri.exe" || item === "colibri")
      ? " Das Windows-Bundle muss colibri.exe unter resources/colibri/win32-x64/ mitliefern (CI-Build)."
      : "";
    return {
      available: false,
      tier: "optional-pro",
      runtimeMissing: missing,
      pythonVersion,
      enginePath: engine,
      message: `Colibri ist optional (Pro). Voraussetzung fehlt: ${label}.${packagedHint}${exeHint}${pythonHint} Die Standard-Engine bleibt llama.cpp.`,
      plan,
    };
  }
  return {
    available: true,
    tier: "optional-pro",
    runtimeMissing: [],
    pythonVersion,
    enginePath: engine,
    message: "Colibri ist bereit (Optional / Pro, Python vorhanden). Modell muss als Safetensors-Ordner vorliegen.",
    plan,
  };
}

function readPlanHint(input: {
  root: string;
  python: string | null;
  modelDir: string | null;
  env: NodeJS.ProcessEnv;
}): ColibriPlanView {
  const notes: string[] = [];
  const fallbackRam = Math.round((os.totalmem() / 1_000_000_000) * 10) / 10;
  if (!input.python) {
    return {
      mode: "quality",
      ramGb: fallbackRam,
      fit: "unknown",
      tierMode: "unknown",
      notes: ["Python fehlt — Hardware-/Fit-Plan nicht berechnet."],
    };
  }

  const hasSetup = fs.existsSync(path.join(input.root, "setup_hw.py"));
  const hasFit = fs.existsSync(path.join(input.root, "model_fit.py"));
  const hasPlan = fs.existsSync(path.join(input.root, "resource_plan.py"));
  if (!hasSetup && !hasPlan) {
    return { mode: "quality", ramGb: fallbackRam, fit: "unknown", tierMode: "unknown", notes: ["Planner-Skripte fehlen."] };
  }

  try {
    const code = [
      "import json,sys,os",
      "root,model=sys.argv[1],sys.argv[2] if len(sys.argv)>2 and sys.argv[2] else None",
      "sys.path.insert(0, root)",
      "out={'mode':'quality','notes':[]}",
      "hw=None",
      "try:",
      "  from setup_hw import detect",
      "  hw=detect(target_dir=model or None, probe_gpu=True)",
      "  mem=hw.get('memory') or {}",
      "  cpu=hw.get('cpu') or {}",
      "  gpu=hw.get('gpu') or {}",
      "  vk=gpu.get('vulkan') or {}",
      "  nvidia=(gpu.get('nvidia') or hw.get('nvidia') or [])",
      "  card=None; backend=None; vram=None",
      "  if vk.get('name'):",
      "    card=vk.get('name'); backend='vulkan'; vram=vk.get('budget_bytes') or vk.get('device_local_bytes')",
      "  elif nvidia:",
      "    card=nvidia[0].get('name'); backend='cuda'; vram=nvidia[0].get('total_bytes')",
      "  elif not gpu.get('has_gpu'):",
      "    backend='cpu'",
      "  disk=hw.get('disk') or {}",
      "  out['hardware']={'cpu':cpu.get('name') or cpu.get('arch'),'gpu':card,'gpuBackend':backend,",
      "    'ramGb': None if mem.get('total') is None else round(mem['total']/1e9,2),",
      "    'ramFreeGb': None if mem.get('available') is None else round(mem['available']/1e9,2),",
      "    'vramGb': None if vram is None else round(vram/1e9,2),",
      "    'diskFreeGb': None if disk.get('free_bytes') is None else round(disk['free_bytes']/1e9,2)}",
      "  out['gpu']=card; out['vramGb']=out['hardware'].get('vramGb'); out['ramGb']=out['hardware'].get('ramGb')",
      "except Exception as e:",
      "  out['notes'].append('setup_hw: '+str(e)[:200])",
      "tier=None; tok=None",
      "if model and os.path.isdir(model) and os.path.exists(os.path.join(model,'config.json')):",
      "  try:",
      "    from resource_plan import build_plan",
      "    plan=build_plan(model, policy='quality')",
      "    out['mode']=((plan.get('policy') or {}).get('name') or 'quality')",
      "    cold=((plan.get('tiers') or {}).get('disk') or {}).get('cold_expert_bytes') or 0",
      "    warm=((plan.get('tiers') or {}).get('ram') or {}).get('warm_expert_bytes') or 0",
      "    hot=((plan.get('tiers') or {}).get('vram') or {}).get('hot_expert_bytes') or 0",
      "    if cold>0: tier='ssd'",
      "    elif hot>0 and warm>0: tier='hybrid'",
      "    elif hot>0: tier='gpu'",
      "    elif warm>=0: tier='ram'",
      "    vb=((plan.get('tiers') or {}).get('vram') or {}).get('budget_bytes')",
      "    rb=((plan.get('tiers') or {}).get('ram') or {}).get('budget_bytes')",
      "    if vb is not None: out['vramGb']=round(vb/1e9,2)",
      "    if rb is not None: out['ramGb']=round(rb/1e9,2)",
      "    devices=((plan.get('tiers') or {}).get('vram') or {}).get('devices') or []",
      "    if devices and devices[0].get('name'): out['gpu']=devices[0]['name']",
      "    for w in (plan.get('warnings') or [])[:6]: out['notes'].append(str(w)[:200])",
      "  except Exception as e:",
      "    out['notes'].append('resource_plan: '+str(e)[:200])",
      "  try:",
      "    from model_fit import machine_from_hw, estimate, disk_kind",
      "    if hw is not None:",
      "      machine=machine_from_hw(hw, disk=disk_kind(model))",
      "      # Rough entry from on-disk safetensors size when catalog figures are absent.",
      "      class E: pass",
      "      e=E(); e.modality='text'; e.family='glm'; e.cost='glm'; e.active_gb=0; e.layers=48; e.tpf=1.0",
      "      e.default_pick=True; e.rank=1",
      "      total=0",
      "      for dirpath,_,files in os.walk(model):",
      "        for f in files:",
      "          if f.endswith(('.safetensors','.bin')): total+=os.path.getsize(os.path.join(dirpath,f))",
      "      e.disk_gb=max(0.5, total/1e9) if total else 0",
      "      e.dense_gb=min(8.0, e.disk_gb*0.15) if e.disk_gb else 0",
      "      backend='cuda' if (out.get('hardware') or {}).get('gpuBackend')=='cuda' else ('vulkan' if (out.get('hardware') or {}).get('gpuBackend')=='vulkan' else 'cpu')",
      "      if e.disk_gb:",
      "        est=estimate(e, machine, backend)",
      "        if est.get('tier'):",
      "          tier=est['tier']; tok=est.get('tok_s')",
      "          if est.get('where'): out['notes'].append(str(est['where'])[:200])",
      "        elif est.get('why'):",
      "          tier='unavailable'; out['notes'].append(str(est['why'])[:200])",
      "  except Exception as e:",
      "    out['notes'].append('model_fit: '+str(e)[:200])",
      "else:",
      "  out['notes'].append('Kein Colibri-Safetensors-Modell gewählt — Fit unbekannt.')",
      "out['tierMode']=tier or 'unknown'",
      "fit={'gpu':'fits','hybrid':'tiered','ram':'tiered','ssd':'streaming','unavailable':'too-large'}.get(out['tierMode'],'unknown')",
      "out['fit']=fit",
      "if tok is not None: out['estimatedTokPerSec']=tok",
      "print(json.dumps(out))",
    ].join("\n");

    const args = [input.root];
    if (input.modelDir) args.push(input.modelDir);
    else args.push("");
    const result = spawnSync(input.python, ["-c", code, ...args], {
      encoding: "utf8",
      timeout: 12_000,
      env: input.env,
      windowsHide: true,
    });
    if (result.status !== 0 || !result.stdout?.trim()) {
      notes.push((result.stderr || "setup_hw/model_fit fehlgeschlagen").trim().slice(0, 240));
      return { mode: "quality", ramGb: fallbackRam, fit: "unknown", tierMode: "unknown", notes };
    }
    const parsed = JSON.parse(result.stdout.trim()) as {
      mode?: string;
      fit?: ColibriFit;
      tierMode?: ColibriTierMode;
      hardware?: ColibriHardware;
      estimatedTokPerSec?: number;
      gpu?: string;
      vramGb?: number;
      ramGb?: number;
      notes?: string[];
    };
    const tierMode = parsed.tierMode ?? "unknown";
    const fit = parsed.fit ?? tierModeToFit(tierMode);
    return {
      mode: parsed.mode ?? "quality",
      fit,
      tierMode,
      hardware: parsed.hardware,
      estimatedTokPerSec: parsed.estimatedTokPerSec,
      gpu: parsed.gpu ?? parsed.hardware?.gpu,
      vramGb: parsed.vramGb ?? parsed.hardware?.vramGb,
      ramGb: parsed.ramGb ?? parsed.hardware?.ramGb ?? fallbackRam,
      notes: [...(parsed.notes ?? []), ...notes, ...(hasFit ? [] : ["model_fit.py fehlt"])].filter(Boolean).slice(0, 10),
    };
  } catch (error) {
    notes.push(error instanceof Error ? error.message : "Plan-Fehler");
    return { mode: "quality", ramGb: fallbackRam, fit: "unknown", tierMode: "unknown", notes };
  }
}
