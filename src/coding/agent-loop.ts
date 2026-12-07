import { FailedCommandLoopGuard } from "./command-loop.js";
import { GIT_REPEAT_BLOCKED_MESSAGE, NO_GIT_REPO_MESSAGE } from "./git-repo.js";
import { assertCommitMessage, commitGitWorkspace, type GitCommitResult } from "./git-workspace.js";
import { readCodeFile, scanWorkspace, writeCodeFile } from "./workspace.js";
import { argvForScript, classifyDevCommand, readProjectScripts, runWorkspaceCommand, type CommandResult, type DevScript } from "./terminal.js";

const SYSTEM = `Du bist der lokale Coding-Agent von NOVA. Du arbeitest nur im bereits geöffneten Arbeitsordner.
Antworte mit genau einem JSON-Objekt und keinem weiteren Text.
Erlaubte Aktionen:
{"action":"read","path":"relativer/Pfad"}
{"action":"edit","path":"relativer/Pfad","content":"vollständiger neuer Dateiinhalt"}
{"action":"test","script":"test"}
{"action":"test","script":"typecheck"}
{"action":"test","script":"status"}
{"action":"test","script":"diff"}
{"action":"test","command":"pnpm run test:unit"}
{"action":"commit","message":"konventionelle eine Zeile"}
{"action":"finish","summary":"was geändert wurde und wie die Prüfung ausging"}
Bei Projektanalysen immer zuerst die Verzeichnisstruktur und zentrale Einstiegsdateien lesen (README.md, package.json, Haupt-Quellordner wie src/), unabhängig davon, ob Git vorhanden ist.
Wenn die Ausgabe meldet, dass kein Git-Repository vorliegt, rufe git status / git diff nicht erneut auf; arbeite mit read auf Dateien und Ordnern weiter.
Lies eine Datei, bevor du sie ersetzt. Ersetze immer den vollständigen Dateiinhalt.
Nach einer Änderung führe eine Prüfung aus. Wenn die Ausgabe einen Fehler oder Stacktrace zeigt, analysiere die Ursache, korrigiere den Code und prüfe erneut. Beende nicht, solange die letzte Prüfung fehlgeschlagen ist.
Installationen und Builds laufen nicht in diesem Durchlauf. Ein Commit ist nur erlaubt, wenn der Verlauf Commits freigibt und die letzte Prüfung erfolgreich war.
Wiederhole niemals denselben fehlgeschlagenen Befehl; wechsle den Ansatz oder beende mit finish.`;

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
  corrections: number;
  commit: { hash: string; message: string; files: string[] } | null;
}

type CodingAction =
  | { action: "read"; path: string }
  | { action: "edit"; path: string; content: string }
  | { action: "test"; script: DevScript }
  | { action: "test"; command: string }
  | { action: "commit"; message: string }
  | { action: "finish"; summary: string };

export function summarizeFailure(output: string): string {
  const lines = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const error = lines.find((line) => /^(?:Error|TypeError|SyntaxError|ReferenceError|AssertionError|FAIL)\b/.test(line))
    ?? lines.find((line) => /\b(?:Error|Exception|AssertionError)\b/.test(line))
    ?? lines.find((line) => /error|fail|exception|assert/i.test(line))
    ?? lines[0]
    ?? "Prüfung fehlgeschlagen.";
  const frame = lines.find((line) => /[A-Za-z0-9_./\\-]+\.(?:ts|tsx|js|jsx):\d+/.test(line));
  const text = frame && frame !== error ? `${error} (${frame})` : error;
  return text.replace(/[\0\r\n]/g, " ").slice(0, 400);
}

