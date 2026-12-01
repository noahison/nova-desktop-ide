import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";

export interface ProcessCounters {
  cpuSeconds: number;
  rssBytes: number;
}

function execText(command: string, args: readonly string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout, windowsHide: true, encoding: "utf8", maxBuffer: 64_000 }, (error, stdout) => {
      if (error) reject(error instanceof Error ? error : new Error("probe failed"));
      else resolve(String(stdout));
    });
  });
}

function parseProcStat(stat: string): ProcessCounters | null {
  const end = stat.lastIndexOf(")");
  if (end < 0) return null;
  const fields = stat.slice(end + 2).trim().split(/\s+/);
  const utime = Number(fields[11]);
  const stime = Number(fields[12]);
  const rssPages = Number(fields[21]);
  if (!Number.isFinite(utime) || !Number.isFinite(stime) || !Number.isFinite(rssPages)) return null;
  return { cpuSeconds: (utime + stime) / 100, rssBytes: rssPages * 4096 };
}

/** CPU time and resident memory for one process. Failures stay empty so the monitor can skip a tick. */
export async function readProcessCounters(pid: number): Promise<ProcessCounters | null> {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    if (process.platform === "linux") return parseProcStat(fs.readFileSync(`/proc/${pid}/stat`, "utf8"));
    if (process.platform === "win32") {
      const text = await execText("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { '{0} {1}' -f $p.CPU, $p.WorkingSet64 }`], 1500);
      const [cpu, rss] = text.trim().split(/\s+/).map(Number);
      if (!Number.isFinite(cpu) || !Number.isFinite(rss)) return null;
      return { cpuSeconds: cpu, rssBytes: rss };
    }
    const text = await execText("ps", ["-o", "time=,rss=", "-p", String(pid)], 1500);
    const match = text.trim().match(/(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\s+(\d+)/);
    if (!match) return null;
    const days = Number(match[1] ?? 0);
    const hours = Number(match[2] ?? 0);
    const minutes = Number(match[3] ?? 0);
    const seconds = Number(match[4] ?? 0);
    const rssKb = Number(match[5] ?? 0);
    if (!Number.isFinite(rssKb)) return null;
    return { cpuSeconds: days * 86400 + hours * 3600 + minutes * 60 + seconds, rssBytes: rssKb * 1024 };
  } catch {
    return null;
  }
}

/** VRAM used by one process, when a NVIDIA tool reports it. */
export async function readProcessVram(pid: number): Promise<number | null> {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    const text = await execText("nvidia-smi", ["--query-compute-apps=pid,used_gpu_memory", "--format=csv,noheader,nounits"], 800);
    for (const line of text.split(/\r?\n/)) {
      const [id, mib] = line.split(",").map((part) => Number(part.trim()));
      if (id === pid && Number.isFinite(mib) && mib >= 0) return Math.round(mib * 1024 * 1024);
    }
    return null;
  } catch {
    return null;
  }
}

export function cpuShare(deltaCpuSeconds: number, deltaWallSeconds: number, cores: number): number | null {
  if (!Number.isFinite(deltaCpuSeconds) || deltaCpuSeconds < 0) return null;
  if (!Number.isFinite(deltaWallSeconds) || deltaWallSeconds <= 0) return null;
  if (!Number.isFinite(cores) || cores < 1) return null;
  const percent = (deltaCpuSeconds / deltaWallSeconds) / cores * 100;
  if (!Number.isFinite(percent)) return null;
  return Math.max(0, Math.min(100, percent));
}

export function hostCpuCores(): number {
  return Math.max(1, os.cpus().length);
}
