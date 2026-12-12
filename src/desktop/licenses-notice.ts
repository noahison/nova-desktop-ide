import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface LicensePackageRef {
  name: string;
  version: string;
  license: string;
  source: string;
}

export interface LicenseNotice {
  product: "NOVA Desktop IDE";
  appLicense: "MIT";
  generated: string | null;
  inventoryAvailable: boolean;
  inventoryFile: "THIRD_PARTY_LICENSES.txt";
  counts: Record<string, number>;
  copyleft: LicensePackageRef[];
  /** Copyleft id is present, and a permissive alternative is too. The app uses the permissive side. */
  dual: LicensePackageRef[];
  unknown: LicensePackageRef[];
  bundled: { name: string; license: string }[];
}

const EMPTY: LicenseNotice = {
  product: "NOVA Desktop IDE",
  appLicense: "MIT",
  generated: null,
  inventoryAvailable: false,
  inventoryFile: "THIRD_PARTY_LICENSES.txt",
  counts: {},
  copyleft: [],
  dual: [],
  unknown: [],
  bundled: [],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function refs(value: unknown): LicensePackageRef[] {
  if (!Array.isArray(value)) return [];
  const out: LicensePackageRef[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.name !== "string") continue;
    out.push({
      name: entry.name,
      version: typeof entry.version === "string" ? entry.version : "",
      license: typeof entry.license === "string" ? entry.license : "UNKNOWN",
      source: typeof entry.source === "string" ? entry.source : "",
    });
  }
  return out;
}

export function parseLicenseNotice(raw: unknown): LicenseNotice | null {
  if (!isRecord(raw) || raw.product !== "NOVA Desktop IDE") return null;
  const counts: Record<string, number> = {};
  if (isRecord(raw.counts)) {
    for (const [key, value] of Object.entries(raw.counts)) {
      if (typeof value === "number" && Number.isFinite(value)) counts[key] = value;
    }
  }
  const bundled: { name: string; license: string }[] = [];
  if (Array.isArray(raw.bundled)) {
    for (const entry of raw.bundled) {
      if (!isRecord(entry) || typeof entry.name !== "string") continue;
      bundled.push({ name: entry.name, license: typeof entry.license === "string" ? entry.license : "UNKNOWN" });
    }
  }
  return {
    product: "NOVA Desktop IDE",
    appLicense: "MIT",
    generated: typeof raw.generated === "string" ? raw.generated : null,
    inventoryAvailable: true,
    inventoryFile: "THIRD_PARTY_LICENSES.txt",
    counts,
    copyleft: refs(raw.copyleft),
    dual: refs(raw.dual),
    unknown: refs(raw.unknown),
    bundled,
  };
}

export function licenseNoticeCandidates(env: NodeJS.ProcessEnv = process.env, moduleDir = path.dirname(fileURLToPath(import.meta.url))): string[] {
  const candidates = [
    env.NOVA_APP_ROOT ? path.join(env.NOVA_APP_ROOT, "THIRD_PARTY_LICENSES.json") : "",
    path.resolve(moduleDir, "..", "..", "THIRD_PARTY_LICENSES.json"),
    env.NOVA_RESOURCES_PATH ? path.join(env.NOVA_RESOURCES_PATH, "licenses", "THIRD_PARTY_LICENSES.json") : "",
  ];
  return candidates.filter((file) => file.length > 0);
}

export function loadLicenseNotice(env: NodeJS.ProcessEnv = process.env, moduleDir?: string): LicenseNotice {
  for (const file of licenseNoticeCandidates(env, moduleDir)) {
    try {
      const parsed = parseLicenseNotice(JSON.parse(fs.readFileSync(file, "utf8")));
      if (parsed) return parsed;
    } catch { /* try the next location */ }
  }
  return EMPTY;
}
