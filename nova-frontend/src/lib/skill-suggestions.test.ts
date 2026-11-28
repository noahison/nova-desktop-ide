import { describe, expect, it } from "vitest";
import { parseSkillSuggestions, suggestionsPath } from "./skill-suggestions";

describe("skill suggestion client", () => {
  it("keeps only compact, known suggestion records", () => {
    expect(parseSkillSuggestions({
      suggestions: [
        { id: "refactor", kind: "skill" },
        { id: "refactor", kind: "skill" },
        { id: "Nope", kind: "skill" },
        { id: "git", kind: "command" },
        { id: "workflow", kind: "routine" },
        { id: "docs", kind: "skill" },
        { id: "explain", kind: "skill" },
      ],
    }).map((item) => item.id)).toEqual(["refactor", "git", "workflow", "docs"]);
    expect(parseSkillSuggestions([])).toEqual([]);
    expect(parseSkillSuggestions(null)).toEqual([]);
  });

  it("encodes the request text into a local read URL", () => {
    expect(suggestionsPath("")).toBe("/skills/suggestions");
    const path = suggestionsPath("Refactor täglich");
    expect(path.startsWith("/skills/suggestions?")).toBe(true);
    expect(new URL(path, "http://127.0.0.1").searchParams.get("text")).toBe("Refactor täglich");
  });
});
