import fs from "node:fs";
import path from "node:path";
import { LEGACY_PRODUCT_NAME, PRODUCT_NAME } from "./product.js";

const STATE_FILES = ["state.db", "desktop-config.json", "inference-runtime.json"];

export interface UserDataProbe {
  exists(file: string): boolean;
  /** Milliseconds since epoch, or null when the path is missing. */
  mtime(file: string): number | null;
}

export interface UserDataChoice {
  dir: string;
  /** True when Electron's default folder for the new name must be overridden. */
  explicit: boolean;
  reason: "legacy-kept" | "current" | "fresh" | "newer-of-both";
}

export function userDataCandidates(appData: string): { legacy: string; current: string } {
  return {
    legacy: path.join(appData, LEGACY_PRODUCT_NAME),
    current: path.join(appData, PRODUCT_NAME),
  };
}

function stateStamp(dir: string, probe: UserDataProbe): number | null {
  let newest: number | null = null;
  for (const name of STATE_FILES) {
    const stamp = probe.mtime(path.join(dir, name));
    if (stamp === null) continue;
    newest = newest === null ? stamp : Math.max(newest, stamp);
  }
  if (newest !== null) return newest;
  const models = path.join(dir, "models");
  if (probe.exists(models)) return probe.mtime(models) ?? 0;
  return null;
}

/**
 * Picks the directory that already holds SQLite, desktop config, or local models.
 * A fresh install uses the new product folder. An older profile is kept in place
 * instead of starting an empty directory under the new name. Nothing is deleted.
 */
export function chooseUserDataDir(appData: string, probe: UserDataProbe): UserDataChoice {
  const { legacy, current } = userDataCandidates(appData);
  const legacyState = stateStamp(legacy, probe);
  const currentState = stateStamp(current, probe);
  if (legacyState !== null && currentState === null) return { dir: legacy, explicit: true, reason: "legacy-kept" };
  if (legacyState !== null && currentState !== null) {
    return legacyState >= currentState
      ? { dir: legacy, explicit: true, reason: "newer-of-both" }
      : { dir: current, explicit: false, reason: "newer-of-both" };
  }
  if (currentState !== null) return { dir: current, explicit: false, reason: "current" };
  if (probe.exists(legacy) && !probe.exists(current)) return { dir: legacy, explicit: true, reason: "legacy-kept" };
  return { dir: current, explicit: false, reason: "fresh" };
}

export function fsUserDataProbe(): UserDataProbe {
  return {
    exists(file: string): boolean {
      try { return fs.existsSync(file); } catch { return false; }
    },
    mtime(file: string): number | null {
      try { return fs.statSync(file).mtimeMs; } catch { return null; }
    },
  };
}