export async function runCodingAgent(input: {
  task: string;
  root: string;
  dataDir?: string;
  allowCommit?: boolean;
  complete: (system: string, user: string) => Promise<string>;
  runCommand?: typeof runWorkspaceCommand;
  commitChanges?: (root: string, message: string, paths: readonly string[], hooks?: { dataDir?: string }) => Promise<Pick<GitCommitResult, "hash" | "message" | "files">>;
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
  let failedTest = false;
  let failures = 0;
  let corrections = 0;
  let commit: CodingRun["commit"] = null;
  const maxSteps = input.maxSteps ?? 12;
  const runCommand = input.runCommand ?? runWorkspaceCommand;
  const commitChanges = input.commitChanges ?? commitGitWorkspace;
  const permission = input.allowCommit ? "freigegeben" : "nicht freigegeben";
  const loopGuard = new FailedCommandLoopGuard();
  let sawNoGit = false;

  for (let step = 0; step < maxSteps && !finished; step++) {
    const user = `Aufgabe:\n${task}\n\nCommits: ${permission}\n\nDateien:\n${files.map((file) => file.path).join("\n") || "(keine)"}\n\nBisheriger Verlauf:\n${history || "(noch keiner)"}`;
    let action: CodingAction;
    try { action = parseAction(await input.complete(SYSTEM, user)); }
    catch (error) {
      const message = error instanceof Error ? error.message : "Ungültige Aktion.";
      history = clip(`${history}\nFehler: ${message}\n`);
      steps.push({ action: "invalid", detail: message, ok: false });
      continue;
    }
    if (action.action === "finish") {
      if (failedTest) {
        history = clip(`${history}\nDie letzte Prüfung ist fehlgeschlagen. Analysiere die Ausgabe, korrigiere die Ursache und prüfe erneut.\n`);
        steps.push({ action: "correct", detail: summarizeFailure(tests[tests.length - 1]?.output ?? ""), ok: false });
        continue;
      }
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
        if (failedTest) corrections += 1;
        history = clip(`${history}\nGeändert ${action.path}: +${change.added} -${change.removed}\n`);
        steps.push({ action: "edit", detail: action.path, ok: true });
      } else if (action.action === "commit") {
        if (!input.allowCommit) throw new CodingAgentError("Commits sind für diesen Durchlauf nicht freigegeben.");
        if (failedTest || !changes.length || !tests.some((entry) => entry.exitCode === 0 && !entry.timedOut)) {
          throw new CodingAgentError("Commit erst nach einer bestandenen Prüfung.");
        }
        const message = assertCommitMessage(action.message);
        const paths = [...new Set(changes.map((change) => change.path))];
        const committed = await commitChanges(input.root, message, paths, { dataDir: input.dataDir });
        commit = { hash: committed.hash, message: committed.message, files: committed.files };
        history = clip(`${history}\nCommit ${committed.hash}: ${committed.message}\n`);
        steps.push({ action: "commit", detail: `${committed.hash} ${committed.message}`, ok: true });
      } else {
        if (tests.length >= 6) {
          summary = "Es wurden bereits genug Prüfungen ausgeführt.";
          finished = true;
          break;
        }
        const known = "command" in action ? await readProjectScripts(input.root) : undefined;
        const classified = "command" in action
          ? classifyDevCommand(action.command, known)
          : classifyDevCommand(argvForScript(action.script).join(" "));
        if (classified.risk !== "test" && classified.risk !== "read") {
          throw new CodingAgentError("Installationen und Builds brauchen eine eigene Freigabe im Terminal.");
        }
        if (classified.argv[0] === "git" && sawNoGit) {
          history = clip(`${history}\n${GIT_REPEAT_BLOCKED_MESSAGE}\n`);
          steps.push({ action: "test", detail: GIT_REPEAT_BLOCKED_MESSAGE, ok: false });
          continue;
        }
        const blocked = loopGuard.blockReason(classified.command);
        if (blocked) {
          history = clip(`${history}\n${blocked}\n`);
          steps.push({ action: "test", detail: blocked, ok: false });
          continue;
        }
        const result = await runCommand(input.root, classified.argv, { dataDir: input.dataDir });
        if (result.output.includes(NO_GIT_REPO_MESSAGE) || result.stdout.includes(NO_GIT_REPO_MESSAGE)) {
          sawNoGit = true;
          loopGuard.noteFailure(classified.command, NO_GIT_REPO_MESSAGE);
          tests.push(publicTest(result));
          history = clip(`${history}\n${NO_GIT_REPO_MESSAGE}\nHinweis: git status nicht erneut aufrufen; lies README.md, package.json und src/.\n`);
          steps.push({ action: "test", detail: NO_GIT_REPO_MESSAGE, ok: true });
          failedTest = false;
          continue;
        }
        const failed = result.exitCode !== 0 || result.timedOut;
        tests.push(publicTest(result));
        const failure = failed ? `Fehlgeschlagen: ${summarizeFailure(result.output)}\n` : "";
        history = clip(`${history}\nPrüfung ${result.command} beendet mit ${result.exitCode}:\n${result.output}\n${failure}`);
        steps.push({
          action: "test",
          detail: failed ? `${result.command} (${result.exitCode}) ${summarizeFailure(result.output)}` : `${result.command} (${result.exitCode})`,
          ok: !failed,
        });
        if (failed) {
          loopGuard.noteFailure(classified.command, summarizeFailure(result.output));
          failures += 1;
          failedTest = true;
          if (failures >= 3) {
            summary = `Die Prüfung schlägt weiterhin fehl: ${summarizeFailure(result.output)}`;
            finished = true;
            break;
          }
        } else {
          failedTest = false;
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Aktion fehlgeschlagen.";
      history = clip(`${history}\nFehler: ${message}\n`);
      steps.push({ action: action.action, detail: message, ok: false });
    }
  }
  if (!finished) {
    summary = failedTest
      ? `Das Schrittlimit ist erreicht. Die letzte Prüfung ist fehlgeschlagen: ${summarizeFailure(tests[tests.length - 1]?.output ?? "")}`
      : "Der Agent hat das Schrittlimit erreicht, ohne abzuschließen.";
  }
  return { summary, finished, steps, changes, tests, corrections, commit };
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
  if (body.action === "test" && typeof body.command === "string" && body.command.trim() && body.command.length <= 240) return { action: "test", command: body.command.trim() };
  if (body.action === "commit" && typeof body.message === "string" && body.message.trim()) return { action: "commit", message: body.message.trim() };
  if (body.action === "finish" && typeof body.summary === "string" && body.summary.trim()) return { action: "finish", summary: body.summary.trim().slice(0, 2000) };
  throw new CodingAgentError("Unbekannte Aktion.");
}

function clip(value: string): string {
  return value.length > 24_000 ? value.slice(value.length - 24_000) : value;
}
