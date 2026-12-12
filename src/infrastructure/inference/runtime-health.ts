import fs from "node:fs";
import path from "node:path";
import { createServer } from "node:net";

const LFS_PREFIX = "version https://git-lfs.github.com/spec/v1";

export interface FragmentScan {
  broken: string[];
  resumable: string[];
}

function readHead(file: string, size: number): string | null {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size <= 0) return null;
    const buf = Buffer.alloc(Math.min(size, stat.size));
    const fd = fs.openSync(file, "r");
    try {
      fs.readSync(fd, buf, 0, buf.length, 0);
    } finally {
      fs.closeSync(fd);
    }
    return buf.toString("utf8");
  } catch {
    return null;
  }
}

/**
 * Broken leftovers block a clean start: empty partials, browser download
 * fragments, and GGUF files that are still Git-LFS pointers.
 * A non-empty `.partial` is resumable and does not fail the check.
 */
export function scanDownloadFragments(dir: string): FragmentScan {
  const broken: string[] = [];
  const resumable: string[] = [];
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return { broken, resumable };
  }
  for (const name of names) {
    const file = path.join(dir, name);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(file);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    const lower = name.toLowerCase();
    if (lower.endsWith(".crdownload") || lower.endsWith(".download") || lower.endsWith(".tmp")) {
      broken.push(name);
      continue;
    }
    if (lower.endsWith(".partial")) {
      if (stat.size <= 0) broken.push(name);
      else resumable.push(name);
      continue;
    }
    if (!lower.endsWith(".gguf")) continue;
    if (stat.size <= 0) {
      broken.push(name);
      continue;
    }
    const head = readHead(file, 80);
    if (head === null || head.startsWith(LFS_PREFIX)) broken.push(name);
  }
  return { broken, resumable };
}

/** Binds an ephemeral loopback port and releases it. Failure means no free port. */
export function probeLoopbackPort(): Promise<{ ok: boolean; detail: string | null }> {
  return new Promise((resolve) => {
    const server = createServer();
    let settled = false;
    const finish = (ok: boolean, detail: string | null) => {
      if (settled) return;
      settled = true;
      if (!server.listening) {
        resolve({ ok, detail });
        return;
      }
      server.close(() => resolve({ ok, detail }));
    };
    server.once("error", () => finish(false, "Kein freier Loopback-Port (127.0.0.1)."));
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      finish(port > 0, port > 0 ? null : "Kein freier Loopback-Port (127.0.0.1).");
    });
  });
}

export interface RuntimeHealthReport {
  ok: boolean;
  binaryOk: boolean;
  portFree: boolean;
  fragmentsOk: boolean;
  binaryDetail: string | null;
  portDetail: string | null;
  fragments: string[];
  resumable: string[];
}

export async function buildRuntimeHealth(input: {
  binaryOk: boolean;
  binaryDetail?: string | null;
  modelsDir: string;
}): Promise<RuntimeHealthReport> {
  const scan = scanDownloadFragments(input.modelsDir);
  const port = await probeLoopbackPort();
  const fragmentsOk = scan.broken.length === 0;
  const binaryDetail = input.binaryOk ? null : (input.binaryDetail?.trim() || "llama-server fehlt oder ist nicht ausführbar.");
  return {
    ok: input.binaryOk && port.ok && fragmentsOk,
    binaryOk: input.binaryOk,
    portFree: port.ok,
    fragmentsOk,
    binaryDetail,
    portDetail: port.detail,
    fragments: scan.broken,
    resumable: scan.resumable,
  };
}
