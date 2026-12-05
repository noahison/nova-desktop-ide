import raw from "@/data/modelsCatalog.json";

export type CatalogFocus = "coding" | "reasoning" | "fast" | "general" | "power" | "vision";
export type CatalogFilter = "all" | "fit" | "coding" | "reasoning" | "fast";

export interface CatalogModel {
  id: string;
  name: string;
  vendor: string;
  paramsBillion: number;
  quant: string;
  ramGb: number;
  vramGb: number;
  fileGb: number;
  intelligence: number;
  focus: CatalogFocus;
  tags: CatalogFocus[];
  descriptionDe: string;
  descriptionEn: string;
  url: string;
  repo: string;
}

export interface CatalogMachine {
  ramBytes: number | null;
  vramBytes: number | null;
}

const GB = 1024 ** 3;
const FOCI = new Set<CatalogFocus>(["coding", "reasoning", "fast", "general", "power", "vision"]);
const ASSUMED_RAM = 16 * GB;

interface RawCatalogModel {
  id: string;
  name: string;
  vendor: string;
  paramsBillion: number;
  quant: string;
  ramGb: number;
  vramGb: number;
  fileGb: number;
  intelligence: number;
  focus: string;
  tags: string[];
  descriptionDe: string;
  descriptionEn: string;
  url: string;
  repo: string;
}

function isFocus(value: string): value is CatalogFocus {
  return FOCI.has(value as CatalogFocus);
}

function load(value: unknown): CatalogModel[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const row = entry as RawCatalogModel;
    if (typeof row.id !== "string" || typeof row.name !== "string" || typeof row.url !== "string") return [];
    const tags = Array.isArray(row.tags) ? row.tags.filter(isFocus) : [];
    return [{
      id: row.id,
      name: row.name,
      vendor: row.vendor,
      paramsBillion: row.paramsBillion,
      quant: row.quant,
      ramGb: row.ramGb,
      vramGb: row.vramGb,
      fileGb: row.fileGb,
      intelligence: row.intelligence,
      focus: isFocus(row.focus) ? row.focus : tags[0] ?? "general",
      tags: tags.length ? tags : [isFocus(row.focus) ? row.focus : "general"],
      descriptionDe: row.descriptionDe,
      descriptionEn: row.descriptionEn,
      url: row.url,
      repo: row.repo,
    }];
  });
}

export const MODEL_CATALOG: readonly CatalogModel[] = load(raw);

const BY_ID = new Map(MODEL_CATALOG.map((model) => [model.id, model]));

export function findCatalog(id: string): CatalogModel | undefined {
  return BY_ID.get(id);
}

export function catalogDescription(id: string, language: string): string | null {
  const item = findCatalog(id);
  if (!item) return null;
  return language.toLowerCase().startsWith("de") ? item.descriptionDe : item.descriptionEn;
}

export function catalogFileBytes(model: CatalogModel): number {
  return Math.round(model.fileGb * GB);
}

export function modelFits(model: CatalogModel, machine: CatalogMachine): boolean {
  const ramBudget = machine.ramBytes && machine.ramBytes > 0 ? machine.ramBytes : ASSUMED_RAM;
  const vramBudget = machine.vramBytes && machine.vramBytes > 0 ? machine.vramBytes : 0;
  if (vramBudget >= model.vramGb * GB) return true;
  return ramBudget >= model.ramGb * GB;
}

export function quickPicks(machine: CatalogMachine): CatalogModel[] {
  const fitting = MODEL_CATALOG.filter((model) => modelFits(model, machine));
  const pool = fitting.length > 0 ? fitting : MODEL_CATALOG.filter((model) => model.ramGb <= 8);
  const byScore = [...pool].sort((a, b) => b.intelligence - a.intelligence || a.ramGb - b.ramGb);
  const chosen: CatalogModel[] = [];
  for (const focus of ["fast", "coding", "reasoning", "general"] as const) {
    const hit = byScore.find((model) => model.focus === focus || model.tags.includes(focus));
    if (hit && !chosen.some((item) => item.id === hit.id)) chosen.push(hit);
  }
  for (const model of byScore) {
    if (chosen.length >= 6) break;
    if (!chosen.some((item) => item.id === model.id)) chosen.push(model);
  }
  return chosen.slice(0, 6);
}

export function filterCatalog(query: string, filter: CatalogFilter, machine: CatalogMachine): CatalogModel[] {
  const needle = query.trim().toLowerCase();
  return MODEL_CATALOG.filter((model) => {
    if (filter === "fit" && !modelFits(model, machine)) return false;
    if (filter !== "all" && filter !== "fit" && model.focus !== filter && !model.tags.includes(filter)) return false;
    if (!needle) return true;
    const hay = [model.name, model.vendor, model.repo, model.quant, model.descriptionDe, model.descriptionEn, model.focus, ...model.tags].join(" ").toLowerCase();
    return hay.includes(needle);
  });
}
