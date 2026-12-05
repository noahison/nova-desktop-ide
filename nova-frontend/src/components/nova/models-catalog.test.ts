import { describe, expect, it } from "vitest";
import { filterCatalog, MODEL_CATALOG, modelFits, quickPicks } from "@/components/nova/models-catalog";
import { describeModel } from "@/components/nova/model-facts";

const GB = 1024 ** 3;

describe("embedded model catalog", () => {
  it("ships a large offline GGUF catalog with direct downloads", () => {
    expect(MODEL_CATALOG.length).toBeGreaterThanOrEqual(50);
    const ids = new Set(MODEL_CATALOG.map((model) => model.id));
    expect(ids.size).toBe(MODEL_CATALOG.length);
    expect(MODEL_CATALOG.every((model) => model.url.startsWith("https://huggingface.co/") && model.url.endsWith(".gguf"))).toBe(true);
    expect(MODEL_CATALOG.some((model) => model.name.includes("Llama 3.3"))).toBe(true);
    expect(MODEL_CATALOG.some((model) => model.name.includes("Gemma 4"))).toBe(true);
    expect(MODEL_CATALOG.some((model) => model.name.includes("Qwen3.6"))).toBe(true);
    expect(MODEL_CATALOG.some((model) => model.name.includes("Qwen3.8"))).toBe(true);
  });

  it("recommends models that fit the detected machine", () => {
    const laptop = { ramBytes: 16 * GB, vramBytes: null };
    const picks = quickPicks(laptop);
    expect(picks.length).toBeGreaterThan(0);
    expect(picks.length).toBeLessThanOrEqual(6);
    expect(picks.every((model) => modelFits(model, laptop))).toBe(true);
    expect(picks.some((model) => model.paramsBillion >= 70)).toBe(false);

    const workstation = { ramBytes: 64 * GB, vramBytes: 24 * GB };
    const strong = quickPicks(workstation);
    expect(strong.some((model) => model.paramsBillion >= 27)).toBe(true);
    expect(describeModel({ id: "qwen2.5-7b-instruct", label: "Qwen2.5 7B Instruct Q4_K_M" }, workstation).intelligence).toBe(76);
  });

  it("filters the catalog without a network call", () => {
    const machine = { ramBytes: 8 * GB, vramBytes: null };
    const coding = filterCatalog("", "coding", machine);
    expect(coding.length).toBeGreaterThan(3);
    expect(coding.every((model) => model.focus === "coding" || model.tags.includes("coding"))).toBe(true);
    const named = filterCatalog("gemma 4", "all", machine);
    expect(named.length).toBeGreaterThan(0);
    expect(named.every((model) => model.name.toLowerCase().includes("gemma 4") || model.descriptionEn.toLowerCase().includes("gemma 4"))).toBe(true);
    expect(filterCatalog("", "fit", machine).every((model) => modelFits(model, machine))).toBe(true);
    expect(filterCatalog("", "fit", machine).some((model) => model.paramsBillion >= 70)).toBe(false);
  });
});
