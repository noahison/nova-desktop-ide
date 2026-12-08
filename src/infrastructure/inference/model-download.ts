import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  InferenceRuntimeError,
  MAX_MODEL_BYTES,
  isDownloadUrl,
  isModelFileName,
  resumeOffset,
  sameSha256,
  type LocalModelSpec,
} from "../../core/inference-runtime.js";

export interface DownloadProgress {
  received: number;
  total: number;
  phase: "downloading" | "verifying";
}

export interface DownloadDeps {
  fetch: typeof fetch;
  signal?: AbortSignal;
  onProgress?: (progress: DownloadProgress) => void;
}

function insideDir(root: string, fileName: string): string {
  if (!isModelFileName(fileName)) throw new InferenceRuntimeError("download_failed");
  const rootResolved = path.resolve(root);
  const target = path.resolve(rootResolved, fileName);
  const relative = path.relative(rootResolved, target);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new InferenceRuntimeError("download_failed");
  return target;
}

export function modelPaths(root: string, fileName: string): { finalPath: string; partialPath: string; markerPath: string } {
  const finalPath = insideDir(root, fileName);
  return { finalPath, partialPath: `${finalPath}.partial`, markerPath: `${finalPath}.verified` };
}

export function readVerified(finalPath: string, markerPath: string, expected: LocalModelSpec): boolean {
  try {
    const text = fs.readFileSync(markerPath, "utf8").trim();
    const [hash, sizeText] = text.split(" ");
    return hash === expected.sha256 && Number(sizeText) === expected.bytes && fs.statSync(finalPath).size === expected.bytes;
  } catch {
    return false;
  }
}

export function writeVerifiedMarker(markerPath: string, sha256: string, bytes: number): void {
  fs.writeFileSync(markerPath, `${sha256} ${bytes}\n`, { encoding: "utf8", mode: 0o600 });
}

function writeMarker(markerPath: string, spec: LocalModelSpec): void {
  writeVerifiedMarker(markerPath, spec.sha256, spec.bytes);
}

export function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = fs.createReadStream(file);
    stream.on("data", (chunk: Buffer | string) => { hash.update(chunk); });
    stream.on("error", () => reject(new InferenceRuntimeError("checksum_mismatch")));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function writeAll(fd: number, chunk: Buffer): void {
  let offset = 0;
  while (offset < chunk.length) {
    const written = fs.writeSync(fd, chunk, offset, chunk.length - offset);
    if (!written) throw new InferenceRuntimeError("download_failed");
    offset += written;
  }
}

/** Writes with `writeSync` so progress is durable; cancel closes the reader and file handle promptly. */
async function pump(response: Response, file: string, truncate: boolean, received: number, total: number, onProgress: ((progress: DownloadProgress) => void) | undefined, signal: AbortSignal | undefined): Promise<number> {
  const body = response.body;
  if (!body) throw new InferenceRuntimeError("download_failed");
  const fd = fs.openSync(file, truncate ? "w" : "a", 0o600);
  const reader = body.getReader();
  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", onAbort);
  try {
    if (signal?.aborted) throw new InferenceRuntimeError("download_failed");
    let written = received;
    for (;;) {
      if (signal?.aborted) {
        try { await reader.cancel(); } catch { /* already cancelled */ }
        throw new InferenceRuntimeError("download_failed");
      }
      const step = await reader.read();
      if (step.done) break;
      const chunk = Buffer.from(step.value);
      writeAll(fd, chunk);
      written += chunk.length;
      onProgress?.({ received: written, total, phase: "downloading" });
    }
    return written;
  } catch (error) {
    if (error instanceof InferenceRuntimeError) throw error;
    throw new InferenceRuntimeError("download_failed");
  } finally {
    signal?.removeEventListener("abort", onAbort);
    try { fs.closeSync(fd); } catch { /* already closed */ }
  }
}

async function verify(finalPath: string, markerPath: string, spec: LocalModelSpec, onProgress: ((progress: DownloadProgress) => void) | undefined): Promise<void> {
  onProgress?.({ received: spec.bytes, total: spec.bytes, phase: "verifying" });
  const actual = await sha256File(finalPath);
  if (!sameSha256(actual, spec.sha256) || fs.statSync(finalPath).size !== spec.bytes) {
    fs.rmSync(finalPath, { force: true });
    fs.rmSync(`${finalPath}.partial`, { force: true });
    fs.rmSync(markerPath, { force: true });
    throw new InferenceRuntimeError("checksum_mismatch");
  }
  writeMarker(markerPath, spec);
}

