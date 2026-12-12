#!/usr/bin/env node
/** Cross-platform: NOVA_UI=hybrid electron desktop-dist/main.js [args…] */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const electronBin = require("electron");
process.env.NOVA_UI = process.env.NOVA_UI || "hybrid";

const child = spawn(electronBin, [path.join(root, "desktop-dist", "main.js"), ...process.argv.slice(2)], {
  cwd: root,
  stdio: "inherit",
  env: process.env,
});
child.on("exit", (code, signal) => {
  if (signal) process.exit(1);
  process.exit(code ?? 0);
});
