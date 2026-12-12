import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assessLlamaBackend, assessStartupHealth, engineBinaryIssue, gpuLaunchPlans, isAllowedModelFile, isExecutableFile, isMetalBackendFile, llamaBinaryCandidates, llamaBinaryPath, llamaLaunchArgs, modelRoots, readExtraModelRoots, resolveLlamaBinary, scanModelFragments, vramFitTargetMiB, WINDOWS_CUDA_RUNTIME_DLLS, WINDOWS_VULKAN_RUNTIME_DLL, LlamaSidecar, type LlamaSpawn } from "../../electron/llama-sidecar.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-llama-"));
  dirs.push(dir);
  return dir;
}

/** Thin PE stub large enough to pass MIN_WINDOWS_ENGINE_BYTES. */
function writeFakePe(file: string, size = 8192): void {
  const buf = Buffer.alloc(size, 0);
  buf[0] = 0x4d;
  buf[1] = 0x5a;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
}

function resourcePatternMatches(pattern: string, relativePath: string): boolean {
  const expression = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*");
  return new RegExp(`^${expression}$`, "i").test(relativePath);
}

describe("llama sidecar", () => {
  it("points each desktop target at its own bundled binary", () => {
    const resourcesPath = path.join("Program Files", "Local Agent Command Center", "resources");
    expect(llamaBinaryPath({ isPackaged: true, resourcesPath, appRoot: path.join(resourcesPath, "app.asar"), platform: "win32", arch: "x64" })).toBe(path.join(resourcesPath, "llama", "win32-x64", "llama-server.exe"));
    expect(llamaBinaryPath({ isPackaged: true, resourcesPath: path.join("app", "resources"), appRoot: "src", platform: "win32", arch: "x64" })).toBe(path.join("app", "resources", "llama", "win32-x64", "llama-server.exe"));
    expect(llamaBinaryPath({ isPackaged: false, resourcesPath: "", appRoot: "src", platform: "darwin", arch: "arm64" })).toBe(path.join("src", "resources", "llama", "darwin-arm64", "llama-server"));
    expect(llamaBinaryPath({ isPackaged: true, resourcesPath: path.join("app", "resources"), appRoot: "src", platform: "linux", arch: "x64" })).toBe(path.join("app", "resources", "llama", "linux-x64", "llama-server"));
    expect(llamaBinaryPath({ isPackaged: true, resourcesPath: path.join("app", "resources"), appRoot: "src", platform: "darwin", arch: "x64" })).toBe(path.join("app", "resources", "llama", "darwin-x64", "llama-server"));
  });

  it("starts llama-server on loopback with the tool-call template and without secrets", async () => {
    const dir = tempDir();
    const model = path.join(dir, "model.gguf");
    fs.writeFileSync(model, "weights");
    const child = new EventEmitter() as EventEmitter & { kill: () => boolean; pid: number };
    child.kill = () => true;
    child.pid = 42;
    let args: readonly string[] = [];
    let env: NodeJS.ProcessEnv = {};
    const spawn: LlamaSpawn = (_command, commandArgs, options) => {
      args = commandArgs;
      env = options.env;
      return child as unknown as ReturnType<LlamaSpawn>;
    };
    const sidecar = new LlamaSidecar({
      spawn,
      fetch: async (input) => ({ ok: String(input).endsWith("/health") }) as Response,
      allocatePort: async () => 18181,
      resolveBinary: () => path.join(dir, "llama-server"),
      allowed: (file) => isAllowedModelFile(file, [dir]),
      env: { PATH: "keep", OPENAI_API_KEY: "sk-should-not-pass", HOME: "home" },
      healthTimeoutMs: 1000,
      pollMs: 1,
      log: () => {},
    });
    const status = await sidecar.start(model, 8192);
    expect(status).toMatchObject({ phase: "ready", port: 18181, baseUrl: "http://127.0.0.1:18181/v1" });
    expect(args).toEqual(["--host", "127.0.0.1", "--port", "18181", "-m", model, "-c", "8192", "--jinja", "--fit", "off", "--n-gpu-layers", "0"]);
    expect(env.PATH).toBe("keep");
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(isAllowedModelFile(path.join(tempDir(), "other.gguf"), [dir])).toBe(false);
  });

  it("trusts a GGUF folder the user imported and ignores a drive root", () => {
    const home = tempDir();
    const models = path.join(home, ".nova", "models");
    const extra = tempDir();
    fs.mkdirSync(models, { recursive: true });
    const model = path.join(extra, "imported.gguf");
    fs.writeFileSync(model, "weights");
    fs.writeFileSync(path.join(models, "extra-roots.json"), JSON.stringify([extra, path.parse(extra).root]));
    expect(readExtraModelRoots(models)).toEqual([path.resolve(extra)]);
    expect(isAllowedModelFile(model, modelRoots({}, home))).toBe(true);
  });

  it("passes GPU layers to llama-server and restarts when the count changes", async () => {
    const dir = tempDir();
    const model = path.join(dir, "model.gguf");
    fs.writeFileSync(model, "weights");
    const child = new EventEmitter() as EventEmitter & { kill: () => boolean; pid: number };
    child.kill = () => { queueMicrotask(() => child.emit("exit")); return true; };
    child.pid = 42;
    const seen: string[][] = [];
    let spawned = 0;
    const spawn: LlamaSpawn = (_command, commandArgs) => {
      spawned += 1;
      seen.push([...commandArgs]);
      return child as unknown as ReturnType<LlamaSpawn>;
    };
    for (const name of WINDOWS_CUDA_RUNTIME_DLLS) fs.writeFileSync(path.join(dir, name), "dll");
    const sidecar = new LlamaSidecar({
      spawn,
      fetch: async (input) => ({ ok: String(input).endsWith("/health") }) as Response,
      allocatePort: async () => 18181,
      resolveBinary: () => path.join(dir, "llama-server"),
      allowed: (file) => isAllowedModelFile(file, [dir]),
      env: {},
      healthTimeoutMs: 1000,
      pollMs: 1,
      platform: "win32",
      log: () => {},
    });
    expect(await sidecar.start(model, 8192, 33)).toMatchObject({ phase: "ready" });
    expect(seen[0]).toEqual(["--host", "127.0.0.1", "--port", "18181", "-m", model, "-c", "8192", "--jinja", "--fit", "on", "--fit-target", "256"]);
    expect(seen[0]).not.toContain("--n-gpu-layers");
    expect(await sidecar.start(model, 8192, 33)).toMatchObject({ phase: "ready" });
    expect(spawned).toBe(1);
    expect(await sidecar.start(model, 8192, 0)).toMatchObject({ phase: "ready" });
    expect(spawned).toBe(2);
    expect(seen[1]?.slice(-4)).toEqual(["--fit", "off", "--n-gpu-layers", "0"]);
    const eightGiB = 8 * 1024 * 1024 * 1024;
    expect(await sidecar.start(model, 8192, 999, eightGiB)).toMatchObject({ phase: "ready" });
    expect(seen[2]?.slice(-4)).toEqual(["--fit", "on", "--fit-target", String(vramFitTargetMiB(eightGiB))]);
    expect(vramFitTargetMiB(eightGiB)).toBe(410);
    expect(gpuLaunchPlans(999, eightGiB).map((plan) => plan.kind)).toEqual(["fit", "ngl", "ngl", "cpu"]);
    expect(llamaLaunchArgs(1, model, 8192, 999, eightGiB, { kind: "ngl", layers: 999 }).slice(-4))
      .toEqual(["--fit", "off", "--n-gpu-layers", "999"]);
  });

  it("falls back from fit to --n-gpu-layers 999 when the first start plan is unhealthy", async () => {
    const dir = tempDir();
    const model = path.join(dir, "model.gguf");
    fs.writeFileSync(model, "weights");
    for (const name of WINDOWS_CUDA_RUNTIME_DLLS) fs.writeFileSync(path.join(dir, name), "dll");
    const seen: string[][] = [];
    const spawn: LlamaSpawn = (_command, commandArgs) => {
      seen.push([...commandArgs]);
      const child = new EventEmitter() as EventEmitter & { kill: () => boolean; pid: number };
      child.kill = () => { queueMicrotask(() => child.emit("exit", seen.length === 1 ? 1 : 0)); return true; };
      child.pid = 40 + seen.length;
      return child as unknown as ReturnType<LlamaSpawn>;
    };
    const sidecar = new LlamaSidecar({
      spawn,
      fetch: async (input) => {
        if (!String(input).endsWith("/health")) return { ok: false } as Response;
        // First spawn (fit) never becomes healthy; second (ngl 999) does.
        return { ok: seen.length >= 2 } as Response;
      },
      allocatePort: async () => 18182 + seen.length,
      resolveBinary: () => path.join(dir, "llama-server"),
      allowed: (file) => isAllowedModelFile(file, [dir]),
      env: {},
      healthTimeoutMs: 80,
      pollMs: 1,
      platform: "win32",
      log: () => {},
    });
    expect(await sidecar.start(model, 8192, 999)).toMatchObject({ phase: "ready" });
    expect(seen[0]).toContain("--fit");
    expect(seen[1]?.slice(-4)).toEqual(["--fit", "off", "--n-gpu-layers", "999"]);
  });

  it("does not spawn when the binary or the model path is missing", async () => {
    const dir = tempDir();
    const outside = path.join(tempDir(), "outside.gguf");
    fs.writeFileSync(outside, "nope");
    let spawned = 0;
    const sidecar = new LlamaSidecar({
      spawn: () => { spawned += 1; return new EventEmitter() as unknown as ReturnType<LlamaSpawn>; },
      fetch: async () => ({ ok: false }) as Response,
      allocatePort: async () => 1,
      resolveBinary: () => null,
      allowed: (file) => isAllowedModelFile(file, [dir]),
      env: {},
    });
    expect(await sidecar.start(outside, 8192)).toMatchObject({ phase: "unhealthy" });
    expect(spawned).toBe(0);
    const model = path.join(dir, "model.gguf");
    fs.writeFileSync(model, "weights");
    expect(await sidecar.start(model, 8192)).toMatchObject({ phase: "missing_binary" });
    expect(spawned).toBe(0);
  });

  it("finds an executable engine in the bundle or the models directory and ignores the rest", () => {
    const bundled = path.join("resources", "llama", "win32-x64", "llama-server.exe");
    const models = path.join("AppData", "models", "llama-server.exe");
    const layout = { resourcesLlamaRoot: path.join("resources", "llama"), modelDirs: [path.join("AppData", "models")], platform: "win32" as const, arch: "x64" };
    const candidates = llamaBinaryCandidates(layout);
    expect(candidates[0]).toBe(bundled);
    expect(candidates).toContain(path.join("resources", "llama", "llama-server.exe"));
    expect(candidates).toContain(path.join("AppData", "models", "win32-x64", "llama-server.exe"));
    expect(candidates).toContain(models);
    expect(candidates.indexOf(bundled)).toBeLessThan(candidates.indexOf(path.join("resources", "llama", "win32-arm64", "llama-server.exe")));
    expect(candidates.indexOf(bundled)).toBeLessThan(candidates.indexOf(models));
    expect(resolveLlamaBinary({ ...layout, executable: (file) => file === models })).toBe(models);
    expect(resolveLlamaBinary({ ...layout, executable: () => false })).toBeNull();
    expect(resolveLlamaBinary({ ...layout, platform: "linux", arch: "x64", executable: (file) => file.endsWith(`${path.sep}llama-server`) })).toBe(path.join("resources", "llama", "linux-x64", "llama-server"));
  });

  it("accepts a real engine in resources, user data, or the nova models directory and nowhere else", () => {
    const root = tempDir();
    const resources = path.join(root, "resources", "llama");
    const userLlama = path.join(root, "userData", "llama", "win32-x64");
    const nova = path.join(root, ".nova", "models");
    fs.mkdirSync(path.join(resources, "win32-x64"), { recursive: true });
    const bundled = path.join(resources, "win32-x64", "llama-server.exe");
    writeFakePe(bundled);
    fs.chmodSync(bundled, 0o644);
    expect(resolveLlamaBinary({ resourceRoots: [resources], modelDirs: [path.join(root, "userData"), nova], platform: "win32", arch: "x64" })).toBe(bundled);

    fs.rmSync(bundled);
    fs.mkdirSync(userLlama, { recursive: true });
    const placed = path.join(userLlama, "llama-server.exe");
    writeFakePe(placed);
    expect(resolveLlamaBinary({ resourceRoots: [resources], modelDirs: [path.join(root, "userData"), path.join(root, "userData", "llama"), nova], platform: "win32", arch: "arm64" })).toBe(placed);

    fs.rmSync(placed);
    fs.mkdirSync(nova, { recursive: true });
    const homeCopy = path.join(nova, "llama-server.exe");
    writeFakePe(homeCopy);
    expect(resolveLlamaBinary({ resourceRoots: [path.join(root, "missing-resources")], modelDirs: [nova], platform: "win32", arch: "x64" })).toBe(homeCopy);

    writeFakePe(path.join(tempDir(), "llama-server.exe"));
    expect(resolveLlamaBinary({ resourceRoots: [path.join(root, "missing-resources")], modelDirs: [path.join(root, "missing-models")], platform: "win32", arch: "x64" })).toBeNull();
  });

  it("rejects Git-LFS pointer stubs as Windows engine binaries", () => {
    const dir = tempDir();
    const pointer = path.join(dir, "llama-server.exe");
    fs.writeFileSync(pointer, "version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 10240\n");
    expect(isExecutableFile(pointer, "win32")).toBe(false);
    expect(engineBinaryIssue(pointer, "win32")).toMatch(/Git-LFS-Pointer/);
    const tiny = path.join(dir, "tiny.exe");
    fs.writeFileSync(tiny, "MZ");
    expect(isExecutableFile(tiny, "win32")).toBe(false);
    const pe = path.join(dir, "real.exe");
    writeFakePe(pe);
    expect(isExecutableFile(pe, "win32")).toBe(true);
  });

  it("treats checked-in Windows llama stubs as non-executable until fetch-llama-win runs", () => {
    const dir = path.resolve("resources/llama/win32-x64");
    const server = path.join(dir, "llama-server.exe");
    const head = fs.readFileSync(server).subarray(0, 64).toString("utf8");
    if (head.startsWith("version https://git-lfs.github.com")) {
      expect(isExecutableFile(server, "win32")).toBe(false);
      expect(engineBinaryIssue(server, "win32")).toMatch(/Git-LFS-Pointer/);
      return;
    }
    expect(isExecutableFile(server, "win32")).toBe(true);
    expect(fs.statSync(path.join(dir, "llama-server-impl.dll")).size).toBeGreaterThan(1_000_000);
  });

  it("ships the Metal-linked Apple Silicon llama-server when LFS objects are present", () => {
    const dir = path.resolve("resources/llama/darwin-arm64");
    const serverPath = path.join(dir, "llama-server");
    const metalPath = path.join(dir, "libggml-metal.1.dylib");
    const metalHead = fs.readFileSync(metalPath).subarray(0, 64).toString("utf8");
    if (metalHead.startsWith("version https://git-lfs.github.com")) {
      // Checkout used lfs:false; Mach-O server may still be present as a small binary in-repo.
      const server = fs.readFileSync(serverPath);
      expect(server.includes(Buffer.from("@rpath/libggml-metal.1.dylib"))).toBe(true);
      return;
    }
    const server = fs.readFileSync(serverPath);
    const metal = fs.readFileSync(metalPath);
    expect(server.includes(Buffer.from("@rpath/libggml-metal.1.dylib"))).toBe(true);
    expect(metal.includes(Buffer.from("/System/Library/Frameworks/Metal.framework/Versions/A/Metal"))).toBe(true);
    expect(fs.statSync(path.join(dir, "libggml-metal.dylib")).size).toBeGreaterThan(1_000_000);
  });

  it("resolves a packaged Windows install to resources/llama/win32-x64/llama-server.exe", () => {
    const resourcesPath = path.join(tempDir(), "resources");
    const binary = path.join(resourcesPath, "llama", "win32-x64", "llama-server.exe");
    writeFakePe(binary);
    fs.writeFileSync(path.join(path.dirname(binary), "llama-server-impl.dll"), "dll");
    const expected = path.join(resourcesPath, "llama", "win32-x64", "llama-server.exe");
    expect(llamaBinaryPath({ isPackaged: true, resourcesPath, appRoot: path.join(resourcesPath, "app.asar"), platform: "win32", arch: "x64" })).toBe(expected);
    expect(resolveLlamaBinary({ resourceRoots: [path.join(resourcesPath, "llama")], modelDirs: [path.join(tempDir(), "userData", "models")], platform: "win32", arch: "x64" })).toBe(expected);
  });

  it("treats only a non-empty regular file as an executable engine", () => {
    const dir = tempDir();
    const folder = path.join(dir, "llama-server.exe");
    fs.mkdirSync(folder);
    expect(isExecutableFile(folder, "win32")).toBe(false);
    expect(isExecutableFile(path.join(dir, "missing.exe"), "win32")).toBe(false);
    const empty = path.join(dir, "empty.exe");
    fs.writeFileSync(empty, "");
    expect(isExecutableFile(empty, "win32")).toBe(false);
    const file = path.join(dir, "real.exe");
    writeFakePe(file);
    expect(isExecutableFile(file, "win32")).toBe(true);
    fs.chmodSync(file, 0o644);
    if ((fs.statSync(file).mode & 0o111) === 0) expect(isExecutableFile(file, "linux")).toBe(false);
    fs.chmodSync(file, 0o755);
    if ((fs.statSync(file).mode & 0o111) !== 0) expect(isExecutableFile(file, "linux")).toBe(true);
  });

  it("reports a missing engine without spawning or opening a port", () => {
    let spawned = 0;
    let ports = 0;
    const sidecar = new LlamaSidecar({
      spawn: () => { spawned += 1; return new EventEmitter() as unknown as ReturnType<LlamaSpawn>; },
      fetch: async () => { throw new Error("network"); },
      allocatePort: async () => { ports += 1; return 9; },
      resolveBinary: () => null,
      allowed: () => true,
      env: {},
    });
    expect(sidecar.inspect()).toMatchObject({ phase: "missing_binary", port: null, baseUrl: null });
    expect(spawned).toBe(0);
    expect(ports).toBe(0);
  });

  it("reports CUDA or Metal with the requested layers and forces -ngl 0 on CPU fallback", () => {
    const binary = path.join("engines", "llama-server.exe");
    const present = new Set(WINDOWS_CUDA_RUNTIME_DLLS.map((name) => path.join("engines", name)));
    const cuda = assessLlamaBackend({ binaryPath: binary, platform: "win32", requestedLayers: 33, exists: (file) => present.has(file) });
    expect(cuda).toMatchObject({ mode: "cuda", layers: 33, missing: [] });
    expect(cuda.message).toContain("mode=cuda -ngl 33");
    const missingRuntime = assessLlamaBackend({ binaryPath: binary, platform: "win32", requestedLayers: 33, exists: () => false });
    expect(missingRuntime).toMatchObject({ mode: "cpu-fallback", layers: 0 });
    expect(missingRuntime.missing).toEqual([...WINDOWS_CUDA_RUNTIME_DLLS]);
    expect(missingRuntime.message).toContain("mode=cpu-fallback -ngl 0");
    expect(missingRuntime.message).toContain("missing ggml-cuda.dll, cudart64_12.dll, cublas64_12.dll, cublasLt64_12.dll");
    expect(missingRuntime.message).toContain("inference stays on the CPU with -ngl 0");
    expect(missingRuntime.message).not.toMatch(/-ngl [1-9]/);
    const vulkanPath = path.join("engines", WINDOWS_VULKAN_RUNTIME_DLL);
    const vulkan = assessLlamaBackend({
      binaryPath: binary,
      platform: "win32",
      requestedLayers: 40,
      exists: (file) => file === vulkanPath,
    });
    expect(vulkan).toMatchObject({ mode: "vulkan", layers: 40, missing: [] });
    expect(vulkan.message).toContain("mode=vulkan -ngl 40");
    expect(assessLlamaBackend({ binaryPath: binary, platform: "win32", requestedLayers: 0, exists: () => true })).toMatchObject({ mode: "cpu", layers: 0 });
    const metal = assessLlamaBackend({ binaryPath: path.join("engines", "llama-server"), platform: "darwin", requestedLayers: 48, list: () => ["libggml-metal.1.dylib", "libggml-cpu.dylib"] });
    expect(metal).toMatchObject({ mode: "metal", layers: 48, missing: [] });
    expect(metal.message).toContain("mode=metal -ngl 48");
    const noMetal = assessLlamaBackend({ binaryPath: path.join("engines", "llama-server"), platform: "darwin", requestedLayers: 48, list: () => ["libggml-cpu.dylib"] });
    expect(noMetal).toMatchObject({ mode: "cpu-fallback", layers: 0, missing: ["libggml-metal.dylib"] });
    expect(noMetal.message).toContain("mode=cpu-fallback -ngl 0");
    expect(noMetal.message).not.toMatch(/-ngl [1-9]/);
    expect(isMetalBackendFile("libggml-metal.dylib")).toBe(true);
    expect(isMetalBackendFile("libggml-metal.1.1.1.dylib")).toBe(true);
    expect(isMetalBackendFile("libggml-cpu.1.dylib")).toBe(false);
    const linux = assessLlamaBackend({ binaryPath: path.join("engines", "llama-server"), platform: "linux", requestedLayers: 12 });
    expect(linux).toMatchObject({ mode: "cpu-fallback", layers: 0, missing: [] });
    expect(linux.message).toContain("mode=cpu-fallback -ngl 0");
    expect(linux.message).toContain("no GPU runtime for this platform");
    expect(linux.message).not.toMatch(/-ngl [1-9]/);
  });

  it("passes -ngl for a GPU request and logs CUDA only when the runtime DLLs are beside the server", async () => {
    const dir = tempDir();
    const model = path.join(dir, "model.gguf");
    fs.writeFileSync(model, "weights");
    const binary = path.join(dir, "llama-server.exe");
    writeFakePe(binary);
    const child = new EventEmitter() as EventEmitter & { kill: () => boolean; pid: number; stderr?: null };
    child.kill = () => { queueMicrotask(() => child.emit("exit")); return true; };
    child.pid = 7;
    child.stderr = null;
    const seen: string[][] = [];
    const logs: string[] = [];
    const sidecar = new LlamaSidecar({
      spawn: (_command, commandArgs) => { seen.push([...commandArgs]); return child as unknown as ReturnType<LlamaSpawn>; },
      fetch: async (input) => ({ ok: String(input).endsWith("/health") }) as Response,
      allocatePort: async () => 18181,
      resolveBinary: () => binary,
      allowed: (file) => isAllowedModelFile(file, [dir]),
      env: {},
      healthTimeoutMs: 1000,
      pollMs: 1,
      platform: "win32",
      log: (report) => { logs.push(report.message); },
    });
    expect(await sidecar.start(model, 8192, 33)).toMatchObject({ phase: "ready" });
    expect(seen[0]?.slice(-4)).toEqual(["--fit", "off", "--n-gpu-layers", "0"]);
    expect(logs[0]).toContain("mode=cpu-fallback -ngl 0");
    expect(logs[0]).toContain("inference stays on the CPU with -ngl 0");
    expect(logs[0]).toContain("ggml-cuda.dll");
    expect(logs[0]).not.toMatch(/-ngl [1-9]/);
    expect(await sidecar.start(model, 8192, 48)).toMatchObject({ phase: "ready" });
    expect(seen).toHaveLength(1);
    await sidecar.stop();
    for (const name of WINDOWS_CUDA_RUNTIME_DLLS) fs.writeFileSync(path.join(dir, name), "dll");
    expect(await sidecar.start(model, 8192, 33)).toMatchObject({ phase: "ready" });
    expect(seen.at(-1)?.slice(-4)).toEqual(["--fit", "on", "--fit-target", "256"]);
    expect(logs.at(-1)).toContain("mode=cuda -ngl 33");
  });

  it("logs Metal mode when the Apple Silicon library is beside llama-server", async () => {
    const dir = tempDir();
    const model = path.join(dir, "model.gguf");
    fs.writeFileSync(model, "weights");
    const binary = path.join(dir, "llama-server");
    fs.writeFileSync(binary, "engine");
    fs.writeFileSync(path.join(dir, "libggml-metal.dylib"), "metal");
    const child = new EventEmitter() as EventEmitter & { kill: () => boolean; pid: number };
    child.kill = () => true;
    child.pid = 8;
    let args: readonly string[] = [];
    const logs: string[] = [];
    const sidecar = new LlamaSidecar({
      spawn: (_command, commandArgs) => { args = commandArgs; return child as unknown as ReturnType<LlamaSpawn>; },
      fetch: async (input) => ({ ok: String(input).endsWith("/health") }) as Response,
      allocatePort: async () => 18181,
      resolveBinary: () => binary,
      allowed: (file) => isAllowedModelFile(file, [dir]),
      env: {},
      healthTimeoutMs: 1000,
      pollMs: 1,
      platform: "darwin",
      log: (report) => { logs.push(report.message); },
    });
    expect(await sidecar.start(model, 8192, 36)).toMatchObject({ phase: "ready" });
    expect(args.slice(-4)).toEqual(["--fit", "on", "--fit-target", "256"]);
    expect(logs[0]).toContain("mode=metal -ngl 36");
  });

  it("ships Vulkan DLLs and excludes unused CUDA stubs from extraResources", () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve("package.json"), "utf8")) as { build: { extraResources: Array<{ from?: string; filter?: string[] }> } };
    const filters = pkg.build.extraResources.find((item) => item.from === "resources/llama")?.filter ?? [];
    const included = (relativePath: string) => {
      let match = false;
      for (const pattern of filters) {
        const negated = pattern.startsWith("!");
        const body = negated ? pattern.slice(1) : pattern;
        if (!resourcePatternMatches(body, relativePath)) continue;
        match = !negated;
      }
      return match;
    };
    for (const name of ["llama-server.exe", "ggml.dll", "llama.dll", "llama-common.dll", WINDOWS_VULKAN_RUNTIME_DLL]) {
      expect(included(`win32-x64/${name}`), name).toBe(true);
    }
    for (const name of WINDOWS_CUDA_RUNTIME_DLLS) {
      expect(included(`win32-x64/${name}`), name).toBe(false);
    }
    expect(included("win32-x64/model.gguf.partial")).toBe(false);
    expect(included("darwin-arm64/llama-server")).toBe(true);
    expect(included("darwin-arm64/libggml-metal.dylib")).toBe(true);
    expect(included("darwin-arm64/libggml-metal.1.dylib")).toBe(true);
    expect(included("darwin-arm64/LICENSE")).toBe(true);
  });

  it("reports startup health for the binary, a free port, and broken fragments", async () => {
    const dir = tempDir();
    const missing = await assessStartupHealth({ binaryPath: null, binaryDetail: "fehlt", modelsDir: dir, allocatePort: async () => 18080 });
    expect(missing).toMatchObject({ ok: false, binaryOk: false, portFree: true, fragmentsOk: true });
    fs.writeFileSync(path.join(dir, "model.gguf.partial"), "");
    fs.writeFileSync(path.join(dir, "resume.gguf.partial"), "bytes");
    fs.writeFileSync(path.join(dir, "weights.gguf"), "version https://git-lfs.github.com/spec/v1\n");
    expect(scanModelFragments(dir).broken.sort()).toEqual(["model.gguf.partial", "weights.gguf"]);
    expect(scanModelFragments(dir).resumable).toEqual(["resume.gguf.partial"]);
    const blocked = await assessStartupHealth({ binaryPath: path.join(dir, "llama-server.exe"), modelsDir: dir, allocatePort: async () => 0 });
    expect(blocked).toMatchObject({ ok: false, binaryOk: true, portFree: false, fragmentsOk: false });
    const clean = tempDir();
    const ready = await assessStartupHealth({ binaryPath: path.join(clean, "llama-server.exe"), modelsDir: clean, allocatePort: async () => 9 });
    expect(ready.ok).toBe(true);
  });
});
