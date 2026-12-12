/**
 * Shared checks for the Windows llama.cpp package.
 * The hybrid installer ships the Vulkan build only. Git-LFS pointers and
 * unused CUDA redistributable stubs must never be bundled.
 */
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import path from "node:path";

export const LFS_PREFIX = "version https://git-lfs.github.com/spec/v1";
export const MIN_ENGINE_BYTES = 4096;
export const MIN_IMPL_BYTES = 1_000_000;
export const CUDA_STUB_NAMES = ["ggml-cuda.dll", "cudart64_12.dll", "cublas64_12.dll", "cublasLt64_12.dll"];

export function expectedFlavor(env = process.env) {
  const flavor = (env.LLAMA_WIN_EXPECT || env.LLAMA_WIN_ASSET || "vulkan").trim().toLowerCase();
  if (flavor === "cuda" || flavor === "cuda12") return "cuda";
  if (flavor === "cpu") return "cpu";
  return "vulkan";
}

export function isCudaStubName(name) {
  const lower = name.toLowerCase();
  if (CUDA_STUB_NAMES.some((item) => item.toLowerCase() === lower)) return true;
  return /^cudart64_\d+\.dll$/.test(lower) || /^cublas(lt)?64_\d+\.dll$/.test(lower);
}

export function isFragmentName(name) {
  const lower = name.toLowerCase();
  return lower.endsWith(".partial") || lower.endsWith(".crdownload") || lower.endsWith(".download") || lower.endsWith(".tmp");
}

export function isLicenseName(name) {
  return name.toLowerCase().startsWith("license");
}

export function isLfsPointerFile(file) {
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size <= 0) return false;
    const buf = Buffer.alloc(Math.min(80, stat.size));
    const fd = openSync(file, "r");
    try {
      readSync(fd, buf, 0, buf.length, 0);
    } finally {
      closeSync(fd);
    }
    return buf.toString("utf8").startsWith(LFS_PREFIX);
  } catch {
    return false;
  }
}

export function isPeFile(file) {
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size < MIN_ENGINE_BYTES) return false;
    const buf = Buffer.alloc(2);
    const fd = openSync(file, "r");
    try {
      readSync(fd, buf, 0, 2, 0);
    } finally {
      closeSync(fd);
    }
    return buf[0] === 0x4d && buf[1] === 0x5a;
  } catch {
    return false;
  }
}

/**
 * Inspects a flat `win32-x64` directory.
 * `expect` is `vulkan` (default), `cpu`, or `cuda`.
 */
export function assessLlamaTree(dir, expect = "vulkan") {
  const errors = [];
  if (!dir || !existsSync(dir)) {
    return { ok: false, errors: [`Verzeichnis fehlt: ${dir}`] };
  }
  let names = [];
  try {
    names = readdirSync(dir);
  } catch (error) {
    return { ok: false, errors: [`Verzeichnis nicht lesbar: ${dir} (${error instanceof Error ? error.message : error})`] };
  }

  const files = names.filter((name) => {
    if (name === ".gitkeep") return false;
    try {
      return statSync(path.join(dir, name)).isFile();
    } catch {
      return false;
    }
  });

  for (const name of files) {
    const file = path.join(dir, name);
    const lower = name.toLowerCase();
    const fragment = isFragmentName(name);
    const pointer = isLfsPointerFile(file);
    const cudaStub = expect !== "cuda" && isCudaStubName(name);
    if (fragment) errors.push(`Unvollständiges Download-Fragment: ${name}`);
    if (pointer) errors.push(`Git-LFS-Pointer statt Binary: ${name}`);
    if (cudaStub) errors.push(`Ungenutzter CUDA-Stub im Vulkan/CPU-Paket: ${name}`);
    if (fragment || pointer || cudaStub || isLicenseName(name)) continue;
    if (lower.endsWith(".exe") || lower.endsWith(".dll")) {
      const size = statSync(file).size;
      if (size < MIN_ENGINE_BYTES) errors.push(`Datei zu klein (${size} Bytes): ${name}`);
      else if (!isPeFile(file)) errors.push(`Kein PE/MZ-Binary: ${name}`);
    }
  }

  const server = path.join(dir, "llama-server.exe");
  const impl = path.join(dir, "llama-server-impl.dll");
  if (!existsSync(server)) errors.push("llama-server.exe fehlt");
  else if (!errors.some((item) => item.includes("llama-server.exe")) && statSync(server).size < MIN_ENGINE_BYTES) {
    errors.push(`llama-server.exe zu klein (${statSync(server).size} Bytes)`);
  }
  if (!existsSync(impl) || isLfsPointerFile(impl) || statSync(impl).size < MIN_IMPL_BYTES) {
    errors.push("llama-server-impl.dll fehlt oder ist zu klein");
  }
  if (expect === "vulkan") {
    const vulkan = path.join(dir, "ggml-vulkan.dll");
    if (!existsSync(vulkan) || isLfsPointerFile(vulkan) || statSync(vulkan).size < MIN_IMPL_BYTES) {
      errors.push("ggml-vulkan.dll fehlt oder ist zu klein (win-vulkan wird benötigt)");
    }
  }
  if (expect === "cuda") {
    const cuda = path.join(dir, "ggml-cuda.dll");
    if (!existsSync(cuda) || isLfsPointerFile(cuda) || statSync(cuda).size < MIN_IMPL_BYTES) {
      errors.push("ggml-cuda.dll fehlt oder ist zu klein");
    }
  }

  return { ok: errors.length === 0, errors };
}
