export type SkillSuggestion = { id: string; kind: "command" | "routine" | "skill" };

const KINDS = new Set<SkillSuggestion["kind"]>(["command", "routine", "skill"]);

export function suggestionsPath(text: string): string {
  const params = new URLSearchParams();
  const trimmed = text.slice(0, 4000);
  if (trimmed) params.set("text", trimmed);
  const query = params.toString();
  return query ? `/skills/suggestions?${query}` : "/skills/suggestions";
}

export function parseSkillSuggestions(value: unknown): SkillSuggestion[] {
  const list = value && typeof value === "object" && "suggestions" in value ? (value as { suggestions?: unknown }).suggestions : null;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const suggestions: SkillSuggestion[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const id = (item as { id?: unknown }).id;
    const kind = (item as { kind?: unknown }).kind;
    if (typeof id !== "string" || !/^[a-z0-9-]{1,40}$/.test(id) || typeof kind !== "string" || !KINDS.has(kind as SkillSuggestion["kind"]) || seen.has(id)) continue;
    seen.add(id);
    suggestions.push({ id, kind: kind as SkillSuggestion["kind"] });
    if (suggestions.length >= 4) break;
  }
  return suggestions;
}
