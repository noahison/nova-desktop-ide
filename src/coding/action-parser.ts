export class CodingAgentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CodingAgentError";
  }
}

export type DevScript = "test" | "typecheck" | "status" | "diff";

export type CodingAction =
  | { action: "read"; path: string }
  | { action: "list"; path: string }
  | { action: "edit"; path: string; content: string }
  | { action: "test"; script: DevScript }
  | { action: "test"; command: string }
  | { action: "commit"; message: string }
  | { action: "finish"; summary: string };

const SCRIPTS = new Set<DevScript>(["test", "typecheck", "status", "diff"]);
const ACTION_ALIASES: Record<string, CodingAction["action"] | "write"> = {
  read: "read",
  read_file: "read",
  cat: "read",
  list: "list",
  list_files: "list",
  list_dir: "list",
  ls: "list",
  edit: "edit",
  write: "edit",
  write_file: "edit",
  create: "edit",
  create_file: "edit",
  test: "test",
  run_command: "test",
  exec: "test",
  commit: "commit",
  finish: "finish",
  done: "finish",
};

/**
 * Parse one coding-agent reply. Accepts a bare JSON object, a fenced block,
 * surrounding prose, light JSON damage, and common tool-call wrappers.
 */
export function parseCodingAction(raw: string): CodingAction {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 1_200_000) {
    throw new CodingAgentError("Die Modellantwort ist ungültig.");
  }
  const candidates = collectJsonCandidates(raw);
  let lastError: Error | null = null;
  for (const candidate of candidates) {
    try {
      return actionFromUnknown(candidate);
    } catch (error) {
      lastError = error instanceof Error ? error : new CodingAgentError("Unbekannte Aktion.");
    }
  }
  if (lastError) throw lastError;
  throw new CodingAgentError("Die Modellantwort ist kein JSON.");
}

function collectJsonCandidates(raw: string): unknown[] {
  const found: unknown[] = [];
  const seen = new Set<string>();
  const pushText = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    const parsed = tryParseJson(trimmed);
    if (parsed !== undefined) found.push(parsed);
  };

  const unfenced = unwrapFences(raw);
  pushText(unfenced);
  for (const objectText of extractJsonObjects(unfenced)) pushText(objectText);
  for (const objectText of extractJsonObjects(raw)) pushText(objectText);

  const toolXml = raw.match(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/i);
  if (toolXml?.[1]) {
    pushText(toolXml[1]);
    for (const objectText of extractJsonObjects(toolXml[1])) pushText(objectText);
  }
  return found;
}

function unwrapFences(raw: string): string {
  const trimmed = raw.trim();
  const whole = trimmed.match(/^```(?:json|javascript|js)?\s*([\s\S]*?)\s*```$/i);
  if (whole?.[1]) return whole[1].trim();
  const inner = trimmed.match(/```(?:json|javascript|js)?\s*([\s\S]*?)\s*```/i);
  if (inner?.[1]) return inner[1].trim();
  return trimmed;
}

function tryParseJson(text: string): unknown {
  for (const variant of [text, repairJson(text)]) {
    try { return JSON.parse(variant); }
    catch { /* next repair */ }
  }
  return undefined;
}

function repairJson(text: string): string {
  return text
    .replace(/^\uFEFF/, "")
    .replace(/,\s*([}\]])/g, "$1")
    .replace(/([{,]\s*)'([^']+)'\s*:/g, '$1"$2":');
}

function extractJsonObjects(text: string): string[] {
  const objects: string[] = [];
  for (let index = 0; index < text.length; index++) {
    if (text[index] !== "{") continue;
    const slice = sliceBalanced(text, index);
    if (slice) {
      objects.push(slice);
      index += slice.length - 1;
    }
  }
  return objects;
}

function sliceBalanced(text: string, start: number): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === "\"") inString = false;
      continue;
    }
    if (char === "\"") {
      inString = true;
      continue;
    }
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return null;
}

function actionFromUnknown(parsed: unknown): CodingAction {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new CodingAgentError("Die Modellantwort ist kein Objekt.");
  }
  const body = parsed as Record<string, unknown>;
  const named = typeof body.name === "string" ? body.name : typeof body.tool === "string" ? body.tool : "";
  const args = objectArgs(body.arguments) ?? objectArgs(body.parameters) ?? objectArgs(body.args);
  const source = args ? { ...args, action: named || body.action } : body;
  return actionFromBody(source);
}

function objectArgs(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string") {
    const parsed = tryParseJson(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  }
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return null;
}

function actionFromBody(body: Record<string, unknown>): CodingAction {
  const rawAction = typeof body.action === "string" ? body.action.trim().toLowerCase() : "";
  const action = ACTION_ALIASES[rawAction];
  const pathValue = firstString(body.path, body.file, body.filepath, body.filename);
  const contentValue = firstPresentString(body.content, body.text, body.code, body.body);
  if (action === "read" && pathValue) return { action: "read", path: pathValue };
  if (action === "list") return { action: "list", path: pathValue ?? "" };
  if (action === "edit" && pathValue && contentValue === null) {
    throw new CodingAgentError("edit braucht content mit dem vollständigen Dateiinhalt. path allein schreibt nichts.");
  }
  if (action === "edit" && pathValue && contentValue !== null) return { action: "edit", path: pathValue, content: contentValue };
  if (action === "test" && typeof body.script === "string" && SCRIPTS.has(body.script as DevScript)) {
    return { action: "test", script: body.script as DevScript };
  }
  if (action === "test") {
    const command = firstString(body.command, body.cmd);
    if (command && command.length <= 240) return { action: "test", command };
  }
  if (action === "commit") {
    const message = firstString(body.message, body.msg);
    if (message) return { action: "commit", message };
  }
  if (action === "finish") {
    const summary = firstString(body.summary, body.message, body.result) ?? "Fertig.";
    return { action: "finish", summary: summary.slice(0, 2000) };
  }
  throw new CodingAgentError("Unbekannte Aktion.");
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}

function firstPresentString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string") return value;
  }
  return null;
}
