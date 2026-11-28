/** Local, deterministic skill suggestions. Add an entry to extend the catalog. */

export const MAX_SKILL_SUGGESTIONS = 4;

export type SkillKind = "command" | "routine" | "skill";

export type SkillDefinition = {
  id: string;
  kind: SkillKind;
  keywords: string[];
  extensions?: string[];
  names?: string[];
  suffixes?: string[];
  starter?: boolean;
};

export type SkillSuggestion = { id: string; kind: SkillKind };

export const BUILTIN_SKILLS: readonly SkillDefinition[] = [
  { id: "explain", kind: "skill", starter: true, keywords: ["erklär", "erkläre", "erklären", "erklaer", "explain", "wie funktioniert", "what does", "how does"] },
  { id: "refactor", kind: "skill", keywords: ["refactor", "refactoring", "umbau", "aufräumen", "aufraeumen", "cleanup", "vereinfachen", "simplify"], extensions: [".ts", ".tsx", ".js", ".jsx", ".py", ".go", ".rs"] },
  { id: "tests", kind: "command", keywords: ["test", "tests", "vitest", "jest", "pytest", "unit test", "testdaten"], names: ["package.json", "vitest.config.ts", "pytest.ini"], suffixes: [".test.ts", ".test.tsx", ".spec.ts", ".spec.tsx"] },
  { id: "review", kind: "skill", keywords: ["review", "code review", "code-review", "fehler suchen"], extensions: [".ts", ".tsx", ".js", ".jsx", ".py", ".go", ".rs"] },
  { id: "git", kind: "command", starter: true, keywords: ["git", "commit", "branch", "merge", "pull request", "git status", "git diff"] },
  { id: "commit", kind: "command", keywords: ["commit", "commit message", "commit-nachricht", "changelog"] },
  { id: "docs", kind: "skill", starter: true, keywords: ["doku", "dokumentation", "documentation", "readme", "document"], names: ["readme.md", "contributing.md"], extensions: [".md"] },
  { id: "workflow", kind: "routine", starter: true, keywords: ["workflow", "routine", "automatisiere", "automatisieren", "automatisierung", "automation", "täglich", "taeglich", "jeden tag", "schedule", "zeitplan"] },
];

function isWord(char: string | undefined): boolean {
  return !!char && /[\p{L}\p{N}_]/u.test(char);
}

function hits(text: string, keyword: string): boolean {
  const hay = text.toLowerCase();
  const needle = keyword.trim().toLowerCase();
  if (needle.length < 3) return false;
  let from = 0;
  while (from <= hay.length - needle.length) {
    const at = hay.indexOf(needle, from);
    if (at < 0) return false;
    const after = at + needle.length;
    if (!isWord(hay[at - 1]) && !isWord(hay[after])) return true;
    from = at + 1;
  }
  return false;
}

function contextOf(paths: string[]): { extensions: Set<string>; names: Set<string>; paths: string[] } {
  const extensions = new Set<string>();
  const names = new Set<string>();
  const safe: string[] = [];
  for (const raw of paths.slice(0, 300)) {
    if (typeof raw !== "string" || !raw || raw.length > 1024 || raw.includes("\0")) continue;
    const normalized = raw.replace(/\\/g, "/").toLowerCase();
    safe.push(normalized);
    const base = normalized.split("/").pop() ?? "";
    if (!base) continue;
    names.add(base);
    const dot = base.lastIndexOf(".");
    if (dot > 0) extensions.add(base.slice(dot));
  }
  return { extensions, names, paths: safe };
}

function matchesContext(skill: SkillDefinition, ctx: ReturnType<typeof contextOf>): boolean {
  if ((skill.extensions ?? []).some((ext) => ctx.extensions.has(ext.toLowerCase()))) return true;
  if ((skill.names ?? []).some((name) => ctx.names.has(name.toLowerCase()))) return true;
  return (skill.suffixes ?? []).some((suffix) => ctx.paths.some((file) => file.endsWith(suffix.toLowerCase())));
}

export function suggestSkills(input: { text?: string; paths?: string[] }, catalog: readonly SkillDefinition[] = BUILTIN_SKILLS): SkillSuggestion[] {
  const text = typeof input.text === "string" ? input.text.slice(0, 4000) : "";
  const blank = text.trim().length < 3;
  const ctx = contextOf(input.paths ?? []);
  const ranked = catalog.flatMap((skill, index) => {
    if (!/^[a-z0-9-]{1,40}$/.test(skill.id)) return [];
    const keyword = skill.keywords.some((keyword) => hits(text, keyword));
    const contextual = matchesContext(skill, ctx);
    let score = 0;
    if (keyword) score = 5 + (contextual ? 2 : 0);
    else if (blank && contextual) score = 3;
    else if (blank && skill.starter) score = 1;
    return score > 0 ? [{ id: skill.id, kind: skill.kind, score, index }] : [];
  });
  ranked.sort((a, b) => b.score - a.score || a.index - b.index);
  const seen = new Set<string>();
  const suggestions: SkillSuggestion[] = [];
  for (const item of ranked) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    suggestions.push({ id: item.id, kind: item.kind });
    if (suggestions.length >= MAX_SKILL_SUGGESTIONS) break;
  }
  return suggestions;
}
