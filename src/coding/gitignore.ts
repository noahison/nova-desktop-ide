export interface IgnoreRule {
  negated: boolean;
  directoryOnly: boolean;
  pattern: RegExp;
}

export interface IgnoreScope {
  base: string;
  rules: IgnoreRule[];
}

/** A practical `.gitignore` subset: comments, directory suffixes, `*`, `?`, `**`, and negation. */
export function parseGitignore(text: string): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const negated = line.startsWith("!");
    let body = negated ? line.slice(1).trim() : line;
    if (!body || body.startsWith("#")) continue;
    const directoryOnly = body.endsWith("/");
    if (directoryOnly) body = body.slice(0, -1);
    const anchored = body.startsWith("/");
    if (anchored) body = body.slice(1);
    if (!body) continue;
    const containsSlash = body.includes("/");
    rules.push({ negated, directoryOnly, pattern: globToRegExp(body, anchored || containsSlash) });
  }
  return rules;
}

export function gitignoreMatches(relativePosix: string, isDirectory: boolean, scopes: readonly IgnoreScope[]): boolean {
  const parts = relativePosix.split("/").filter((part) => part.length > 0);
  if (parts.length === 0) return false;
  for (let index = 0; index < parts.length; index += 1) {
    const partial = parts.slice(0, index + 1).join("/");
    const directory = index < parts.length - 1 || isDirectory;
    if (matchScopes(partial, directory, scopes)) return true;
  }
  return false;
}

function matchScopes(relativePosix: string, isDirectory: boolean, scopes: readonly IgnoreScope[]): boolean {
  let ignored = false;
  for (const scope of scopes) {
    const local = scope.base.length === 0 ? relativePosix : relativePosix === scope.base ? "" : relativePosix.startsWith(`${scope.base}/`) ? relativePosix.slice(scope.base.length + 1) : null;
    if (!local) continue;
    for (const rule of scope.rules) {
      if (rule.directoryOnly && !isDirectory) continue;
      if (rule.pattern.test(local)) ignored = !rule.negated;
    }
  }
  return ignored;
}

function globToRegExp(pattern: string, anchored: boolean): RegExp {
  let body = "";
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index] ?? "";
    if (char === "*" && pattern[index + 1] === "*") {
      if (pattern[index + 2] === "/") {
        body += "(?:.*/)?";
        index += 2;
      } else {
        body += ".*";
        index += 1;
      }
      continue;
    }
    if (char === "*") { body += "[^/]*"; continue; }
    if (char === "?") { body += "[^/]"; continue; }
    body += /[\\^$+?.()|[\]{}]/.test(char) ? `\\${char}` : char;
  }
  const source = anchored ? `^${body}(?:/|$)` : `(?:^|/)${body}(?:/|$)`;
  return new RegExp(source);
}
