/**
 * Probe Colibri (uv-genai/colibri) scripts/binary without starting the server.
 * Used by GET /inference `colibri` block. Llama paths are never touched here.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

export type LocalEngineId = "llama" | "colibri";

export type ColibriFit = "fits" | "tiered" | "streaming" | "too-large" | "unknown";

export type ColibriPlanView = {
  mode: string;
  gpu?: string;
  vramGb?: number;
  ramGb?: number;
  fit: ColibriFit;
  notes?: string[];
};

export type ColibriStatusView = {
  available: boolean;
  runtimeMissing?: string[];
  message?: string;
  plan?: ColibriPlanView;
};

export function isLocalEngineId(value: unknown): value is LocalEngineId {
  return value === "llama" || value === "colibri";
}

/** Packaged `resources/colibri` or repo `resources/colibri`. */
export function colibriResourceRoots(options?: {
  isPackaged?: boolean;
  resourcesPath?: string;
  appRoot?: string;
}): string[] {
  const roots: string[] = [];
  if (options?.isPackaged && options.resourcesPath) {
    roots.push(path.join(options.resourcesPath, "colibri"));
  }
  if (options?.appRoot) roots.push(path.join(options.appRoot, "resources", "colibri"));
  // Dev / tests: resolve relative to this module → repo root.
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
  const extensions = platform === "win32" ? (env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").filter(Boolean) : [""];
  for (const dir of parts) {
    for (const ext of extensions) {
      const candidate = path.join(dir, platform === "win32" && !command.includes(".") ? `${command}${ext.toLowerCase().startsWith(".") ? ext : `.${ext}`}` : command);
      // Also try exact name and name+ext variants on Windows.
      const variants = platform === "win32"
        ? [path.join(dir, command), path.join(dir, `${command}.exe`), path.join(dir, `${command}.cmd`), path.join(dir, `${command}.bat`)]
        : [path.join(dir, command)];
      for (const file of variants) {
        try {
          if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
        } catch { /* continue */ }
      }
      void candidate;
    }
  }
  return null;
}

export function resolveColibriEngineBinary(root: string, platform: NodeJS.Platform = process.platform, arch: string = process.arch): string | null {
  const name = platform === "win32" ? "glm.exe" : "glm";
  const candidates = [
    path.join(root, `${platform}-${arch === "x64" ? "x64" : arch}`, name),
    path.join(root, "win32-x64", name),
    path.join(root, name),
  ];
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

/** Lightweight plan without loading a 744B model (no model dir → unknown fit). */
export function probeColibriStatus(options?: {
  roots?: string[];
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  arch?: string;
  modelDir?: string | null;
}): ColibriStatusView {
  const platform = options?.platform ?? process.platform;
  const roots = options?.roots ?? colibriResourceRoots();
  const root = findColibriRoot(roots);
  const missing: string[] = [];
  if (!root) {
    missing.push("openai_server.py", "resource_plan.py");
    return {
      available: false,
      runtimeMissing: missing,
      message: "Colibri-Installationsdateien fehlen unter resources/colibri.",
      plan: { mode: "unavailable", fit: "unknown", notes: ["Scripts nicht gefunden."] },
    };
  }
  const python = resolvePythonBinary(options?.env ?? process.env, platform);
  if (!python) missing.push("python");
  const server = path.join(root, "openai_server.py");
  const planScript = path.join(root, "resource_plan.py");
  if (!fs.existsSync(server)) missing.push("openai_server.py");
  if (!fs.existsSync(planScript)) missing.push("resource_plan.py");
  const engine = resolveColibriEngineBinary(root, platform, options?.arch ?? String(process.arch));
  if (!engine) missing.push(platform === "win32" ? "glm.exe" : "glm");

  const plan = readPlanHint({
    root,
    python,
    modelDir: options?.modelDir ?? null,
    env: options?.env ?? process.env,
  });

  if (missing.length) {
    const label = missing.join(", ");
    return {
      available: false,
      runtimeMissing: missing,
      message: `Colibri-Laufzeit fehlt: ${label}. Standard-Engine bleibt llama-server.`,
      plan,
    };
  }
  return {
    available: true,
    runtimeMissing: [],
    message: "Colibri-Laufzeit bereit (Pro / Low-VRAM). Modell muss als Safetensors-Ordner vorliegen.",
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
  const ramGb = Math.round((os.totalmem() / 1_000_000_000) * 10) / 10;
  // Without a GLM safetensors dir we cannot run resource_plan.analyze_model.
  if (!input.modelDir || !fs.existsSync(path.join(input.modelDir, "config.json"))) {
    notes.push("Kein Colibri-Safetensors-Modell gewählt — Fit unbekannt.");
    notes.push("Upstream bietet kein setup_hw.py/model_fit.py; Planung über resource_plan.py.");
    return { mode: "quality", ramGb, fit: "unknown", notes };
  }
  if (!input.python) {
    return { mode: "quality", ramGb, fit: "unknown", notes: ["Python fehlt — Plan nicht berechnet."] };
  }
  try {
    const code = [
      "import json,sys",
      "sys.path.insert(0, sys.argv[1])",
      "from resource_plan import build_plan, format_plan",
      "plan=build_plan(sys.argv[2], policy='quality')",
      "print(json.dumps(plan))",
    ].join(";");
    const result = spawnSync(input.python, ["-c", code, input.root, input.modelDir], {
      encoding: "utf8",
      timeout: 8_000,
      env: input.env,
      windowsHide: true,
    });
    if (result.status !== 0 || !result.stdout?.trim()) {
      notes.push((result.stderr || "resource_plan fehlgeschlagen").trim().slice(0, 240));
      return { mode: "quality", ramGb, fit: "unknown", notes };
    }
    const plan = JSON.parse(result.stdout.trim()) as {
      policy?: { name?: string };
      tiers?: {
        disk?: { cold_expert_bytes?: number };
        ram?: { budget_bytes?: number; warm_expert_bytes?: number };
        vram?: { budget_bytes?: number; devices?: Array<{ name?: string }>; hot_expert_bytes?: number };
      };
      warnings?: string[];
    };
    const cold = plan.tiers?.disk?.cold_expert_bytes ?? 0;
    const warm = plan.tiers?.ram?.warm_expert_bytes ?? 0;
    const hot = plan.tiers?.vram?.hot_expert_bytes ?? 0;
    let fit: ColibriFit = "unknown";
    if (cold > 0) fit = "streaming";
    else if (hot > 0 && warm > 0) fit = "tiered";
    else if (hot > 0 || warm >= 0) fit = "fits";
    const gpu = plan.tiers?.vram?.devices?.[0]?.name;
    const vramGb = plan.tiers?.vram?.budget_bytes != null
      ? Math.round((plan.tiers.vram.budget_bytes / 1_000_000_000) * 100) / 100
      : undefined;
    const budgetRam = plan.tiers?.ram?.budget_bytes != null
      ? Math.round((plan.tiers.ram.budget_bytes / 1_000_000_000) * 100) / 100
      : ramGb;
    return {
      mode: plan.policy?.name ?? "quality",
      gpu,
      vramGb,
      ramGb: budgetRam,
      fit,
      notes: [...(plan.warnings ?? []), ...notes].slice(0, 8),
    };
  } catch (error) {
    notes.push(error instanceof Error ? error.message : "Plan-Fehler");
    return { mode: "quality", ramGb, fit: "unknown", notes };
  }
}
