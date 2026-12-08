import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createDesktopServer } from "../desktop-server.js";
import { probeColibriStatus, findColibriRoot, isLocalEngineId } from "../infrastructure/inference/colibri-status.js";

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
      colibri: { available: boolean; runtimeMissing?: string[]; message?: string; plan?: { fit: string } };
    };
    expect(snap.localEngine).toBe("colibri");
    expect(snap.engine).toMatchObject({ missing: expect.any(Boolean) });
    expect(snap.colibri.available).toBe(false);
    expect(snap.colibri.runtimeMissing?.length).toBeGreaterThan(0);
    expect(snap.colibri.message).toMatch(/Colibri|Laufzeit|fehlt/i);
    expect(snap.colibri.plan?.fit).toBe("unknown");
  });

  it("reports missing glm when scripts are present", () => {
    const root = findColibriRoot();
    expect(root).toBeTruthy();
    const status = probeColibriStatus({ roots: root ? [root] : [], platform: "win32", arch: "x64" });
    expect(status.available).toBe(false);
    expect(status.runtimeMissing).toEqual(expect.arrayContaining(["glm.exe"]));
  });
});
