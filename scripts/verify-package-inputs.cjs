"use strict";
// electron-builder `beforePack` hook: `files` globs match nothing silently, so a
// missing build output would ship an installer whose backend cannot start.
const fs = require("node:fs");
const path = require("node:path");

const REQUIRED = [
  "dist/desktop-backend.js",
  "dist/desktop-server.js",
  "desktop-dist/main.js",
  "desktop-dist/preload.cjs",
  "nova-frontend-hybrid/dist/index.html",
];

module.exports = async function verifyPackageInputs(context) {
  const root = context?.packager?.projectDir ?? path.resolve(__dirname, "..");
  const missing = REQUIRED.filter((relative) => !fs.existsSync(path.join(root, relative)));
  if (missing.length) {
    throw new Error(`Refusing to package: build outputs missing (${missing.join(", ")}). Run tsc -p tsconfig.json, build:electron and the frontend builds first.`);
  }
};
