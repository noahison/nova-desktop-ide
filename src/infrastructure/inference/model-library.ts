import fs from "node:fs";
import path from "node:path";
import {
  InferenceRuntimeError,
  MAX_MODEL_BYTES,
  isAbsoluteModelPath,
  isDownloadUrl,
  isModelFileName,
  isSha256,
  type LocalModelSpec,
} from "../../core/inference-runtime.js";
import { modelPaths, sha256File, writeVerifiedMarker } from "./model-download.js";

export interface ModelSuggestion {
  id: string;
  label: string;
  fileName: string;
  url: string;
}

export interface ScannedModel {
  path: string;
  fileName: string;
  bytes: number;
}

const GB = 1024 * 1024 * 1024;
const REPO_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/;

function isRepoId(id: string): boolean {
  if (!REPO_ID.test(id)) return false;
  const [owner, name] = id.split("/");
  return Boolean(owner && name && owner !== "." && owner !== ".." && name !== "." && name !== "..");
}

/**
 * Ready-to-download GGUF files beyond the built-in Qwen pair.
 * Gemma 4, Qwen 3.6 and other repos are found through the model search.
 */
export const MODEL_SUGGESTIONS: readonly ModelSuggestion[] = [
  {
    id: "qwen3.5-4b",
    label: "Qwen 3.5 4B Q4_K_M",
    fileName: "Qwen3.5-4B-Q4_K_M.gguf",
    url: "https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF/resolve/main/Qwen3.5-4B-Q4_K_M.gguf",
  },
  {
    id: "qwen3-4b",
    label: "Qwen 3 4B Q4_K_M",
    fileName: "Qwen3-4B-Q4_K_M.gguf",
    url: "https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q4_K_M.gguf",
  },
  {
    id: "gemma-3-1b-it",
    label: "Gemma 3 1B Instruct Q4_K_M",
    fileName: "gemma-3-1b-it-Q4_K_M.gguf",
    url: "https://huggingface.co/ggml-org/gemma-3-1b-it-GGUF/resolve/main/gemma-3-1b-it-Q4_K_M.gguf",
  },
  {
    id: "gemma-3-12b-it",
    label: "Gemma 3 12B Instruct Q4_K_M",
    fileName: "gemma-3-12b-it-Q4_K_M.gguf",
    url: "https://huggingface.co/ggml-org/gemma-3-12b-it-GGUF/resolve/main/gemma-3-12b-it-Q4_K_M.gguf",
  },
  {
    id: "nemotron-3.5-bolt-e4b",
    label: "Nemotron 3.5 Bolt E4B Q4_K_M",
    fileName: "Nemotron-3.5-Bolt-E4B-Q4_K_M.gguf",
    url: "https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB/resolve/main/Nemotron-3.5-Bolt-E4B-Q4_K_M.gguf",
  },
];

export function ggufNameFromUrl(raw: string): string | null {
  if (!isDownloadUrl(raw)) return null;
  let parsed: URL;
  try { parsed = new URL(raw); } catch { return null; }
  const name = decodeURIComponent(parsed.pathname.split("/").pop() ?? "");
  return isModelFileName(name) ? name : null;
}

export function cleanModelQuery(value: string): string | null {
  const text = value.trim().slice(0, 60);
  if (text.length < 2 || text.includes("\0")) return null;
  if (!/^[\p{L}\p{N} ._:+-]+$/u.test(text)) return null;
  return text;
}

export function isSafeModelDirectory(dir: string): boolean {
  if (typeof dir !== "string" || dir.length === 0 || dir.length > 1024 || dir.includes("\0") || !path.isAbsolute(dir)) return false;
  const resolved = path.resolve(dir);
  return resolved !== path.parse(resolved).root;
}

export function requirementsForBytes(bytes: number): Pick<LocalModelSpec, "minRamBytes" | "minVramBytes" | "minCpuCores" | "contextTokens"> {
  if (bytes < 2.5 * GB) return { minRamBytes: 6 * GB, minVramBytes: null, minCpuCores: 2, contextTokens: 8192 };
  if (bytes < 6 * GB) return { minRamBytes: 12 * GB, minVramBytes: 6 * GB, minCpuCores: 4, contextTokens: 8192 };
  if (bytes < 12 * GB) return { minRamBytes: 24 * GB, minVramBytes: 8 * GB, minCpuCores: 8, contextTokens: 8192 };
  return { minRamBytes: 48 * GB, minVramBytes: 16 * GB, minCpuCores: 8, contextTokens: 8192 };
}

