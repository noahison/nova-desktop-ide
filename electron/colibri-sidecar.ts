/**
 * Optional Colibri (Pro / Low-VRAM) local OpenAI-compatible sidecar.
 * Default llama path is untouched; this process only starts when localEngine === "colibri".
 */

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { engineBinaryIssue, type SidecarStatus } from "./llama-sidecar.js";

export type ColibriStdio = "ignore" | readonly ["ignore", "ignore", "pipe"];

export interface ColibriSpawn {
  (command: string, args: readonly string[], options: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    stdio: ColibriStdio;
    windowsHide: boolean;
  }): ChildProcess;
}

export interface ColibriSidecarDeps {
  spawn: ColibriSpawn;
  fetch: typeof fetch;
  allocatePort: () => Promise<number>;
  resolveRoot: () => string | null;
  resolvePython: () => string | null;
  resolveEngine: (root: string) => string | null;
  allowed: (modelPath: string) => boolean;
  env: NodeJS.ProcessEnv;
  healthTimeoutMs?: number;
  pollMs?: number;
  platform?: NodeJS.Platform;
}

function copyStatus(status: SidecarStatus): SidecarStatus {
  return { phase: status.phase, port: status.port, baseUrl: status.baseUrl, detail: status.detail ?? null };
}

async function allocateLoopbackPort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (address && typeof address === "object") resolve(address.port);
        else reject(new Error("port"));
      });
    });
    server.on("error", reject);
  });
}

function trimStderr(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 800);
}

function whichPython(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | null {
  const raw = env.PATH ?? env.Path ?? process.env.PATH ?? "";
  const parts = raw.split(path.delimiter).filter(Boolean);
  const names = platform === "win32" ? ["python.exe", "python3.exe", "py.exe", "python", "python3"] : ["python3", "python"];
  for (const dir of parts) {
    for (const name of names) {
      const file = path.join(dir, name);
      try {
        if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
      } catch { /* next */ }
    }
  }
  return null;
}

function findRoot(roots: string[]): string | null {
  for (const root of roots) {
    if (fs.existsSync(path.join(root, "openai_server.py")) && fs.existsSync(path.join(root, "resource_plan.py"))) return root;
  }
  return null;
}

function findEngine(root: string, platform: NodeJS.Platform, arch: string): string | null {
  const archDir = `${platform}-${arch === "x64" ? "x64" : arch}`;
  const names = platform === "win32" ? ["colibri.exe", "glm.exe"] : ["colibri", "glm"];
  const candidates: string[] = [];
  for (const name of names) {
    candidates.push(path.join(root, archDir, name));
    if (platform === "win32") candidates.push(path.join(root, "win32-x64", name));
    candidates.push(path.join(root, name));
  }
  for (const file of candidates) {
    try {
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
      if (platform === "win32" && engineBinaryIssue(file, "win32")) continue;
      return file;
    } catch { /* next */ }
  }
  return null;
}

function missingEngineName(platform: NodeJS.Platform): string {
  return platform === "win32" ? "colibri.exe" : "colibri";
}

export class ColibriSidecar {
  private child: ChildProcess | undefined;
  private status: SidecarStatus = { phase: "stopped", port: null, baseUrl: null, detail: null };
  private loadedPath = "";
  private lastStderr = "";
  private lastExitCode: number | null = null;

  constructor(private readonly deps: ColibriSidecarDeps) {}

  current(): SidecarStatus { return copyStatus(this.status); }

  /** Probe scripts/python/binary without spawning the HTTP server. */
  inspect(): SidecarStatus {
    const root = this.deps.resolveRoot();
    const python = this.deps.resolvePython();
    const engine = root ? this.deps.resolveEngine(root) : null;
    const missing: string[] = [];
    if (!root) missing.push("openai_server.py", "resource_plan.py");
    else {
      if (!fs.existsSync(path.join(root, "openai_server.py"))) missing.push("openai_server.py");
      if (!python) missing.push("python");
      if (!engine) missing.push(missingEngineName(this.deps.platform ?? process.platform));
    }
    if (missing.length) {
      const needsPython = missing.includes("python");
      const detail = needsPython
        ? `Colibri-Laufzeit fehlt: ${missing.join(", ")}. Python 3 nicht gefunden — bitte installieren und in PATH legen.`
        : `Colibri-Laufzeit fehlt: ${missing.join(", ")}`;
      if (this.status.phase !== "ready" && this.status.phase !== "starting") {
        this.status = { phase: "missing_binary", port: null, baseUrl: null, detail };
      }
      return this.current();
    }
    if (this.status.phase === "missing_binary") {
      this.status = { phase: "stopped", port: null, baseUrl: null, detail: null };
    }
    return this.current();
  }

  async start(modelPath: string, _contextTokens: number): Promise<SidecarStatus> {
    if (!this.deps.allowed(modelPath)) {
      const detail = `Modellpfad nicht freigegeben: ${modelPath}`;
      this.status = { phase: "unhealthy", port: null, baseUrl: null, detail };
      return this.current();
    }
    const root = this.deps.resolveRoot();
    const python = this.deps.resolvePython();
    const engine = root ? this.deps.resolveEngine(root) : null;
    const serverPy = root ? path.join(root, "openai_server.py") : "";
    if (!root || !python || !engine || !fs.existsSync(serverPy)) {
      return this.inspect().phase === "missing_binary" ? this.current() : (() => {
        this.status = { phase: "missing_binary", port: null, baseUrl: null, detail: "Colibri-Laufzeit fehlt" };
        return this.current();
      })();
    }
    if (this.child && this.loadedPath === modelPath && this.status.phase === "ready" && this.status.baseUrl) {
      if (await this.healthy(this.status.port ?? 0)) return this.current();
    }
    await this.stop();
    const port = await this.deps.allocatePort();
    this.status = { phase: "starting", port, baseUrl: null, detail: null };
    this.lastStderr = "";
    this.lastExitCode = null;
    // openai_server rejects frequency/presence; repeat_penalty is not mapped — do not silently pretend llama parity.
    console.info(
      "[colibri] Hinweis: repeat_penalty / frequency_penalty / presence_penalty werden vom Colibri OpenAI-Server nicht unterstützt und nicht mitgeschickt.",
    );
    const shaderDir = [
      path.join(path.dirname(engine), "shaders"),
      path.join(root, "shaders"),
      path.join(root, "win32-x64", "shaders"),
    ].find((dir) => fs.existsSync(dir));
    const args = [
      serverPy,
      "--model", modelPath,
      "--engine", engine,
      "--host", "127.0.0.1",
      "--port", String(port),
      "--model-id", "colibri-local",
    ];
    const child = this.deps.spawn(python, args, {
      cwd: root,
      env: {
        ...this.deps.env,
        PYTHONUNBUFFERED: "1",
        COLI_MODEL: modelPath,
        ...(shaderDir ? { COLI_VK_SHADERS: shaderDir } : {}),
      },
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    });
    this.child = child;
    this.loadedPath = modelPath;
    let exited = false;
    const stderrChunks: Buffer[] = [];
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderrChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    child.once("exit", (code) => {
      exited = true;
      this.lastExitCode = typeof code === "number" ? code : null;
      this.lastStderr = trimStderr(Buffer.concat(stderrChunks).toString("utf8"));
      if (this.child === child) this.child = undefined;
    });
    child.once("error", (error) => {
      exited = true;
      this.lastStderr = trimStderr(`${this.lastStderr}\n${error instanceof Error ? error.message : String(error)}`.trim());
    });
    const ok = !exited && await this.waitHealthy(port);
    if (ok && !exited && this.child === child) {
      this.status = { phase: "ready", port, baseUrl: `http://127.0.0.1:${port}/v1`, detail: null };
      return this.current();
    }
    this.lastStderr = trimStderr(Buffer.concat(stderrChunks).toString("utf8") || this.lastStderr);
    const detail = [
      `python=${python}`,
      `engine=${engine}`,
      this.lastExitCode !== null ? `Exit=${this.lastExitCode}` : "Exit=unbekannt/Timeout",
      this.lastStderr ? `stderr=${this.lastStderr}` : "stderr=(leer)",
    ].join("; ");
    await this.stop();
    this.status = { phase: "unhealthy", port: null, baseUrl: null, detail };
    return this.current();
  }

  async stop(): Promise<SidecarStatus> {
    const child = this.child;
    this.child = undefined;
    this.loadedPath = "";
    this.status = { phase: "stopped", port: null, baseUrl: null, detail: null };
    if (!child) return this.current();
    try { child.kill(); } catch { /* already gone */ }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch { /* already gone */ }
        resolve();
      }, 2000);
      child.once("exit", () => { clearTimeout(timer); resolve(); });
    });
    return this.current();
  }

  private async healthy(port: number): Promise<boolean> {
    if (port <= 0) return false;
    try {
      const health = await this.deps.fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) });
      if (health.ok) return true;
    } catch { /* try models */ }
    try {
      const models = await this.deps.fetch(`http://127.0.0.1:${port}/v1/models`, { signal: AbortSignal.timeout(1000) });
      return models.ok;
    } catch {
      return false;
    }
  }

  private async waitHealthy(port: number): Promise<boolean> {
    const deadline = Date.now() + (this.deps.healthTimeoutMs ?? 90_000);
    const poll = this.deps.pollMs ?? 250;
    while (Date.now() < deadline) {
      if (!this.child) return false;
      if (await this.healthy(port)) return true;
      await new Promise((resolve) => setTimeout(resolve, poll));
    }
    return false;
  }
}