function promote(partialPath: string, finalPath: string): void {
  fs.rmSync(finalPath, { force: true });
  fs.renameSync(partialPath, finalPath);
}

/**
 * Downloads one catalog model into `root`, resuming a `.partial` file when
 * the server honors Range. A checksum mismatch deletes the bytes.
 */
export async function downloadModel(root: string, spec: LocalModelSpec, deps: DownloadDeps): Promise<string> {
  if (!isDownloadUrl(spec.url) || !isModelFileName(spec.fileName)) throw new InferenceRuntimeError("download_failed");
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const paths = modelPaths(root, spec.fileName);
  if (readVerified(paths.finalPath, paths.markerPath, spec)) return paths.finalPath;

  let offset = fs.existsSync(paths.partialPath) ? fs.statSync(paths.partialPath).size : 0;
  const plan = resumeOffset(offset, spec.bytes);
  if (plan === "restart" && offset > 0) {
    fs.rmSync(paths.partialPath, { force: true });
    offset = 0;
  }
  if (plan === "verify") {
    promote(paths.partialPath, paths.finalPath);
    await verify(paths.finalPath, paths.markerPath, spec, deps.onProgress);
    return paths.finalPath;
  }
  if (fs.existsSync(paths.finalPath) && fs.statSync(paths.finalPath).size === spec.bytes) {
    await verify(paths.finalPath, paths.markerPath, spec, deps.onProgress);
    return paths.finalPath;
  }

  const headers: Record<string, string> = { "User-Agent": "NOVA-Desktop" };
  if (offset > 0) headers.Range = `bytes=${offset}-`;
  let response: Response;
  try {
    response = await deps.fetch(spec.url, { headers, signal: deps.signal, redirect: "follow" });
  } catch {
    throw new InferenceRuntimeError("download_failed");
  }
  if (response.status === 416 && fs.existsSync(paths.partialPath)) {
    promote(paths.partialPath, paths.finalPath);
    await verify(paths.finalPath, paths.markerPath, spec, deps.onProgress);
    return paths.finalPath;
  }
  let append = offset > 0 && response.status === 206;
  if (offset > 0 && response.status === 200) {
    fs.rmSync(paths.partialPath, { force: true });
    offset = 0;
    append = false;
  }
  if (response.status !== 200 && response.status !== 206) throw new InferenceRuntimeError("download_failed");
  const written = await pump(response, paths.partialPath, !append, append ? offset : 0, spec.bytes, deps.onProgress, deps.signal);
  if (written !== spec.bytes) throw new InferenceRuntimeError("download_failed");
  promote(paths.partialPath, paths.finalPath);
  await verify(paths.finalPath, paths.markerPath, spec, deps.onProgress);
  return paths.finalPath;
}

/**
 * Downloads one user-chosen GGUF whose size and checksum are not known yet.
 * The hash is computed after the bytes are on disk and stored beside the file.
 */
export async function downloadOpenModel(root: string, fileName: string, url: string, deps: DownloadDeps): Promise<{ finalPath: string; bytes: number; sha256: string }> {
  if (!isDownloadUrl(url) || !isModelFileName(fileName)) throw new InferenceRuntimeError("download_failed");
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const paths = modelPaths(root, fileName);
  let response: Response;
  try {
    response = await deps.fetch(url, { headers: { "User-Agent": "NOVA-Desktop" }, signal: deps.signal, redirect: "follow" });
  } catch {
    throw new InferenceRuntimeError("download_failed");
  }
  if (response.status !== 200) throw new InferenceRuntimeError("download_failed");
  const declared = Number(response.headers.get("content-length"));
  const total = Number.isFinite(declared) && declared > 0 ? declared : 0;
  if (total > MAX_MODEL_BYTES) throw new InferenceRuntimeError("download_failed");
  let written = 0;
  try {
    written = await pump(response, paths.partialPath, true, 0, total, deps.onProgress, deps.signal);
  } catch (error) {
    fs.rmSync(paths.partialPath, { force: true });
    if (error instanceof InferenceRuntimeError) throw error;
    throw new InferenceRuntimeError("download_failed");
  }
  if (written <= 0 || written > MAX_MODEL_BYTES || (total > 0 && written !== total)) {
    fs.rmSync(paths.partialPath, { force: true });
    throw new InferenceRuntimeError("download_failed");
  }
  promote(paths.partialPath, paths.finalPath);
  deps.onProgress?.({ received: written, total: written, phase: "verifying" });
  const sha256 = await sha256File(paths.finalPath);
  writeVerifiedMarker(paths.markerPath, sha256, written);
  return { finalPath: paths.finalPath, bytes: written, sha256 };
}
