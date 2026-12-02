/**
 * Local data directory and API key lookup.
 * Inference uses an API key (OpenRouter, OpenAI, or a compatible endpoint).
 */

import { randomBytes } from "node:crypto";
import fs from "fs";
import os from "node:os";
import path from "path";

const AUTOMATON_DIR = process.env.AUTOMATON_USER_DATA_DIR
  ? path.resolve(process.env.AUTOMATON_USER_DATA_DIR)
  : path.join(os.homedir(), ".automaton");

export function getAutomatonDir(): string {
  return AUTOMATON_DIR;
}

/**
 * Stable local agent id (0x + 40 hex). This is not a private key.
 */
export function getOrCreateLocalAgentId(): { address: string; isNew: boolean } {
  if (!fs.existsSync(AUTOMATON_DIR)) {
    fs.mkdirSync(AUTOMATON_DIR, { recursive: true, mode: 0o700 });
  }
  const idPath = path.join(AUTOMATON_DIR, "agent-id");
  if (fs.existsSync(idPath)) {
    const address = fs.readFileSync(idPath, "utf-8").trim();
    if (/^0x[a-fA-F0-9]{40}$/.test(address)) {
      return { address, isNew: false };
    }
  }
  const address = `0x${randomBytes(20).toString("hex")}`;
  fs.writeFileSync(idPath, address, { mode: 0o600 });
  return { address, isNew: true };
}

/**
 * Load an API key from ~/.automaton/config.json when present.
 */
export function loadApiKeyFromConfig(): string | null {
  const configPath = path.join(AUTOMATON_DIR, "config.json");
  if (!fs.existsSync(configPath)) return null;
  try {
    const config = JSON.parse(fs.readFileSync(configPath, "utf-8"));
    return typeof config.apiKey === "string" && config.apiKey.length > 0
      ? config.apiKey
      : null;
  } catch {
    return null;
  }
}
