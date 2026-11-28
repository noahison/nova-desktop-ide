import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createDesktopServer } from "../desktop-server.js";
import { BUILTIN_SKILLS, suggestSkills, type SkillDefinition } from "../skills/suggestions.js";

describe("suggestSkills", () => {
  it("offers a short starter list when nothing about the project is known", () => {
    expect(suggestSkills({ text: "  " }).map((item) => item.id)).toEqual(["explain", "git", "docs", "workflow"]);
  });

  it("prefers the open project over generic starters", () => {
    expect(suggestSkills({ text: "", paths: ["src/app.ts", "package.json", "README.md"] }).map((item) => item.id)).toEqual(["refactor", "tests", "review", "docs"]);
  });

  it("follows the request and hides unrelated starters", () => {
    expect(suggestSkills({ text: "Bitte ein Refactoring vorschlagen", paths: ["src/app.ts"] })).toEqual([{ id: "refactor", kind: "skill" }]);
    expect(suggestSkills({ text: "commit message" }).map((item) => item.id)).toEqual(["git", "commit"]);
    expect(suggestSkills({ text: "Entwirf eine tägliche Routine" })).toEqual([{ id: "workflow", kind: "routine" }]);
  });

  it("does not match a keyword hidden inside another word", () => {
    expect(suggestSkills({ text: "digital contest latest" })).toEqual([]);
  });

  it("accepts an added catalog entry without replacing the built-in list", () => {
    const extra: SkillDefinition = { id: "notes", kind: "skill", keywords: ["notiz"] };
    expect(suggestSkills({ text: "eine Notiz" }, [...BUILTIN_SKILLS, extra])).toEqual([{ id: "notes", kind: "skill" }]);
    expect(BUILTIN_SKILLS.some((skill) => skill.id === "notes")).toBe(false);
  });
});

const dirs: string[] = [];
let server: Server | undefined;
const token = "e".repeat(64);
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

async function launch(dataDir: string) {
  server = createDesktopServer(token, { dataDir });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  const root = `${origin}/${token}/api`;
  function request(route: string, method = "GET", body?: unknown) {
    return fetch(root + route, method === "GET" ? {} : { method, headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  }
  return { origin, request };
}

describe("skill suggestion API", () => {
  it("reads the saved workspace and rejects an oversized query", async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "nova-suggestions-"));
    dirs.push(base);
    const dataDir = path.join(base, "data");
    const root = path.join(base, "project");
    fs.mkdirSync(dataDir);
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    fs.writeFileSync(path.join(root, "package.json"), "{}\n");
    fs.writeFileSync(path.join(root, "README.md"), "# Projekt\n");
    fs.writeFileSync(path.join(root, "src", "app.ts"), "export {}\n");
    const { request } = await launch(dataDir);
    expect((await (await request("/skills/suggestions")).json()).suggestions.map((item: { id: string }) => item.id)).toEqual(["explain", "git", "docs", "workflow"]);
    expect((await request("/code/workspace", "POST", { root, confirmed: true })).status).toBe(200);
    expect((await (await request("/skills/suggestions?text=")).json()).suggestions.map((item: { id: string }) => item.id)).toEqual(["refactor", "tests", "review", "docs"]);
    expect((await request(`/skills/suggestions?text=${"a".repeat(4001)}`)).status).toBe(400);
    fs.rmSync(root, { recursive: true, force: true });
    expect((await (await request("/skills/suggestions")).json()).suggestions.map((item: { id: string }) => item.id)).toEqual(["explain", "git", "docs", "workflow"]);
  });
});
