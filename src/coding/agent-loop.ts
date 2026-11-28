import { readCodeFile, scanWorkspace, writeCodeFile } from "./workspace.js";
import { argvForScript, runWorkspaceCommand, type CommandResult, type DevScript } from "./terminal.js";

const SYSTEM = `Du bist der lokale Coding-Agent von NOVA. Du arbeitest nur im bereits geöffneten Arbeitsordner.
Antworte mit genau einem JSON-Objekt und keinem weiteren Text.
Erlaubte Aktionen:
{"action":"read","path":"relativer/Pfad"}
{"action":"edit","path":"relativer/Pfad","content":"vollständiger neuer Dateiinhalt"}
{"action":"test","script":"test"}
{"action":"test","script":"typecheck"}
{"action":"test","script":"status"}
{"action":"test","script":"diff"}
{"action":"finish","summary":"was geändert wurde und wie die Prüfung ausging"}
Lies eine Datei, bevor du sie ersetzt. Ersetze immer den vollständigen Dateiinhalt. Nach einer Änderung führe test oder typecheck aus. Beende mit finish.`;

const SCRIPTS = new Set<DevScript>(["test", "typecheck", "status", "diff"]);

export class CodingAgentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CodingAgentError";
  }
}

export interface CodingStepRecord {
  action: string;
  detail: string;
  ok: boolean;
}

export interface CodingChange {
  path: string;
  added: number;
  removed: number;
  preview: string;
}

export interface CodingRun {
  summary: string;
  finished: boolean;
  steps: CodingStepRecord[];
  changes: CodingChange[];
  tests: Array<{ command: string; exitCode: number | null; output: string; timedOut: boolean }>;
}

type CodingAction =
  | { action: "read"; path: string }
  | { action: "edit"; path: string; content: string }
  | { action: "test"; script: DevScript }
  | { action: "finish"; summary: string };

export async function runCodingAgent(input: {
  task: string;
  root: string;
  dataDir?: string;
  complete: (system: string, user: string) => Promise<string>;
  runCommand?: typeof runWorkspaceCommand;
  maxSteps?: number;
}): Promise<CodingRun> {
  const task = input.task.trim();
  if (!task || task.length > 4000 || task.includes("\0")) throw new CodingAgentError("Ungültige Aufgabe.");
  const files = await scanWorkspace(input.root, "", input.dataDir);
  const steps: CodingStepRecord[] = [];
  const changes: CodingChange[] = [];
  const tests: CodingRun["tests"] = [];
  const edits = new Map<string, number>();
  let history = "";
  let summary = "";
  let finished = false;
  const maxSteps = input.maxSteps ?? 8;
  const runCommand = input.runCommand ?? runWorkspaceCommand;

  for (let step = 0; step < maxSteps && !finished; step++) {
    const user = `Aufgabe:\n${task}\n\nDateien:\n${files.map((file) => file.path).join("\n") || "(keine)"}\n\nBisheriger Verlauf:\n${history || "(noch keiner)"}`;
    let action: CodingAction;
    try { action = parseAction(await input.complete(SYSTEM, user)); }
    catch (error) {
      const message = error instanceof Error ? error.message : "Ungültige Aktion.";
      history = clip(`${history}\nFehler: ${message}\n`);
      steps.push({ action: "invalid", detail: message, ok: false });
      continue;
    }
    if (action.action === "finish") {
      summary = action.summary;
      finished = true;
      steps.push({ action: "finish", detail: action.summary, ok: true });
      break;
    }
    try {
      if (action.action === "read") {
        const text = await readCodeFile(input.root, action.path, input.dataDir);
        const shown = text.length > 12_000 ? `${text.slice(0, 12_000)}\n…[gekürzt]` : text;
        history = clip(`${history}\nGelesen ${action.path}:\n${shown}\n`);
        steps.push({ action: "read", detail: action.path, ok: true });
      } else if (action.action === "edit") {
        const count = edits.get(action.path) ?? 0;
        if (count >= 3) throw new CodingAgentError("Diese Datei wurde bereits mehrfach geändert.");
        const written = await writeCodeFile(input.root, action.path, action.content, input.dataDir);
        edits.set(action.path, count + 1);
        const change = describeEdit(action.path, written.previous, action.content);
        changes.push(change);
        history = clip(`${history}\nGeändert ${action.path}: +${change.added} -${change.removed}\n`);
        steps.push({ action: "edit", detail: action.path, ok: true });
      } else {
        if (tests.length >= 4) throw new CodingAgentError("Es wurden bereits genug Prüfungen ausgeführt.");
        const argv = argvForScript(action.script);
        const result = await runCommand(input.root, argv, { dataDir: input.dataDir });
        tests.push(publicTest(result));
        history = clip(`${history}\nPrüfung ${result.command} beendet mit ${result.exitCode}:\n${result.output}\n`);
        steps.push({ action: "test", detail: `${result.command} (${result.exitCode})`, ok: result.exitCode === 0 && !result.timedOut });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Aktion fehlgeschlagen.";
      history = clip(`${history}\nFehler: ${message}\n`);
      steps.push({ action: action.action, detail: message, ok: false });
    }
  }
  if (!finished) summary = "Der Agent hat das Schrittlimit erreicht, ohne abzuschließen.";
  return { summary, finished, steps, changes, tests };
}

export function describeEdit(filePath: string, before: string | null, after: string): CodingChange {
  if (before === null) {
    const lines = after.split("\n");
    return { path: filePath, added: lines.length, removed: 0, preview: lines.slice(0, 20).map((line) => `+ ${line}`).join("\n").slice(0, 2000) };
  }
  const previous = before.split("\n");
  const next = after.split("\n");
  const preview: string[] = [];
  const width = Math.max(previous.length, next.length);
  for (let index = 0; index < width && preview.length < 40; index++) {
    if (previous[index] !== next[index]) {
      if (index < previous.length) preview.push(`- ${previous[index]}`);
      if (index < next.length) preview.push(`+ ${next[index]}`);
    }
  }
  const removed = previous.filter((line) => !next.includes(line)).length;
  const added = next.filter((line) => !previous.includes(line)).length;
  return { path: filePath, added, removed, preview: preview.join("\n").slice(0, 2000) };
}

function publicTest(result: CommandResult): CodingRun["tests"][number] {
  return { command: result.command, exitCode: result.exitCode, output: result.output, timedOut: result.timedOut };
}

function parseAction(raw: string): CodingAction {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 1_200_000) throw new CodingAgentError("Die Modellantwort ist ungültig.");
  let text = raw.trim();
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced?.[1]) text = fenced[1].trim();
  let parsed: unknown;
  try { parsed = JSON.parse(text); }
  catch { throw new CodingAgentError("Die Modellantwort ist kein JSON."); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new CodingAgentError("Die Modellantwort ist kein Objekt.");
  const body = parsed as Record<string, unknown>;
  if (body.action === "read" && typeof body.path === "string") return { action: "read", path: body.path };
  if (body.action === "edit" && typeof body.path === "string" && typeof body.content === "string") return { action: "edit", path: body.path, content: body.content };
  if (body.action === "test" && typeof body.script === "string" && SCRIPTS.has(body.script as DevScript)) return { action: "test", script: body.script as DevScript };
  if (body.action === "finish" && typeof body.summary === "string" && body.summary.trim()) return { action: "finish", summary: body.summary.trim().slice(0, 2000) };
  throw new CodingAgentError("Unbekannte Aktion.");
}

function clip(value: string): string {
  return value.length > 24_000 ? value.slice(value.length - 24_000) : value;
}
