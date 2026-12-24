import fs from "node:fs/promises";
import path from "node:path";
import { CodingAgentError, parseCodingAction, type CodingAction } from "./action-parser.js";
import { FailedCommandLoopGuard } from "./command-loop.js";
import { GIT_REPEAT_BLOCKED_MESSAGE, NO_GIT_REPO_MESSAGE } from "./git-repo.js";
import { assertCommitMessage, commitGitWorkspace, type GitCommitResult } from "./git-workspace.js";
import { codePathKind, formatProjectTree, listCodeDirectory, readCodeFile, scanProjectTree, scanWorkspace, writeCodeFile } from "./workspace.js";
import { reviewDebounceReadme, reviewDebounceSketch } from "./firmware-review.js";
import { argvForScript, classifyDevCommand, readProjectScripts, resolveWorkspaceBin, runWorkspaceCommand, type CommandResult } from "./terminal.js";

export { CodingAgentError } from "./action-parser.js";
export { parseCodingAction } from "./action-parser.js";

const SYSTEM = `Du bist der lokale Coding-Agent von NOVA. Du arbeitest nur im bereits geöffneten Arbeitsordner.
Lege Dateien wirklich auf der Festplatte an. Schreibe den Code nicht nur in den Chat.
Antworte mit genau einem JSON-Objekt und sonst nichts. Kurze Kommentare, kein langer Vorspann. Ein Schritt, eine Aktion.
Erlaubte Aktionen:
{"action":"list","path":""}
{"action":"read","path":"relativer/Pfad"}
{"action":"edit","path":"blink_button/blink_button.ino","content":"vollständiger neuer Dateiinhalt"}
edit ohne content ist ungültig und schreibt keine Datei.
{"action":"test","script":"test"}
{"action":"test","script":"typecheck"}
{"action":"test","script":"status"}
{"action":"test","script":"diff"}
{"action":"test","command":"pnpm run test:unit"}
{"action":"test","command":"arduino-cli compile --fqbn arduino:avr:uno SketchOrdner"}
{"action":"commit","message":"konventionelle eine Zeile"}
{"action":"finish","summary":"kurze Notiz"}
Du darfst Quell- und Textdateien anlegen, auch .ino, .cpp, .h, .py, .md, .json, .yaml und ähnliche. Pfade sind relativ zum Arbeitsordner, mit /.
Ordner entstehen automatisch, sobald du eine Datei darin schreibst. Arduino-Skizzen gehören in einen Ordner gleichen Namens, z. B. blink_button/blink_button.ino.
C-, C++- und .ino-Dateien beginnen mit Code oder einem Kommentar // bzw. /* */. Niemals mit einer Markdown-Zeile wie # datei.ino.
Entprellen heißt: Rohwert lesen, bei jeder Änderung millis merken, erst nach etwa 40 ms stabilem Pegel den Zustand übernehmen, und nur wenn dieser Zustand auf LOW wechselt die LED einmal umschalten. millis() allein reicht nicht. if (digitalRead == LOW) mit Toggle schaltet weiter, solange der Taster gehalten wird.
Wenn beide Dateien da sind und die Prüfung keinen Fehler meldet, ist die nächste Aktion finish. Schreibe die Skizze nicht erneut, nur weil noch ein Schritt übrig ist.
README kurz halten, höchstens etwa 15 Zeilen, ohne den Sketch und ohne wiederholte Abschnitte.
Wenn die Aufgabe ein Projekt verlangt, schreibe jede benötigte Datei mit edit. Nur erklären reicht nicht, außer die Aufgabe verlangt ausdrücklich nur eine Erklärung.
Lies eine vorhandene Datei, bevor du sie ersetzt. edit schreibt immer den vollständigen Dateiinhalt.
Prüfe nur, wenn ein passendes Werkzeug existiert: package.json mit Testskript, oder arduino-cli für .ino. Ohne package.json kein pnpm test.
Wenn eine Prüfung fehlschlägt, lies die Ausgabe, korrigiere die Datei und prüfe erneut. Beende nicht, solange die letzte Prüfung fehlgeschlagen ist.
Wenn kein Git-Repository vorliegt, rufe git status / git diff nicht erneut auf.
Installationen und Builds außer arduino-cli compile laufen nicht in diesem Durchlauf. Ein Commit ist nur erlaubt, wenn der Verlauf Commits freigibt und die letzte Prüfung erfolgreich war.
Wiederhole niemals denselben fehlgeschlagenen Befehl.
finish ist verboten, solange die geforderten Dateien nicht mit edit auf der Festplatte liegen. Behaupte niemals, ein Projekt sei erstellt, wenn du keine Datei geschrieben hast.
Nach finish ersetzt das System deine Zusammenfassung durch die tatsächlich geschriebenen Dateien.`;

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

