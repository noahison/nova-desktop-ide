import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const main = readFileSync(fileURLToPath(new URL("../../electron/main.ts", import.meta.url)), "utf8");
const guard = main.split("// BEGIN_STDIO_GUARD")[1]?.split("// END_STDIO_GUARD")[0];
if (!guard) throw new Error("Electron stdio guard is missing");
const javascript = ts.transpileModule(guard, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function run(body: string) {
  return spawnSync(process.execPath, ["-e", javascript + "\n" + body], { encoding: "utf8", timeout: 5000 });
}

describe("Electron stdio protection", () => {
  it("is installed before startup and safeStorage usage", () => {
    expect(main.indexOf("// BEGIN_STDIO_GUARD")).toBeLessThan(main.indexOf("let backend"));
    expect(main.indexOf("// BEGIN_STDIO_GUARD")).toBeLessThan(main.indexOf("safeStorage.isEncryptionAvailable"));
  });
  it("absorbs EPIPE events from both output streams", () => {
    const child = run(`for (const s of [process.stdout, process.stderr]) s.emit('error', Object.assign(new Error('pipe'), {code:'EPIPE'})); console.log('alive');`);
    expect(child.status).toBe(0); expect(child.stdout).toContain("alive");
  });
  it("survives a synchronous EPIPE write thrown through console.log", () => {
    const child = run(`const original=process.stdout.write.bind(process.stdout); let first=true; process.stdout.write=function(...args){ if(first){ first=false; throw Object.assign(new Error('broken pipe'), {code:'EPIPE',syscall:'write'}); } return original(...args); }; setImmediate(()=>console.log('lost')); setTimeout(()=>console.log('alive'),30);`);
    expect(child.status).toBe(0); expect(child.stdout).toContain("alive");
  });
  it("does not swallow other stream errors", () => {
    const child = run(`process.stderr.emit('error', Object.assign(new Error('disk failure'), {code:'EIO',syscall:'write'}));`);
    expect(child.status).not.toBe(0);
  });
  it("does not swallow an EPIPE unrelated to writing", () => {
    const child = run(`throw Object.assign(new Error('not a write'), {code:'EPIPE',syscall:'connect'});`);
    expect(child.status).not.toBe(0);
  });
  it("does not swallow other uncaught exceptions", () => {
    const child = run(`throw new Error('unexpected failure');`);
    expect(child.status).not.toBe(0);
  });
});
