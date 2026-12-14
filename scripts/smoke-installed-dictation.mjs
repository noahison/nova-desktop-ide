#!/usr/bin/env node
/**
 * End-to-end smoke test of the PACKAGED dictation path (Windows).
 *
 * Starts the real NovaDesktopIDE-hybrid.exe from a win-unpacked or installed folder, with a fake
 * microphone that replays scripts/fixtures/dictation-de.wav, and checks through the DevTools protocol:
 *   1. the backend reports local Whisper as ready (bundled whisper-cli + model resolved from resources),
 *   2. POST /dictation/transcribe returns German text well inside the backend limit,
 *   3. the renderer can open the (fake) microphone within a bounded time,
 *   4. no Content-Security-Policy violation is logged (fonts/styles are bundled),
 *   5. with --hotkey: a real Ctrl+Space hold reaches the backend
 *      (needs an interactive desktop; it presses keys globally).
 *
 * Usage: node scripts/smoke-installed-dictation.mjs <folder with NovaDesktopIDE-hybrid.exe> [--hotkey]
 * Close any running NOVA first (single-instance lock). Exit 0 only when every check passes.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const withHotkey = args.includes("--hotkey");
const folder = path.resolve(args.find((arg) => !arg.startsWith("--")) ?? "release-final/win-unpacked");
const exe = path.join(folder, "NovaDesktopIDE-hybrid.exe");
const fixture = path.join(here, "fixtures", "dictation-de.wav");
const port = 9400 + Math.floor(Math.random() * 400);
const results = [];

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`[smoke-installed-dictation] ${ok ? "PASS" : "FAIL"} ${name}${detail ? ` - ${detail}` : ""}`);
}

if (process.platform !== "win32") { console.error("Windows only."); process.exit(2); }
if (!fs.existsSync(exe)) { console.error(`Missing ${exe}`); process.exit(2); }
const whisperDir = path.join(folder, "resources", "models", "whisper");
check("bundled whisper-cli.exe present", fs.existsSync(path.join(whisperDir, "whisper-cli.exe")), whisperDir);
check("bundled whisper model present", fs.existsSync(whisperDir) && fs.readdirSync(whisperDir).some((name) => /^ggml-.*\.bin$/.test(name)));
const pcmBase64 = fs.readFileSync(fixture).subarray(44).toString("base64");

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(exe, [`--remote-debugging-port=${port}`, "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${fixture}`], { env, stdio: "ignore" });
const stop = () => { try { spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* already gone */ } };
process.on("exit", stop);

async function pageTarget() {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = list.find((entry) => entry.type === "page" && /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{64}\/$/.test(entry.url));
      if (page) return page;
    } catch { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return null;
}

const page = await pageTarget();
check("installed app opened its backend window", page, page?.url.replace(/[0-9a-f]{64}/, "<token>") ?? "no DevTools page (is another NOVA instance running?)");
if (!page) { stop(); process.exit(1); }

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
let nextId = 0;
const pending = new Map();
const logs = [];
const requests = [];
ws.addEventListener("message", (message) => {
  const data = JSON.parse(message.data);
  if (data.id && pending.has(data.id)) { pending.get(data.id)(data); pending.delete(data.id); return; }
  if (data.method === "Log.entryAdded") logs.push(data.params.entry);
  if (data.method === "Network.requestWillBeSent") requests.push({ url: data.params.request.url, method: data.params.request.method });
});
const send = (method, params = {}) => new Promise((resolve) => { const id = ++nextId; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expression) => {
  const reply = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (reply.result?.exceptionDetails) throw new Error(JSON.stringify(reply.result.exceptionDetails).slice(0, 300));
  return reply.result?.result?.value;
};
await send("Log.enable");
await send("Network.enable");
await send("Page.reload");
await new Promise((resolve) => setTimeout(resolve, 4000));

try {
  const api = "location.pathname.replace(/\\/?$/, '/') + 'api'";
  const status = await evaluate(`(async () => (await fetch(${api} + '/dictation')).json())()`);
  check("backend reports local Whisper ready", status?.local?.ready === true, status?.local?.reason ?? JSON.stringify(status));

  const started = Date.now();
  const transcribe = await evaluate(`(async () => { const r = await fetch(${api} + '/dictation/transcribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ audioBase64: '${pcmBase64}', sampleRate: 16000 }) }); return { status: r.status, body: await r.json() }; })()`);
  const elapsed = Date.now() - started;
  check("POST /dictation/transcribe returns German text", transcribe?.status === 200 && /nova|diktat/i.test(transcribe?.body?.text ?? ""), `${elapsed} ms: ${JSON.stringify(transcribe?.body)}`);
  check("transcription finishes well inside the 15 s backend limit", elapsed < 10_000, `${elapsed} ms`);

  const mic = await evaluate(`(async () => { const t0 = performance.now(); try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); const live = s.getAudioTracks().some((t) => t.readyState === 'live'); s.getTracks().forEach((t) => t.stop()); return { live, ms: Math.round(performance.now() - t0) }; } catch (e) { return { error: String(e) }; } })()`);
  check("renderer opens the microphone within 6 s", mic?.live === true && mic.ms < 6000, JSON.stringify(mic));

  if (withHotkey) {
    const before = requests.length;
    const script = [
      "Add-Type -Namespace W -Name K -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void keybd_event(byte b, byte s, uint f, UIntPtr e);'",
      "[W.K]::keybd_event(0x11,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 80",
      "[W.K]::keybd_event(0x20,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 2500",
      "[W.K]::keybd_event(0x20,0,2,[UIntPtr]::Zero); [W.K]::keybd_event(0x11,0,2,[UIntPtr]::Zero)",
    ].join("; ");
    spawnSync("powershell", ["-NoProfile", "-Command", script], { stdio: "ignore" });
    await new Promise((resolve) => setTimeout(resolve, 8000));
    const posted = requests.slice(before).some((request) => request.method === "POST" && request.url.endsWith("/api/dictation/transcribe"));
    check("Ctrl+Space hold reaches /dictation/transcribe", posted);
  }

  const violations = logs.filter((entry) => /Content Security Policy/i.test(entry.text ?? ""));
  check("no Content-Security-Policy violation in the renderer", violations.length === 0, violations.map((entry) => entry.text.slice(0, 120)).join(" | "));
} catch (error) {
  check("smoke run completed", false, String(error));
}

ws.close();
stop();
const failed = results.filter((entry) => !entry.ok);
console.log(JSON.stringify({ folder, passed: results.length - failed.length, failed: failed.length }));
process.exit(failed.length ? 1 : 0);
