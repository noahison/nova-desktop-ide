import fs from "node:fs";
import path from "node:path";
import { colibriModelDir, isColibriModelInstalled } from "./colibri-catalog.js";

const RETRY_CODES = new Set(["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"]);

export interface CleanupResult {
  removed: string[];
  failed: string[];
}

function sleepSync(ms: number): void {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    /* spin briefly — cleanup runs off the hot path */
  }
}

/** Best-effort delete with retries for Windows file locks. */
export function rmWithRetry(target: string, options?: { recursive?: boolean; retries?: number; delayMs?: number }): boolean {
  const retries = options?.retries ?? 8;
  const delayMs = options?.delayMs ?? 40;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      if (!fs.existsSync(target)) return true;
      fs.rmSync(target, { recursive: options?.recursive ?? false, force: true, maxRetries: 0 });
      return !fs.existsSync(target);
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : "";
      if (!RETRY_CODES.has(code) || attempt === retries) return false;
      sleepSync(delayMs * (attempt + 1));
    }
  }
  return false;
}

function collectPartFiles(root: string): string[] {
  const found: string[] = [];
  if (!fs.existsSync(root)) return found;
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (
        entry.name.endsWith(".partial") ||
        entry.name.endsWith(".part") ||
        entry.name.endsWith(".tmp") ||
        entry.name === ".nova-download-progress.json" ||
        entry.name.endsWith(".nova-download-progress.json.tmp")
      ) {
        found.push(full);
      }
    }
  };
  walk(root);
  return found;
}

/** Remove llama GGUF `.partial` (and adjacent temp) for one file — never touches verified finals. */
export function cleanupLlamaPartial(modelsDir: string, fileName: string): CleanupResult {
  const removed: string[] = [];
  const failed: string[] = [];
  const base = path.resolve(modelsDir, fileName);
  const candidates = [`${base}.partial`, `${base}.partial.tmp`, `${base}.tmp`];
  for (const target of candidates) {
    if (!fs.existsSync(target)) continue;
    if (rmWithRetry(target)) removed.push(target);
    else failed.push(target);
  }
  return { removed, failed };
}

function colibriLooksInstalled(dir: string): boolean {
  try {
    return (
      fs.existsSync(path.join(dir, "config.json")) ||
      fs.existsSync(path.join(dir, ".colibri-download.json")) ||
      fs.existsSync(path.join(dir, ".nova-complete"))
    );
  } catch {
    return false;
  }
}

function colibriHasPartials(dir: string): boolean {
  return collectPartFiles(dir).length > 0;
}

/**
 * Remove an incomplete Colibri MoE model directory / `.part` files.
 * Complete installs (is_complete / config marker) are left untouched.
 * Ambiguous dirs with config.json but no `.part` files are kept (never guess-delete).
 */
export function cleanupColibriPartial(
  modelsDir: string,
  id: string,
  options?: { force?: boolean; roots?: string[] },
): CleanupResult {
  const removed: string[] = [];
  const failed: string[] = [];
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(id)) return { removed, failed };
  const dir = colibriModelDir(modelsDir, id);
  if (!fs.existsSync(dir)) return { removed, failed };

  if (!options?.force) {
    if (isColibriModelInstalled(modelsDir, id, options?.roots)) return { removed, failed };
    // Prefer keeping anything that looks like a finished tree without partials.
    if (colibriLooksInstalled(dir) && !colibriHasPartials(dir)) return { removed, failed };
  }

  const hasPartials = colibriHasPartials(dir);
  const looksInstalled = colibriLooksInstalled(dir);

  if (hasPartials && looksInstalled) {
    // Installed-looking tree with leftover temps: strip partials only.
    for (const file of collectPartFiles(dir)) {
      if (rmWithRetry(file)) removed.push(file);
      else failed.push(file);
    }
    return { removed, failed };
  }

  // Incomplete / empty / only temps: remove the whole model dir.
  if (rmWithRetry(dir, { recursive: true })) {
    removed.push(dir);
    return { removed, failed };
  }

  for (const file of collectPartFiles(dir)) {
    if (rmWithRetry(file)) removed.push(file);
    else failed.push(file);
  }
  return { removed, failed };
}

/**
 * Startup / post-cancel sweep: delete orphaned `.partial`/`.part` files and incomplete Colibri dirs.
 * Never deletes verified llama models or complete Colibri installs.
 */
export function cleanupOrphanPartials(modelsDir: string, options?: { roots?: string[] }): CleanupResult {
  const removed: string[] = [];
  const failed: string[] = [];
  if (!fs.existsSync(modelsDir)) return { removed, failed };

  // Top-level llama partials + temps.
  for (const file of collectPartFiles(modelsDir).filter((p) => path.dirname(p) === path.resolve(modelsDir))) {
    if (rmWithRetry(file)) removed.push(file);
    else failed.push(file);
  }

  const colibriRoot = path.join(modelsDir, "colibri");
  if (!fs.existsSync(colibriRoot)) return { removed, failed };

  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(colibriRoot, { withFileTypes: true });
  } catch {
    return { removed, failed };
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      const full = path.join(colibriRoot, entry.name);
      if (entry.name.endsWith(".partial") || entry.name.endsWith(".part") || entry.name.endsWith(".tmp")) {
        if (rmWithRetry(full)) removed.push(full);
        else failed.push(full);
      }
      continue;
    }
    if (!/^[A-Za-z0-9._-]{1,80}$/.test(entry.name)) continue;
    const result = cleanupColibriPartial(modelsDir, entry.name, { roots: options?.roots });
    removed.push(...result.removed);
    failed.push(...result.failed);
  }

  return { removed, failed };
}
