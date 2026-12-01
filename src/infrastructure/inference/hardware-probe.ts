import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cpuSupportsAvx2, type GpuBackend, type HardwareProfile } from "../../core/inference-runtime.js";

export interface AcceleratorInfo {
  cuda: boolean;
  metal: boolean;
  gpuName: string | null;
}

export interface HardwareProbeDeps {
  totalMem(): number;
  cpuCores(): number;
  arch: string;
  platform?: string;
  freeDiskBytes(dir: string): number;
  readCpuFlags(): Promise<{ text: string; available: boolean }>;
  readVramBytes(): Promise<number | null>;
  readLabels?(): Promise<{ cpuModel: string; gpuName: string | null }>;
  readAccelerator?(): Promise<AcceleratorInfo>;
}

/** A `nvidia-smi` name and compute capability. A numeric capability means CUDA. A name without a capability still means the NVIDIA driver answered. */
export function parseNvidiaQuery(text: string): { name: string; cuda: boolean } | null {
  const line = text.split(/\r?\n/).map((item) => item.trim()).find((item) => item.length > 0);
  if (!line) return null;
  const comma = line.indexOf(",");
  const name = (comma === -1 ? line : line.slice(0, comma)).trim();
  const cap = comma === -1 ? "" : line.slice(comma + 1).trim();
  if (!name || /^n\/a$/i.test(name)) return null;
  if (!cap) return { name, cuda: true };
  return { name, cuda: /^\d+\.\d+$/.test(cap) };
}

export function appleGpuLabel(brand: string): string {
  const trimmed = brand.trim();
  return /apple/i.test(trimmed) ? trimmed : "Apple GPU";
}

function execText(command: string, args: readonly string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout, windowsHide: true, encoding: "utf8", maxBuffer: 256_000 }, (error, stdout) => {
      if (error) reject(error instanceof Error ? error : new Error("probe failed"));
      else resolve(String(stdout));
    });
  });
}

export function freeDiskBytes(target: string): number {
  const candidate = fs.existsSync(target) ? target : fs.existsSync(path.dirname(target)) ? path.dirname(target) : os.homedir();
  const stats = fs.statfsSync(candidate);
  const bytes = Number(stats.bavail) * Number(stats.bsize);
  return Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
}

async function readCpuFlags(): Promise<{ text: string; available: boolean }> {
  try {
    if (process.platform === "linux") {
      return { text: fs.readFileSync("/proc/cpuinfo", "utf8"), available: true };
    }
    if (process.platform === "darwin") {
      const text = await execText("sysctl", ["-n", "machdep.cpu.leaf7_features"], 800);
      return { text, available: true };
    }
    if (process.platform === "win32") {
      const script = "Add-Type -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern bool IsProcessorFeaturePresent(int f);' -Name K32 -Namespace NovaProbe; if ([NovaProbe.K32]::IsProcessorFeaturePresent(40)) { 'avx2' } else { 'none' }";
      const text = await execText("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], 2500);
      return { text, available: true };
    }
  } catch {
    return { text: "", available: false };
  }
  return { text: "", available: false };
}

async function readVramBytes(): Promise<number | null> {
  try {
    const text = await execText("nvidia-smi", ["--query-gpu=memory.total", "--format=csv,noheader,nounits"], 800);
    const mib = text.split(/\r?\n/).map((line) => Number(line.trim())).find((value) => Number.isFinite(value) && value > 0);
    return mib === undefined ? null : Math.round(mib * 1024 * 1024);
  } catch {
    return null;
  }
}

async function readNvidiaGpu(): Promise<{ name: string; cuda: boolean } | null> {
  try {
    const detailed = await execText("nvidia-smi", ["--query-gpu=name,compute_cap", "--format=csv,noheader"], 1200);
    const parsed = parseNvidiaQuery(detailed);
    if (parsed) return parsed;
  } catch { /* the name-only query still recognizes a driver that rejected the capability column */ }
  try {
    return parseNvidiaQuery(await execText("nvidia-smi", ["--query-gpu=name", "--format=csv,noheader"], 800));
  } catch {
    return null;
  }
}

async function readLabels(): Promise<{ cpuModel: string; gpuName: string | null }> {
  const cpuModel = os.cpus()[0]?.model ?? "";
  const nvidia = await readNvidiaGpu();
  return { cpuModel, gpuName: nvidia?.name ?? null };
}

async function readAccelerator(): Promise<AcceleratorInfo> {
  const metal = process.platform === "darwin" && process.arch === "arm64";
  const nvidia = await readNvidiaGpu();
  if (nvidia) return { cuda: nvidia.cuda, metal, gpuName: nvidia.name };
  if (!metal) return { cuda: false, metal: false, gpuName: null };
  let gpuName = "Apple GPU";
  try {
    gpuName = appleGpuLabel(await execText("sysctl", ["-n", "machdep.cpu.brand_string"], 800));
  } catch { /* arm64 on darwin is enough to treat Metal as available */ }
  return { cuda: false, metal: true, gpuName };
}

export function defaultHardwareProbe(): HardwareProbeDeps {
  return {
    totalMem: () => os.totalmem(),
    cpuCores: () => os.cpus().length,
    arch: process.arch,
    freeDiskBytes,
    platform: process.platform,
    readCpuFlags,
    readVramBytes,
    readLabels,
    readAccelerator,
  };
}

function fallbackAccelerator(deps: HardwareProbeDeps): AcceleratorInfo {
  const metal = deps.platform === "darwin" && deps.arch === "arm64";
  return { cuda: false, metal, gpuName: metal ? "Apple GPU" : null };
}

function gpuBackend(accelerator: AcceleratorInfo): GpuBackend {
  if (accelerator.cuda) return "cuda";
  if (accelerator.metal) return "metal";
  return "none";
}

export async function probeHardware(modelsDir: string, deps: HardwareProbeDeps = defaultHardwareProbe()): Promise<HardwareProfile> {
  const [flags, vramBytes, labels, accelerator] = await Promise.all([
    deps.readCpuFlags(),
    deps.readVramBytes(),
    deps.readLabels ? deps.readLabels() : Promise.resolve({ cpuModel: "", gpuName: null }),
    deps.readAccelerator ? deps.readAccelerator() : Promise.resolve(fallbackAccelerator(deps)),
  ]);
  const backend = gpuBackend(accelerator);
  return {
    ramBytes: deps.totalMem(),
    vramBytes,
    cpuCores: Math.max(1, deps.cpuCores()),
    avx2: flags.available && cpuSupportsAvx2(flags.text),
    arch: deps.arch,
    freeDiskBytes: deps.freeDiskBytes(modelsDir),
    instructionProbe: flags.available ? "ok" : "unavailable",
    cpuModel: labels.cpuModel,
    gpuName: labels.gpuName ?? accelerator.gpuName,
    cuda: accelerator.cuda,
    metal: accelerator.metal,
    gpuBackend: backend,
  };
}