export function summarizeFailure(output: string): string {
  const lines = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const error = lines.find((line) => /^(?:Error|TypeError|SyntaxError|ReferenceError|AssertionError|FAIL)\b/.test(line))
    ?? lines.find((line) => /\b(?:Error|Exception|AssertionError)\b/.test(line))
    ?? lines.find((line) => /error|fail|exception|assert/i.test(line))
    ?? lines[0]
    ?? "Prüfung fehlgeschlagen.";
  const frame = lines.find((line) => /[A-Za-z0-9_./\\-]+\.(?:ts|tsx|js|jsx|ino|cpp|h|py):\d+/.test(line));
  const text = frame && frame !== error ? `${error} (${frame})` : error;
  return text.replace(/[\0\r\n]/g, " ").slice(0, 400);
}

export function factualRunSummary(
  changes: readonly CodingChange[],
  tests: CodingRun["tests"],
  note: string,
): string {
  const files = [...new Set(changes.map((change) => change.path))];
  const fileLine = files.length
    ? `Tatsächlich geschrieben oder geändert: ${files.join(", ")}.`
    : "Keine Dateien geschrieben oder geändert.";
  const testLine = tests.length
    ? `Prüfungen: ${tests.map((entry) => `${entry.command} (${entry.exitCode ?? "—"})`).join("; ")}.`
    : "";
  const modelNote = note.trim() ? `Hinweis: ${note.trim().slice(0, 400)}` : "";
  return [fileLine, testLine, modelNote].filter(Boolean).join(" ");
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
  const maxSteps = input.maxSteps ?? 16;
  const runCommand = input.runCommand ?? runWorkspaceCommand;
  const commitChanges = input.commitChanges ?? commitGitWorkspace;
  const permission = input.allowCommit ? "freigegeben" : "nicht freigegeben";
  const loopGuard = new FailedCommandLoopGuard();
  let sawNoGit = false;
  let compiledSketch = "";

  for (let step = 0; step < maxSteps && !finished; step++) {
    const tree = await scanProjectTree(input.root, input.dataDir);
    const files = await scanWorkspace(input.root, "", input.dataDir);
    const listing = formatProjectTree(tree.nodes) || files.map((file) => file.path).join("\n") || "(keine)";
    const pending = await missingRequiredFiles(input.root, task, changes, input.dataDir);
    const review = pending.length ? null : await reviewOpenWork(input.root, task, input.dataDir);
    const user = [
      `Aufgabe:\n${task}`,
      `Commits: ${permission}`,
      pending.length ? `PFLICHT: Diese Dateien fehlen noch auf der Festplatte: ${pending.join(", ")}. Die nächste Antwort muss edit für die erste fehlende Datei sein, mit vollständigem Inhalt. finish ist verboten.` : "",
      review?.instruction ?? "",
      review?.files ?? "",
      `Projektbaum:\n${listing}`,
      `Dateien:\n${files.map((file) => file.path).join("\n") || "(keine)"}`,
      `Bisheriger Verlauf:\n${history || "(noch keiner)"}`,
    ].filter(Boolean).join("\n\n");
    let action: CodingAction;
    try { action = parseCodingAction(await completeOnce(input.complete, SYSTEM, user)); }
    catch (error) {
      const message = describeCompleteError(error);
      history = clip(`${history}\nFehler: ${message}\n`);
      steps.push({ action: "invalid", detail: message, ok: false });
      continue;
    }
    if (action.action === "finish") {
      const missing = await missingRequiredFiles(input.root, task, changes, input.dataDir);
      if (missing.length) {
        history = clip(`${history}\nEs fehlen noch Dateien auf der Festplatte: ${missing.join(", ")}. Schreibe sie jetzt mit edit. finish ist erst danach erlaubt.\n`);
        steps.push({ action: "finish", detail: `Dateien fehlen: ${missing.join(", ")}`, ok: false });
        continue;
      }
      const openWork = await reviewOpenWork(input.root, task, input.dataDir);
      if (openWork?.problem) {
        history = clip(`${history}\n${openWork.problem}\nLies die Datei und schreibe den vollständigen korrigierten Inhalt. finish ist erst danach erlaubt.\n`);
        steps.push({ action: "finish", detail: openWork.problem, ok: false });
        continue;
      }
      const firmware = await verifyFirmwareSketches(input.root, input.dataDir, runCommand, Boolean(input.runCommand), tests, steps);
      if (firmware === "failed") {
        failedTest = true;
        history = clip(`${history}\nDie Arduino-Prüfung ist fehlgeschlagen: ${summarizeFailure(tests[tests.length - 1]?.output ?? "")}\n${tests[tests.length - 1]?.output ?? ""}\nKorrigiere die Skizze und beende erst danach.\n`);
        continue;
      }
      if (firmware === "ok") failedTest = false;
      if (failedTest) {
        history = clip(`${history}\nDie letzte Prüfung ist fehlgeschlagen. Analysiere die Ausgabe, korrigiere die Ursache und prüfe erneut.\n`);
        steps.push({ action: "correct", detail: summarizeFailure(tests[tests.length - 1]?.output ?? ""), ok: false });
        continue;
      }
      summary = factualRunSummary(changes, tests, action.summary);
      finished = true;
      steps.push({ action: "finish", detail: summary, ok: true });
      break;
    }
    try {
      if (action.action === "list") {
        const names = await listCodeDirectory(input.root, action.path, input.dataDir);
        const label = action.path.trim() || ".";
        history = clip(`${history}\nOrdner ${label}:\n${names.join("\n") || "(leer)"}\n`);
        steps.push({ action: "list", detail: label, ok: true });
      } else if (action.action === "read") {
        const kind = await codePathKind(input.root, action.path, input.dataDir);
        if (kind === "dir") {
          const names = await listCodeDirectory(input.root, action.path, input.dataDir);
          history = clip(`${history}\nOrdner ${action.path || "."}:\n${names.join("\n") || "(leer)"}\n`);
          steps.push({ action: "list", detail: action.path || ".", ok: true });
        } else {
          const text = await readCodeFile(input.root, action.path, input.dataDir);
          const shown = text.length > 12_000 ? `${text.slice(0, 12_000)}\n…[gekürzt]` : text;
          history = clip(`${history}\nGelesen ${action.path}:\n${shown}\n`);
          steps.push({ action: "read", detail: action.path, ok: true });
        }
      } else if (action.action === "edit") {
        const count = edits.get(action.path) ?? 0;
        if (count >= 8) throw new CodingAgentError("Diese Datei wurde bereits mehrfach geändert. Wenn die Prüfung bestanden ist, antworte mit finish. Sonst bleibt die Aufgabe offen.");
        const content = prepareWritableSource(action.path, action.content);
        const written = await writeCodeFile(input.root, action.path, content, input.dataDir);
        edits.set(action.path, count + 1);
        const change = describeEdit(action.path, written.previous, content);
        changes.push(change);
        const unchanged = written.previous === content;
        if (failedTest) corrections += 1;
        const afterWrite = await reviewOpenWork(input.root, task, input.dataDir);
        const sameNote = unchanged ? " Der Inhalt ist unverändert. Wiederhole ihn nicht. Behebe den genannten Fehler oder beende mit finish, wenn die Prüfung bestanden ist." : "";
        const reviewNote = afterWrite?.problem ? `\nPrüfung: ${afterWrite.problem}${sameNote}` : afterWrite?.ready ? `\nPrüfung: Skizze und README erfüllen die Aufgabe. Nächste Aktion: finish, außer eine Datei fehlt noch.${sameNote}` : sameNote;
        history = clip(`${history}\nGeändert ${action.path}: +${change.added} -${change.removed} (${written.bytes} Bytes auf der Festplatte)${reviewNote}\n`);
        steps.push({ action: "edit", detail: action.path, ok: true });
        const sketchNow = afterWrite?.ready ? await sketchFingerprint(input.root, input.dataDir) : "";
        if (afterWrite?.ready && sketchNow && sketchNow !== compiledSketch) {
          compiledSketch = sketchNow;
          const firmware = await verifyFirmwareSketches(input.root, input.dataDir, runCommand, Boolean(input.runCommand), tests, steps);
          if (firmware === "failed") {
            failedTest = true;
            history = clip(`${history}\nDie Arduino-Prüfung ist fehlgeschlagen: ${summarizeFailure(tests[tests.length - 1]?.output ?? "")}\n${tests[tests.length - 1]?.output ?? ""}\nKorrigiere die Skizze. finish ist erst nach einer bestandenen Prüfung erlaubt.\n`);
          } else if (firmware === "ok") {
            failedTest = false;
            history = clip(`${history}\nArduino-Prüfung bestanden. Nächste Aktion: finish.\n`);
          }
        }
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
          summary = factualRunSummary(changes, tests, "Es wurden bereits genug Prüfungen ausgeführt.");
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
          history = clip(`${history}\n${NO_GIT_REPO_MESSAGE}\nHinweis: git status nicht erneut aufrufen; lies README.md und den Projektbaum.\n`);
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
          const nodeWithoutProject = (classified.argv[0] === "pnpm" || classified.argv[0] === "npm")
            && !(await hasPackageJson(input.root))
            && /package\.json|ENOENT|no such file|nicht gefunden/i.test(result.output);
          if (nodeWithoutProject) {
            history = clip(`${history}\nKein package.json. Node-Prüfung gilt hier nicht. Lies die Dateien und beende mit finish.\n`);
            failedTest = false;
          } else {
            loopGuard.noteFailure(classified.command, summarizeFailure(result.output));
            failures += 1;
            failedTest = true;
            if (failures >= 3) {
              summary = factualRunSummary(changes, tests, `Die Prüfung schlägt weiterhin fehl: ${summarizeFailure(result.output)}`);
              finished = true;
              break;
            }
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
      ? factualRunSummary(changes, tests, `Das Schrittlimit ist erreicht. Die letzte Prüfung ist fehlgeschlagen: ${summarizeFailure(tests[tests.length - 1]?.output ?? "")}`)
      : factualRunSummary(changes, tests, "Der Agent hat das Schrittlimit erreicht, ohne abzuschließen.");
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

function requestedFileNames(task: string): string[] {
  const names = new Set<string>();
  for (const match of task.matchAll(/\b[\w.-]+\.(?:ino|cpp|h|hpp|c|py|md|json|ya?ml|ts|tsx|js|txt)\b/gi)) {
    names.add(match[0]!);
  }
  return [...names];
}

function taskAsksToCreate(task: string): boolean {
  return /\b(erstell\w*|anleg\w*|create|schreib\w*|write|implement\w*)\b/i.test(task);
}

async function missingRequiredFiles(root: string, task: string, changes: readonly CodingChange[], dataDir?: string): Promise<string[]> {
  const written = new Set(changes.map((change) => change.path.split("/").pop() ?? change.path));
  const missing: string[] = [];
  for (const name of requestedFileNames(task)) {
    if (written.has(name)) continue;
    const hits = await findNamedFile(root, name, dataDir);
    if (!hits) missing.push(name);
  }
  if (!missing.length && taskAsksToCreate(task) && changes.length === 0 && requestedFileNames(task).length === 0) {
    missing.push("(mindestens eine neue Datei)");
  }
  return missing;
}

async function reviewOpenWork(root: string, task: string, dataDir?: string): Promise<{ problem: string | null; instruction: string; files: string; ready: boolean } | null> {
  if (!/entprell|debounc/i.test(task)) return null;
  const files = await scanWorkspace(root, "", dataDir).catch(() => []);
  const sketch = files.find((file) => file.path.toLowerCase().endsWith(".ino"));
  if (!sketch) return null;
  const sketchText = await readCodeFile(root, sketch.path, dataDir).catch(() => "");
  const sketchProblem = reviewDebounceSketch(sketchText);
  const readme = files.find((file) => file.path.toLowerCase().endsWith("readme.md"));
  const readmeText = readme ? await readCodeFile(root, readme.path, dataDir).catch(() => "") : "";
  const readmeProblem = readme ? reviewDebounceReadme(readmeText, sketchProblem) : null;
  const problem = sketchProblem
    ? `Die Skizze ${sketch.path} ist noch falsch: ${sketchProblem}`
    : readmeProblem
      ? `Die README ${readme?.path} ist noch falsch: ${readmeProblem}`
      : null;
  const shown = [
    `Aktuelle Skizze ${sketch.path}:\n${sketchText.slice(0, 2500)}`,
    readme ? `Aktuelle README ${readme.path}:\n${readmeText.slice(0, 1200)}` : "",
  ].filter(Boolean).join("\n\n");
  return {
    problem,
    ready: !problem,
    files: shown,
    instruction: problem
      ? `NÄCHSTER SCHRITT: ${problem} Korrigiere genau diese Datei mit einem edit. finish ist verboten.`
      : "NÄCHSTER SCHRITT: Die Entprell-Prüfung ist bestanden. Wenn keine Datei mehr fehlt, antworte mit finish und schreibe die Skizze nicht erneut.",
  };
}

async function completeOnce(
  complete: (system: string, user: string) => Promise<string>,
  system: string,
  user: string,
): Promise<string> {
  try {
    return await complete(system, user);
  } catch (error) {
    if (!isTransientCompleteError(error)) throw error;
    return await complete(system, user);
  }
}

function isTransientCompleteError(error: unknown): boolean {
  const message = describeCompleteError(error);
  return /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|timeout|socket hang up|network/i.test(message);
}

function describeCompleteError(error: unknown): string {
  if (!(error instanceof Error)) return "Ungültige Aktion.";
  const cause = error.cause instanceof Error ? error.cause.message : "";
  const text = cause && !error.message.includes(cause) ? `${error.message}: ${cause}` : error.message;
  return text.replace(/[\0\r\n]/g, " ").slice(0, 400) || "Ungültige Aktion.";
}

async function sketchFingerprint(root: string, dataDir?: string): Promise<string> {
  const files = await scanWorkspace(root, "", dataDir).catch(() => []);
  const parts: string[] = [];
  for (const file of files) {
    if (!file.path.toLowerCase().endsWith(".ino")) continue;
    parts.push(`${file.path}\n${await readCodeFile(root, file.path, dataDir).catch(() => "")}`);
  }
  return parts.join("\n");
}

async function findNamedFile(root: string, name: string, dataDir?: string): Promise<boolean> {
  const files = await scanWorkspace(root, "", dataDir).catch(() => []);
  return files.some((file) => file.path === name || file.path.endsWith(`/${name}`));
}

function isFirmwareSource(filePath: string): boolean {
  return /\.(?:ino|cpp|cxx|cc|c|h|hpp|hh|hxx)$/i.test(filePath);
}

function isMarkdownHeading(line: string): boolean {
  return /^#\s+/.test(line) && !/^#\s*(?:include|define|ifdef|ifndef|endif|pragma|if|else|elif|undef|error)\b/.test(line);
}

function prepareWritableSource(filePath: string, content: string): string {
  if (!isFirmwareSource(filePath)) return content;
  const lines = content.split(/\r?\n/);
  let index = 0;
  while (index < lines.length && !lines[index]!.trim()) index += 1;
  if (index < lines.length && isMarkdownHeading(lines[index]!.trim())) lines.splice(index, 1);
  const cleaned = lines.join("\n").replace(/^\n+/, "");
  assertWritableSource(filePath, cleaned);
  return cleaned;
}

function assertWritableSource(filePath: string, content: string): void {
  if (!isFirmwareSource(filePath)) return;
  const first = content.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? "";
  if (!first) throw new CodingAgentError("Die Quelldatei ist leer. Schreibe gültigen Code.");
  if (isMarkdownHeading(first)) {
    throw new CodingAgentError("Die Datei beginnt mit einer Markdown-Überschrift. Schreibe gültigen Quellcode, Kommentare nur mit // oder /* */.");
  }
}

async function verifyFirmwareSketches(
  root: string,
  dataDir: string | undefined,
  runCommand: typeof runWorkspaceCommand,
  injectedRunner: boolean,
  tests: CodingRun["tests"],
  steps: CodingStepRecord[],
): Promise<"skipped" | "ok" | "failed"> {
  const files = await scanWorkspace(root, "", dataDir).catch(() => []);
  const sketches = files.filter((file) => file.path.toLowerCase().endsWith(".ino"));
  if (!sketches.length) return "skipped";
  if (!injectedRunner && !resolveWorkspaceBin("arduino-cli")) return "skipped";
  const folders = [...new Set(sketches.map((file) => {
    const slash = file.path.lastIndexOf("/");
    return slash === -1 ? "." : file.path.slice(0, slash);
  }))];
  for (const folder of folders) {
    if (!/^(?:\.|[A-Za-z0-9._-]{1,64}(?:\/[A-Za-z0-9._-]{1,64}){0,4})$/.test(folder)) {
      steps.push({ action: "test", detail: `Skizzenordner nicht prüfbar: ${folder}`, ok: false });
      return "failed";
    }
    const argv = ["arduino-cli", "compile", "--fqbn", "arduino:avr:uno", folder];
    try {
      const result = await runCommand(root, argv, { dataDir });
      tests.push(publicTest(result));
      const failed = result.exitCode !== 0 || result.timedOut;
      steps.push({
        action: "test",
        detail: failed ? `${result.command} (${result.exitCode}) ${summarizeFailure(result.output)}` : `${result.command} (${result.exitCode})`,
        ok: !failed,
      });
      if (failed) return "failed";
    } catch (error) {
      const message = error instanceof Error ? error.message : "Arduino-Prüfung fehlgeschlagen.";
      steps.push({ action: "test", detail: message, ok: false });
      tests.push({ command: argv.join(" "), exitCode: 1, output: message, timedOut: false });
      return "failed";
    }
  }
  return "ok";
}

async function hasPackageJson(root: string): Promise<boolean> {
  try {
    const listed = await fs.lstat(path.join(root, "package.json"));
    return listed.isFile() && !listed.isSymbolicLink();
  } catch {
    return false;
  }
}

function clip(value: string): string {
  return value.length > 8_000 ? value.slice(value.length - 8_000) : value;
}
