import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createDesktopServer } from "../desktop-server.js";
import {
  probeColibriStatus,
  findColibriRoot,
  isLocalEngineId,
  resolveColibriEngineBinary,
  colibriResourceRoots,
  tierModeToFit,
  missingEngineLabel,
  isPackagedRuntime,
} from "../infrastructure/inference/colibri-status.js";

const dirs: string[] = [];
let server: Server | undefined;
const token = "c".repeat(64);

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-colibri-"));
  dirs.push(dir);
  return dir;
}

async function launch(dataDir: string) {
  server = createDesktopServer(token, { dataDir });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
  const origin = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  const root = `${origin}/${token}/api`;
  const request = (route: string, method = "GET", body?: unknown) =>
    fetch(`${root}${route}`, method === "GET" ? {} : {
      method,
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return { request };
}

describe("colibri local engine", () => {
  it("defaults localEngine to llama on GET /config", async () => {
    const { request } = await launch(tempDir());
    const config = await (await request("/config")).json() as { localEngine: string };
    expect(config.localEngine).toBe("llama");
  });

  it("persists a switch to colibri via POST /config", async () => {
    const dataDir = tempDir();
    const { request } = await launch(dataDir);
    const saved = await request("/config", "POST", { localEngine: "colibri" });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ localEngine: "colibri" });
    expect(await (await request("/config")).json()).toMatchObject({ localEngine: "colibri" });
    const disk = JSON.parse(fs.readFileSync(path.join(dataDir, "desktop-config.json"), "utf8")) as { localEngine: string };
    expect(disk.localEngine).toBe("colibri");
  });

  it("rejects an invalid localEngine", async () => {
    const { request } = await launch(tempDir());
    expect((await request("/config", "POST", { localEngine: "ollama" })).status).toBe(400);
    expect(isLocalEngineId("ollama")).toBe(false);
  });

  it("exposes localEngine + colibri status on GET /inference", async () => {
    const { request } = await launch(tempDir());
    await request("/config", "POST", { localEngine: "colibri" });
    const snap = await (await request("/inference")).json() as {
      localEngine: string;
      engine: { missing: boolean };
      colibri: {
        available: boolean;
        runtimeMissing?: string[];
        message?: string;
        plan?: { fit: string; tierMode?: string; hardware?: { ramGb?: number } };
      };
    };
    expect(snap.localEngine).toBe("colibri");
    expect(snap.engine).toMatchObject({ missing: expect.any(Boolean) });
    expect(snap.colibri.available).toBe(false);
    expect(snap.colibri.runtimeMissing?.length).toBeGreaterThan(0);
    expect(snap.colibri.message).toMatch(/Colibri|Laufzeit|fehlt/i);
    expect(snap.colibri.plan?.fit).toMatch(/unknown|tiered|fits|streaming|too-large/);
    expect(snap.colibri.plan?.tierMode).toBeTruthy();
  });

  it("reports missing colibri.exe when scripts are present (Windows path)", () => {
    const root = findColibriRoot();
    expect(root).toBeTruthy();
    expect(fs.existsSync(path.join(root!, "setup_hw.py"))).toBe(true);
    expect(fs.existsSync(path.join(root!, "model_fit.py"))).toBe(true);
    const status = probeColibriStatus({ roots: root ? [root] : [], platform: "win32", arch: "x64" });
    expect(status.available).toBe(false);
    expect(status.runtimeMissing).toEqual(expect.arrayContaining(["colibri.exe"]));
    expect(missingEngineLabel("win32")).toBe("colibri.exe");
  });

  it("maps tierMode to coarse fit badges", () => {
    expect(tierModeToFit("gpu")).toBe("fits");
    expect(tierModeToFit("hybrid")).toBe("tiered");
    expect(tierModeToFit("ram")).toBe("tiered");
    expect(tierModeToFit("ssd")).toBe("streaming");
    expect(tierModeToFit("unavailable")).toBe("too-large");
    expect(tierModeToFit("unknown")).toBe("unknown");
  });

  it("resolves packaged Windows runtime under resources/colibri", () => {
    const fake = tempDir();
    const resourcesPath = path.join(fake, "resources");
    const colibri = path.join(resourcesPath, "colibri");
    const win = path.join(colibri, "win32-x64");
    fs.mkdirSync(win, { recursive: true });
    fs.writeFileSync(path.join(colibri, "openai_server.py"), "# stub\n");
    fs.writeFileSync(path.join(colibri, "resource_plan.py"), "# stub\n");
    fs.writeFileSync(path.join(colibri, "setup_hw.py"), "# stub\n");
    // MZ header + padding to pass PE size check
    const pe = Buffer.alloc(8192, 0);
    pe[0] = 0x4d; pe[1] = 0x5a;
    fs.writeFileSync(path.join(win, "colibri.exe"), pe);
    expect(resolveColibriEngineBinary(colibri, "win32", "x64")).toBe(path.join(win, "colibri.exe"));
    const roots = colibriResourceRoots({ isPackaged: true, resourcesPath, appRoot: path.join(fake, "app.asar") });
    expect(roots).toEqual([path.resolve(colibri)]);
    expect(isPackagedRuntime({ NOVA_IS_PACKAGED: "1" })).toBe(true);
  });

  it("uses NOVA_RESOURCES_PATH when packaged (backend fork has no Electron APIs)", () => {
    const fake = tempDir();
    const resourcesPath = path.join(fake, "install", "resources");
    const colibri = path.join(resourcesPath, "colibri");
    fs.mkdirSync(colibri, { recursive: true });
    for (const name of ["openai_server.py", "resource_plan.py", "setup_hw.py", "model_fit.py"]) {
      fs.writeFileSync(path.join(colibri, name), "# stub\n");
    }
    const status = probeColibriStatus({
      env: { ...process.env, NOVA_IS_PACKAGED: "1", NOVA_RESOURCES_PATH: resourcesPath, PATH: "" },
      platform: "win32",
      arch: "x64",
    });
    // Scripts found; binary still missing → available false with colibri.exe listed.
    expect(status.runtimeMissing).toEqual(expect.arrayContaining(["colibri.exe"]));
    expect(status.message).not.toMatch(/Installationsdateien fehlen/i);
    expect(status.message).toMatch(/resources[/\\]colibri/i);
    expect(status.message).toMatch(/llama\.cpp|llama-server/i);
  });

  it("resolves only process.resourcesPath/colibri when app.isPackaged", () => {
    const fake = tempDir();
    const resourcesPath = path.join(fake, "Program Files", "Nova", "resources");
    const packaged = path.join(resourcesPath, "colibri");
    const decoy = path.join(fake, "resources", "colibri");
    fs.mkdirSync(packaged, { recursive: true });
    fs.mkdirSync(decoy, { recursive: true });
    for (const name of ["openai_server.py", "resource_plan.py"]) {
      fs.writeFileSync(path.join(packaged, name), "# packaged\n");
      fs.writeFileSync(path.join(decoy, name), "# decoy\n");
    }
    const roots = colibriResourceRoots({
      isPackaged: true,
      resourcesPath,
      appRoot: path.join(fake, "app.asar"),
      env: { NOVA_IS_PACKAGED: "1", NOVA_RESOURCES_PATH: resourcesPath },
    });
    expect(roots).toEqual([path.resolve(packaged)]);
    expect(findColibriRoot(roots)).toBe(path.resolve(packaged));
  });

  it("reports clear missing-files message when packaged resourcesPath is empty", () => {
    const status = probeColibriStatus({
      env: { NOVA_IS_PACKAGED: "1", NOVA_RESOURCES_PATH: "", PATH: "" },
      isPackaged: true,
      resourcesPath: "",
      platform: "win32",
      arch: "x64",
      roots: [],
    });
    expect(status.available).toBe(false);
    expect(status.runtimeMissing).toEqual(expect.arrayContaining(["openai_server.py", "resource_plan.py", "setup_hw.py"]));
    expect(status.message).toMatch(/fehlen|gesucht/i);
  });

  it("prefers colibri.exe over legacy glm.exe", () => {
    const fake = tempDir();
    const win = path.join(fake, "win32-x64");
    fs.mkdirSync(win, { recursive: true });
    const pe = Buffer.alloc(8192, 0);
    pe[0] = 0x4d; pe[1] = 0x5a;
    fs.writeFileSync(path.join(win, "glm.exe"), pe);
    fs.writeFileSync(path.join(win, "colibri.exe"), pe);
    expect(resolveColibriEngineBinary(fake, "win32", "x64")).toBe(path.join(win, "colibri.exe"));
  });

  it("runs setup_hw path when Python is available", () => {
    const root = findColibriRoot();
    if (!root) return;
    const status = probeColibriStatus({ roots: [root], platform: process.platform, arch: process.arch });
    expect(status.plan).toBeTruthy();
    expect(status.plan?.tierMode).toBeTruthy();
    // Without a safetensors model dir, fit stays unknown but hardware may be filled.
    if (status.plan?.hardware?.ramGb != null) {
      expect(status.plan.hardware.ramGb).toBeGreaterThan(0);
    }
  });
});
