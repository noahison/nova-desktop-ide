import { describe, expect, it } from "vitest";
import { stripTrailingSourcesBlock } from "../desktop/answer-sanitize.js";

describe("stripTrailingSourcesBlock", () => {
  it("removes a German Quellen appendix while keeping the body", () => {
    const raw = [
      "Empfehlung: Audio-Technica AT-LP60X.",
      "",
      "## Quellen",
      "- [CHIP](https://www.chip.de/a)",
      "- https://hifi.de/b",
    ].join("\n");
    expect(stripTrailingSourcesBlock(raw)).toBe("Empfehlung: Audio-Technica AT-LP60X.");
  });

  it("removes Sources headings without touching mid-text mentions", () => {
    const raw = "Siehe die Quellen im UI.\n\nSources:\n1. https://example.com/x";
    expect(stripTrailingSourcesBlock(raw)).toBe("Siehe die Quellen im UI.");
  });

  it("leaves answers without a trailing source list alone", () => {
    expect(stripTrailingSourcesBlock("Nur Text.")).toBe("Nur Text.");
  });
});
