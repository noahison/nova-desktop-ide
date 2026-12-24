import { createHash } from "node:crypto";
import { watch, type FSWatcher } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { gitignoreMatches, parseGitignore, type IgnoreScope } from "../coding/gitignore.js";
import { LOCKFILES, openWorkspace, SECRET_NAME, SKIP_DIRS } from "../coding/workspace.js";
import { MAX_WORKSPACE_FILE_BYTES } from "../local-filesystem.js";
import { WorkspaceIndexRepository, type WorkspaceChunkDraft } from "../infrastructure/persistence/workspace-index-repository.js";
import { chunkSource } from "./workspace-chunker.js";
import type Database from "better-sqlite3";

const INDEX_EXT = new Set([
  ".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".md", ".json", ".txt",
  ".ino", ".cpp", ".cxx", ".cc", ".c", ".h", ".hpp", ".py", ".yml", ".yaml", ".css", ".html",
]);
const MAX_INDEX_FILES = 2_000;
const MAX_DEPTH = 12;

export interface WorkspaceIndexStatus {
  state: "idle" | "indexing" | "ready" | "error";
  root: string | null;
  files: number;
  chunks: number;
  message?: string;
}

interface ListedFile {
  path: string;
  full: string;
  size: number;
  mtimeMs: number;
}

interface IndexerOptions {
  watch?: boolean;
  debounceMs?: number;
}

/**
 * Walks the open project, respects `.gitignore` and secret paths, and refreshes
 * only files whose size, mtime, or content hash changed.
 */
export class WorkspaceIndexer {
  private readonly repo: WorkspaceIndexRepository;
  private readonly watchEnabled: boolean;
  private readonly debounceMs: number;
  private current: WorkspaceIndexStatus = { state: "idle", root: null, files: 0, chunks: 0 };
  private desiredRoot: string | null = null;
  private running = false;
  private dirty = false;
  private closed = false;
  private watcher: FSWatcher | null = null;
  private watchedRoot: string | null = null;
  private debounce: ReturnType<typeof setTimeout> | null = null;

  constructor(db: Database.Database, private readonly protectedDir?: string, options: IndexerOptions = {}) {
    this.repo = new WorkspaceIndexRepository(db);
    this.watchEnabled = options.watch !== false;
    this.debounceMs = options.debounceMs ?? 400;
  }

  status(): WorkspaceIndexStatus {
    return { ...this.current };
  }

  close(): void {
    this.closed = true;
    this.dirty = false;
    this.desiredRoot = null;
    this.clearWatch();
  }

  /** Indexes `requested` and waits out an index that was already running. */
  async ready(requested: string): Promise<WorkspaceIndexStatus> {
    const first = await this.indexWorkspace(requested);
    if (!this.running) return first;
    const started = Date.now();
    while (this.running && !this.closed && Date.now() - started < 60_000) {
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    return this.status();
  }

  async indexWorkspace(requested: string): Promise<WorkspaceIndexStatus> {
    if (this.closed) return this.status();
    const root = await openWorkspace(requested, this.protectedDir);
    if (this.closed) return this.status();
    this.desiredRoot = root;
    this.ensureWatch(root);
    if (this.running) {
      this.dirty = true;
      this.publish({ state: "indexing", root, files: this.current.files, chunks: this.current.chunks, message: undefined });
      return this.status();
    }
    this.running = true;
    const initial = this.repo.counts(root);
    this.publish({ state: "indexing", root, files: initial.files, chunks: initial.chunks, message: undefined });
    try {
      do {
        this.dirty = false;
        const target: string | null = this.desiredRoot;
        if (!target || this.closed) break;
        await this.sync(target);
        if (this.closed || this.desiredRoot !== target) continue;
        const counts = this.repo.counts(target);
        this.publish({
          state: this.dirty ? "indexing" : "ready",
          root: target,
          files: counts.files,
          chunks: counts.chunks,
          message: undefined,
        });
      } while (this.dirty && this.desiredRoot && !this.closed);
    } catch {
      this.publish({
        state: "error",
        root: this.desiredRoot,
        files: this.current.files,
        chunks: this.current.chunks,
        message: "Indexierung fehlgeschlagen.",
      });
    } finally {
      this.running = false;
    }
    return this.status();
  }

  private async sync(root: string): Promise<void> {
    const listed = await collectIndexableFiles(root);
    if (this.closed || this.desiredRoot !== root) return;
    const previous = new Map(this.repo.fingerprints(root).map((file) => [file.filePath, file]));
    const seen = new Set<string>();
    for (const file of listed.files) {
      if (this.closed || this.desiredRoot !== root) return;
      seen.add(file.path);
      const prior = previous.get(file.path);
      if (prior && prior.sizeBytes === file.size && prior.mtimeMs === file.mtimeMs) continue;
      await this.reindexFile(root, file, prior?.contentHash);
    }
    if (listed.truncated || this.closed || this.desiredRoot !== root) return;
    for (const filePath of previous.keys()) {
      if (!seen.has(filePath)) this.repo.deleteFile(root, filePath);
    }
  }

  private async reindexFile(root: string, file: ListedFile, previousHash?: string): Promise<void> {
    let buffer: Buffer;
    try { buffer = await fs.readFile(file.full); }
    catch {
      if (!this.closed) this.repo.deleteFile(root, file.path);
      return;
    }
    if (this.closed || this.desiredRoot !== root) return;
    const hash = createHash("sha256").update(buffer).digest("hex");
    if (hash === previousHash) {
      this.repo.touch(root, file.path, file.size, file.mtimeMs);
      return;
    }
    const text = decodeUtf8(buffer);
    const drafts: WorkspaceChunkDraft[] = text && text.trim()
      ? chunkSource(text).map((chunk) => ({
        chunkIndex: chunk.index,
        content: chunk.content,
        metadata: {
          fileName: path.posix.basename(file.path),
          startLine: chunk.startLine,
          endLine: chunk.endLine,
          hash,
        },
      }))
      : [];
    this.repo.replaceFile(root, file.path, hash, file.size, file.mtimeMs, drafts);
  }

  private publish(status: WorkspaceIndexStatus): void {
    this.current = status;
  }

  private ensureWatch(root: string): void {
    if (!this.watchEnabled || this.closed) return;
    if (this.watchedRoot === root && this.watcher) return;
    this.clearWatch();
    this.watchedRoot = root;
    try {
      this.watcher = watch(root, { recursive: true }, () => {
        if (this.closed || this.desiredRoot !== root) return;
        if (this.debounce) clearTimeout(this.debounce);
        const timer = setTimeout(() => {
          this.debounce = null;
          if (!this.closed) void this.indexWorkspace(root).catch(() => undefined);
        }, this.debounceMs);
        timer.unref();
        this.debounce = timer;
      });
      this.watcher.on("error", () => undefined);
    } catch {
      this.watcher = null;
    }
  }

  private clearWatch(): void {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = null;
    this.watcher?.close();
    this.watcher = null;
    this.watchedRoot = null;
  }
}

async function collectIndexableFiles(root: string): Promise<{ files: ListedFile[]; truncated: boolean }> {
  const files: ListedFile[] = [];
  const state = { truncated: false };
  await walkIndex(root, root, 0, [], files, state);
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, truncated: state.truncated };
}