function modelId(fileName: string, taken: ReadonlySet<string>, preferred?: string): string | null {
  const raw = (preferred || fileName.replace(/\.gguf$/i, "")).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 72);
  const candidates = taken.has(raw) ? [`${raw}-local`.slice(0, 80)] : [raw];
  for (const id of candidates) {
    if (/^[a-z0-9._-]{1,80}$/.test(id) && !taken.has(id)) return id;
  }
  return null;
}

export function buildImportedSpec(input: {
  id?: string;
  label?: string;
  fileName: string;
  url: string;
  bytes: number;
  sha256: string;
  absolutePath?: string;
  taken?: ReadonlySet<string>;
}): LocalModelSpec | null {
  if (!isModelFileName(input.fileName) || !isSha256(input.sha256)) return null;
  if (!Number.isInteger(input.bytes) || input.bytes <= 0 || input.bytes > MAX_MODEL_BYTES) return null;
  const external = Boolean(input.absolutePath);
  if (external && !isAbsoluteModelPath(input.absolutePath)) return null;
  if (!external && !isDownloadUrl(input.url)) return null;
  const id = modelId(input.fileName, input.taken ?? new Set(), input.id);
  const label = (input.label || input.fileName.replace(/\.gguf$/i, "")).replace(/[\u0000-\u001F]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  if (!id || !label) return null;
  return {
    id,
    label,
    fileName: input.fileName,
    url: external ? "" : input.url,
    bytes: input.bytes,
    sha256: input.sha256,
    supportsTools: true,
    autoSelect: false,
    ...(external ? { absolutePath: path.resolve(input.absolutePath ?? "") } : {}),
    ...requirementsForBytes(input.bytes),
  };
}

export function installedPaths(root: string, spec: LocalModelSpec): { finalPath: string; partialPath: string; markerPath: string } {
  if (spec.absolutePath && isAbsoluteModelPath(spec.absolutePath)) {
    const markerPath = path.join(path.resolve(root), `${spec.id}.local.verified`);
    return { finalPath: spec.absolutePath, partialPath: `${markerPath}.partial`, markerPath };
  }
  return modelPaths(root, spec.fileName);
}

export function mergeModelCatalog(base: readonly LocalModelSpec[], extra: readonly LocalModelSpec[]): LocalModelSpec[] {
  const ids = new Set(base.map((model) => model.id));
  return [...base, ...extra.filter((model) => model.autoSelect === false && !ids.has(model.id))];
}

function parseStoredModel(value: unknown): LocalModelSpec | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  const absolutePath = typeof item.absolutePath === "string" ? item.absolutePath : undefined;
  return buildImportedSpec({
    id: typeof item.id === "string" ? item.id : undefined,
    label: typeof item.label === "string" ? item.label : undefined,
    fileName: typeof item.fileName === "string" ? item.fileName : "",
    url: typeof item.url === "string" ? item.url : "",
    bytes: typeof item.bytes === "number" ? item.bytes : 0,
    sha256: typeof item.sha256 === "string" ? item.sha256 : "",
    absolutePath,
    taken: new Set(),
  });
}

export function readModelLibrary(file: string): LocalModelSpec[] {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(parsed)) return [];
    const taken = new Set<string>();
    const models: LocalModelSpec[] = [];
    for (const entry of parsed) {
      const spec = parseStoredModel(entry);
      if (!spec || taken.has(spec.id)) continue;
      taken.add(spec.id);
      models.push(spec);
    }
    return models;
  } catch {
    return [];
  }
}

