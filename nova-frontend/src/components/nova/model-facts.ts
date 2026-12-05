import { findCatalog, type CatalogFocus } from "@/components/nova/models-catalog";

const GB = 1024 ** 3;

export type ModelFocus = CatalogFocus;
export type ModelFit = "ok" | "tight" | "over" | "unknown";

export interface ModelSource {
  id: string;
  label: string;
  bytes?: number | null;
  fits?: boolean | null;
}

export interface MachineMemory {
  ramBytes: number | null;
  vramBytes: number | null;
}

export interface ModelFacts {
  paramsBillion: number | null;
  quant: string | null;
  intelligence: number | null;
  focus: ModelFocus;
  aboutKey: string;
  memoryBytes: number | null;
  memoryKind: "vram" | "ram" | "cloud";
  fileBytes: number | null;
  fit: ModelFit;
}

interface KnownModel {
  params: number;
  quant: string;
  intelligence: number;
  focus: ModelFocus;
  vram: number;
  ram: number;
  fileBytes: number;
  aboutKey: string;
}

function knownFromCatalog(id: string): KnownModel | undefined {
  const item = findCatalog(id);
  if (!item) return undefined;
  return {
    params: item.paramsBillion,
    quant: item.quant,
    intelligence: item.intelligence,
    focus: item.focus,
    vram: item.vramGb * GB,
    ram: item.ramGb * GB,
    fileBytes: Math.round(item.fileGb * GB),
    aboutKey: "library.facts.about.generic",
  };
}

export function modelParams(label: string): number | null {
  if (/\be\s*4\s*b\b/i.test(label)) return 4;
  const match = label.match(/(\d+(?:\.\d+)?)\s*b\b/i);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 && value <= 1000 ? value : null;
}

export function modelQuant(label: string): string | null {
  const match = label.match(/(?:IQ\d+(?:_[A-Z0-9]+)*|Q\d+(?:_[A-Z0-9]+)*|F16|BF16)(?![A-Z0-9])/i);
  return match ? match[0].toUpperCase() : null;
}

function quantFactor(quant: string | null): number {
  const name = (quant ?? "Q4_K_M").toUpperCase();
  if (name.startsWith("Q2")) return 0.4;
  if (name.startsWith("Q3")) return 0.5;
  if (name.startsWith("Q4") || name.startsWith("IQ4")) return 0.7;
  if (name.startsWith("Q5") || name.startsWith("IQ")) return 0.8;
  if (name.startsWith("Q6")) return 0.9;
  if (name.startsWith("Q8")) return 1.15;
  if (name === "F16" || name === "BF16") return 2.1;
  return 0.75;
}

function intelligenceFromParams(params: number): number {
  if (params <= 1.5) return 46;
  if (params <= 4) return 66;
  if (params <= 8) return 76;
  if (params <= 14) return 82;
  if (params <= 34) return 88;
  return 93;
}

function focusFromLabel(label: string, params: number | null): ModelFocus {
  if (/coder|code/i.test(label)) return "coding";
  if (/deepseek|qwen\s*3|phi/i.test(label)) return "reasoning";
  if (params !== null && params >= 27) return "power";
  if (/bolt|mini|small/i.test(label) || (params !== null && params <= 3)) return "fast";
  return "general";
}

function fitFor(need: number | null, budget: number | null, reported: boolean | null | undefined): ModelFit {
  if (reported === false) return "over";
  if (need === null || budget === null || budget <= 0) return reported === true ? "ok" : "unknown";
  const ratio = need / budget;
  if (reported === true) return ratio <= 0.75 ? "ok" : "tight";
  if (ratio <= 0.72) return "ok";
  if (ratio <= 1) return "tight";
  return "over";
}

export function describeModel(model: ModelSource, machine: MachineMemory): ModelFacts {
  if (model.id === "__cloud__") {
    return {
      paramsBillion: null,
      quant: null,
      intelligence: null,
      focus: "general",
      aboutKey: "library.facts.about.cloud",
      memoryBytes: null,
      memoryKind: "cloud",
      fileBytes: null,
      fit: "ok",
    };
  }
  const known = knownFromCatalog(model.id);
  const params = known?.params ?? modelParams(model.label);
  const quant = known?.quant ?? modelQuant(model.label) ?? (params ? "Q4_K_M" : null);
  const vramNeed = known?.vram ?? (params ? params * quantFactor(quant) * GB + 0.3 * GB : null);
  const ramNeed = known?.ram ?? (vramNeed ? Math.max(vramNeed * 1.8, (params ?? 1) * 1.5 * GB) : null);
  const vram = machine.vramBytes && machine.vramBytes > 0 ? machine.vramBytes : null;
  const ram = machine.ramBytes && machine.ramBytes > 0 ? machine.ramBytes : null;
  const onGpu = vramNeed !== null && vram !== null && vram >= vramNeed;
  const memoryBytes = onGpu ? vramNeed : ramNeed ?? vramNeed;
  const budget = onGpu ? vram : ram;
  return {
    paramsBillion: params,
    quant,
    intelligence: known?.intelligence ?? (params ? intelligenceFromParams(params) : null),
    focus: known?.focus ?? focusFromLabel(model.label, params),
    aboutKey: known?.aboutKey ?? "library.facts.about.generic",
    memoryBytes,
    memoryKind: onGpu ? "vram" : "ram",
    fileBytes: typeof model.bytes === "number" && model.bytes > 0 ? model.bytes : known?.fileBytes ?? null,
    fit: fitFor(memoryBytes, budget, model.fits),
  };
}

export function formatGigabytes(bytes: number, language: string): string {
  const value = bytes / GB;
  const digits = value >= 10 ? 0 : 1;
  return value.toLocaleString(language.startsWith("de") ? "de-DE" : "en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}