async function walkIndex(root: string, dir: string, depth: number, scopes: IgnoreScope[], files: ListedFile[], state: { truncated: boolean }): Promise<void> {
  if (depth > MAX_DEPTH || files.length >= MAX_INDEX_FILES) {
    state.truncated = true;
    return;
  }
  const scope = await readIgnore(root, dir);
  if (scope) scopes.push(scope);
  let listing: Awaited<ReturnType<typeof fs.opendir>> | undefined;
  try {
    try { listing = await fs.opendir(dir); }
    catch { if (dir === root) throw new Error("Verzeichnis konnte nicht gelesen werden."); return; }
    for await (const entry of listing) {
      if (files.length >= MAX_INDEX_FILES) {
        state.truncated = true;
        break;
      }
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (!(await staysInside(root, full))) continue;
      const relative = path.relative(root, full).split(path.sep).join("/");
      if (relative.length > 1024) continue;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || gitignoreMatches(relative, true, scopes)) continue;
        await walkIndex(root, full, depth + 1, scopes, files, state);
        continue;
      }
      if (!entry.isFile() || !isIndexableFile(entry.name, relative, scopes)) continue;
      const stat = await fs.lstat(full);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1 || stat.size > MAX_WORKSPACE_FILE_BYTES) continue;
      files.push({ path: relative, full, size: stat.size, mtimeMs: Math.round(stat.mtimeMs) });
    }
  } finally {
    if (scope) scopes.pop();
    await listing?.close().catch(() => undefined);
  }
}

function isIndexableFile(name: string, relative: string, scopes: readonly IgnoreScope[]): boolean {
  if (SECRET_NAME.test(name) || LOCKFILES.has(name)) return false;
  if (!INDEX_EXT.has(path.posix.extname(name).toLowerCase())) return false;
  return !gitignoreMatches(relative, false, scopes);
}

async function readIgnore(root: string, dir: string): Promise<IgnoreScope | null> {
  try {
    const text = await fs.readFile(path.join(dir, ".gitignore"), "utf8");
    const base = path.relative(root, dir).split(path.sep).join("/");
    return { base: base === "" ? "" : base, rules: parseGitignore(text) };
  } catch {
    return null;
  }
}

async function staysInside(root: string, full: string): Promise<boolean> {
  try {
    const listed = await fs.lstat(full);
    if (listed.isSymbolicLink()) return false;
    const real = await fs.realpath(full);
    const relative = path.relative(root, real);
    return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
  } catch {
    return false;
  }
}

function decodeUtf8(buffer: Buffer): string | null {
  if (buffer.includes(0)) return null;
  try { return new TextDecoder("utf-8", { fatal: true }).decode(buffer); }
  catch { return null; }
}