export function writeModelLibrary(file: string, models: readonly LocalModelSpec[]): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, `.library.${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(models, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function rememberModelDirectory(modelsDir: string, filePath: string): void {
  const directory = path.dirname(path.resolve(filePath));
  if (!isSafeModelDirectory(directory)) return;
  const file = path.join(modelsDir, "extra-roots.json");
  let current: string[] = [];
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    if (Array.isArray(parsed)) current = parsed.filter((item): item is string => typeof item === "string" && isSafeModelDirectory(item));
  } catch { /* the first imported folder creates the list */ }
  if (!current.includes(directory)) current.push(directory);
  fs.mkdirSync(modelsDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(current.slice(-32), null, 2), { encoding: "utf8", mode: 0o600 });
}

function inside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative.length > 0 && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/** Lists `.gguf` files in a folder and one level of subfolders. Nothing outside that folder is returned. */
export function scanModelFolder(directory: string): ScannedModel[] {
  if (!isSafeModelDirectory(directory)) return [];
  let root: string;
  try { root = fs.realpathSync(path.resolve(directory)); } catch { return []; }
  if (!isSafeModelDirectory(root)) return [];
  const found: ScannedModel[] = [];
  const queue = [root];
  const seen = new Set<string>();
  while (queue.length > 0 && found.length < 40) {
    const current = queue.shift();
    if (!current || seen.has(current)) continue;
    seen.add(current);
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (found.length >= 40) break;
      let real: string;
      try { real = fs.realpathSync(path.join(current, entry.name)); } catch { continue; }
      if (!inside(root, real) && real !== root) continue;
      if (entry.isDirectory()) {
        if (current === root) queue.push(real);
        continue;
      }
      if (!entry.isFile() || !isModelFileName(entry.name)) continue;
      const size = fs.statSync(real).size;
      if (size <= 0 || size > MAX_MODEL_BYTES) continue;
      found.push({ path: real, fileName: entry.name, bytes: size });
    }
  }
  return found;
}

export async function sealLocalFile(modelsDir: string, filePath: string, taken: ReadonlySet<string>): Promise<LocalModelSpec> {
  if (!isAbsoluteModelPath(filePath)) throw new InferenceRuntimeError("download_failed");
  let real: string;
  try { real = fs.realpathSync(path.resolve(filePath)); } catch { throw new InferenceRuntimeError("download_failed"); }
  if (!isAbsoluteModelPath(real)) throw new InferenceRuntimeError("download_failed");
  const stat = fs.statSync(real);
  if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_MODEL_BYTES) throw new InferenceRuntimeError("download_failed");
  const fileName = path.basename(real);
  if (!isModelFileName(fileName)) throw new InferenceRuntimeError("download_failed");
  const sha256 = await sha256File(real);
  const spec = buildImportedSpec({ fileName, url: "", bytes: stat.size, sha256, absolutePath: real, taken });
  if (!spec) throw new InferenceRuntimeError("download_failed");
  const stored = installedPaths(modelsDir, spec);
  fs.mkdirSync(modelsDir, { recursive: true, mode: 0o700 });
  writeVerifiedMarker(stored.markerPath, sha256, stat.size);
  rememberModelDirectory(modelsDir, real);
  return spec;
}

export function parseRepoIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids: string[] = [];
  for (const entry of value) {
    const id = entry && typeof entry === "object" ? (entry as { id?: unknown }).id : undefined;
    if (typeof id === "string" && isRepoId(id)) ids.push(id);
  }
  return ids;
}

export function parseSiblingNames(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  const siblings = (value as { siblings?: unknown }).siblings;
  if (!Array.isArray(siblings)) return [];
  return siblings.flatMap((entry) => {
    const name = entry && typeof entry === "object" ? (entry as { rfilename?: unknown }).rfilename : undefined;
    return typeof name === "string" ? [name] : [];
  });
}

export function pickGgufSibling(names: readonly string[]): string | null {
  const files = names.filter((name) => isModelFileName(name) && !/-\d+-of-\d+\.gguf$/i.test(name));
  return files.find((name) => /q4_k_m/i.test(name)) ?? files.find((name) => name.toLowerCase().endsWith(".gguf")) ?? null;
}

export async function searchHuggingFaceModels(query: string, fetchImpl: typeof fetch): Promise<ModelSuggestion[]> {
  const text = cleanModelQuery(query);
  if (!text) return [];
  const headers = { "User-Agent": "NOVA-Desktop" };
  const listUrl = `https://huggingface.co/api/models?search=${encodeURIComponent(text)}&filter=gguf&limit=5&sort=downloads`;
  const list = await fetchImpl(listUrl, { headers, signal: AbortSignal.timeout(8000) });
  if (!list.ok) return [];
  const repos = parseRepoIds(await list.json()).slice(0, 4);
  const suggestions: ModelSuggestion[] = [];
  for (const repo of repos) {
    const detail = await fetchImpl(`https://huggingface.co/api/models/${repo}`, { headers, signal: AbortSignal.timeout(8000) });
    if (!detail.ok) continue;
    const file = pickGgufSibling(parseSiblingNames(await detail.json()));
    if (!file) continue;
    const url = `https://huggingface.co/${repo}/resolve/main/${file}`;
    if (!isDownloadUrl(url) || ggufNameFromUrl(url) !== file) continue;
    const id = modelId(file, new Set(suggestions.map((item) => item.id)));
    if (!id) continue;
    suggestions.push({ id, label: file.replace(/\.gguf$/i, "").replace(/[_-]+/g, " "), fileName: file, url });
  }
  return suggestions;
}
