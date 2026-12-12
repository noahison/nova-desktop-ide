import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SECRET = /((?:sk|pk|rk)-[A-Za-z0-9_\-]{8,}|Bearer\s+[A-Za-z0-9._\-]{8,}|api[_-]?key\s*[:=]\s*\S+|token\s*[:=]\s*\S+|password\s*[:=]\s*\S+)/gi;
const HEX_TOKEN = /\b[a-f0-9]{32,}\b/gi;

/** Removes keys, bearer tokens, and long hex secrets. Chat text is not included by the caller. */
export function redactDiagnosticText(text: string): string {
  return text.replace(SECRET, "[redacted]").replace(HEX_TOKEN, "[redacted]").slice(0, 240);
}

export function redactLogLines(lines: readonly string[], limit = 40): string[] {
  const out: string[] = [];
  for (const line of lines) {
    if (out.length >= limit) break;
    const trimmed = line.trim();
    if (!trimmed || /^(user|assistant|system)\s*:/i.test(trimmed)) continue;
    out.push(redactDiagnosticText(trimmed));
  }
  return out;
}

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Uncompressed ZIP. Enough for a small diagnostic bundle without another dependency. */
export function storeZip(entries: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const entry of entries) {
    const name = Buffer.from(entry.name.replace(/\\/g, "/").replace(/^\/+/, ""), "utf8");
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, entry.data);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(time, 12);
    head.writeUInt16LE(date, 14);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(entry.data.length, 20);
    head.writeUInt32LE(entry.data.length, 24);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(offset, 42);
    central.push(head, name);
    offset += local.length + name.length + entry.data.length;
  }
  const centralOffset = offset;
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(centralOffset, 16);
  return Buffer.concat([...parts, ...central, end]);
}

export interface DiagnosticInput {
  dir: string;
  version: string;
  logs: readonly string[];
  hardware: unknown;
  runtimeHealth: unknown;
  colibri: unknown;
  engine: unknown;
  localEngine: unknown;
}

export function writeDiagnosticZip(input: DiagnosticInput): { file: string; bytes: number } {
  const report = {
    product: "NOVA Desktop IDE",
    version: input.version,
    generatedAt: new Date().toISOString(),
    os: { platform: os.platform(), release: os.release(), arch: os.arch() },
    hardware: input.hardware,
    runtimeHealth: input.runtimeHealth,
    localEngine: input.localEngine,
    colibri: input.colibri,
    engine: input.engine,
    logs: redactLogLines(input.logs),
    omitted: ["api keys", "loopback session tokens", "chat and document text"],
  };
  const body = Buffer.from(`${JSON.stringify(report, null, 2)}\n`, "utf8");
  const stamp = report.generatedAt.replace(/[:.]/g, "-");
  const folder = path.join(input.dir, "diagnostics");
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = path.join(folder, `nova-diagnose-${stamp}.zip`);
  const zip = storeZip([{ name: "diagnose.json", data: body }]);
  fs.writeFileSync(file, zip, { mode: 0o600 });
  return { file, bytes: zip.length };
}

export function diagnosticChecksum(file: string): string {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex").slice(0, 16);
}
