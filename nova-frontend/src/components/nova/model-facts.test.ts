import { describe, expect, it } from "vitest";
import { describeModel, formatGigabytes, modelParams, modelQuant } from "@/components/nova/model-facts";

const GB = 1024 ** 3;

describe("model facts", () => {
  it("reads size and quantization from a model name", () => {
    expect(modelParams("Llama 3.3 70B Q4_K_M")).toBe(70);
    expect(modelQuant("gemma-3-12b-it-Q4_K_M.gguf")).toBe("Q4_K_M");
    expect(modelParams("Nemotron-3.5-Bolt-E4B")).toBe(4);
  });

  it("rates the 7B model for a GPU and rejects it on a small PC", () => {
    const comfortable = describeModel(
      { id: "qwen2.5-7b-instruct", label: "Qwen2.5 7B Instruct Q4_K_M", bytes: 4_683_074_240, fits: true },
      { ramBytes: 32 * GB, vramBytes: 8 * GB },
    );
    expect(comfortable.focus).toBe("coding");
    expect(comfortable.intelligence).toBe(76);
    expect(comfortable.quant).toBe("Q4_K_M");
    expect(comfortable.memoryKind).toBe("vram");
    expect(formatGigabytes(comfortable.memoryBytes ?? 0, "de")).toBe("5,2");
    expect(comfortable.fit).toBe("ok");

    const small = describeModel(
      { id: "qwen2.5-7b-instruct", label: "Qwen2.5 7B Instruct Q4_K_M", fits: false },
      { ramBytes: 8 * GB, vramBytes: null },
    );
    expect(small.fit).toBe("over");
    expect(small.memoryKind).toBe("ram");
  });

  it("marks a near-limit model as tight and estimates an unknown GGUF", () => {
    const tight = describeModel(
      { id: "gemma-3-12b-it", label: "Gemma 3 12B Instruct Q4_K_M", fits: true },
      { ramBytes: 16 * GB, vramBytes: 8 * GB },
    );
    expect(tight.fit).toBe("tight");
    const guessed = describeModel(
      { id: "llama-custom", label: "Llama 3.3 8B Q5_K_M" },
      { ramBytes: 32 * GB, vramBytes: 12 * GB },
    );
    expect(guessed.paramsBillion).toBe(8);
    expect(guessed.quant).toBe("Q5_K_M");
    expect(guessed.focus).toBe("general");
    expect(guessed.fit).toBe("ok");
    expect(guessed.aboutKey).toBe("library.facts.about.generic");
  });
});