let sharedColibri: ColibriSidecar | undefined;
let pathConfig = {
  isPackaged: false,
  resourcesPath: "",
  appRoot: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
};

export function configureColibriPaths(options: { isPackaged: boolean; resourcesPath: string; appRoot: string }): void {
  pathConfig = {
    isPackaged: options.isPackaged,
    resourcesPath: options.resourcesPath,
    appRoot: options.appRoot,
  };
}

function defaultRoots(): string[] {
  if (pathConfig.isPackaged && pathConfig.resourcesPath) {
    // Packaged: extraResources land next to app.asar — never inside asar.
    return [path.resolve(pathConfig.resourcesPath, "colibri")];
  }
  const roots = [
    pathConfig.resourcesPath ? path.join(pathConfig.resourcesPath, "colibri") : "",
    pathConfig.appRoot ? path.join(pathConfig.appRoot, "resources", "colibri") : "",
  ].filter(Boolean);
  return [...new Set(roots.map((dir) => path.resolve(dir)))];
}

export function sharedColibriSidecar(deps?: ColibriSidecarDeps): ColibriSidecar {
  if (!sharedColibri) {
    sharedColibri = new ColibriSidecar(deps ?? {
      spawn: spawn as ColibriSpawn,
      fetch,
      allocatePort: allocateLoopbackPort,
      resolveRoot: () => findRoot(defaultRoots()),
      resolvePython: () => whichPython(process.env, process.platform),
      resolveEngine: (root) => findEngine(root, process.platform, process.arch),
      allowed: () => true,
      env: process.env,
    });
  }
  return sharedColibri;
}

export async function stopActiveColibriSidecar(): Promise<void> {
  if (sharedColibri) await sharedColibri.stop();
}

export function resetSharedColibriSidecar(): void { sharedColibri = undefined; }
