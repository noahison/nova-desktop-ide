import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { apiGet, apiPost } from "@/lib/api";
import InfoTip from "@/components/nova/InfoTip";
import { btn } from "@/components/nova/primitives";
import BudgetNotice from "@/components/nova/BudgetNotice";
import { GitPanel, emptyGitView, parseGitView, type GitView } from "@/components/nova/GitPanel";
import { ProjectExplorer, parseProjectTree, type TreeNode } from "@/components/nova/ProjectExplorer";
import { notifyBudgetChanged } from "@/lib/budget";
import { errorText } from "@/lib/errors";
import { novaDesktop } from "@/lib/desktop";
import { copyText } from "@/lib/hooks";
import { useWorkbench } from "@/lib/workbench";
import DiffReviewBar from "@/components/nova/workbench/DiffReviewBar";

function outlineLines(content: string): string[] {
  return content.split(/\r?\n/).flatMap((line) => {
    const trimmed = line.trim();
    if (/^(?:#{1,6}\s+\S|(?:export\s+)?(?:async\s+)?function\s+\w+|class\s+\w+|export\s+(?:const|class|function|type|interface)\s+\w+)/.test(trimmed)) return [trimmed.slice(0, 160)];
    return [];
  }).slice(0, 40);
}

type CommandRisk = "read" | "test" | "build" | "install";
interface Change { path: string; added: number; removed: number; preview: string }
interface TestResult { command: string; exitCode: number | null; output: string }
interface RunResult {
  summary: string;
  finished: boolean;
  steps: { action: string; detail: string; ok: boolean }[];
  changes: Change[];
  tests: TestResult[];
  corrections?: number;
  commit?: { hash: string; message: string; files: string[] } | null;
}
interface ContextView { paths: string[]; tokens: number; budget: number; omitted: string[] }
interface IndexStatus { state: "idle" | "indexing" | "ready" | "error"; files: number }

function parseIndex(value: unknown): IndexStatus | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (item.state !== "idle" && item.state !== "indexing" && item.state !== "ready" && item.state !== "error") return null;
  return { state: item.state, files: typeof item.files === "number" && item.files >= 0 ? item.files : 0 };
}
interface TerminalResult { command: string; exitCode: number | null; output: string; risk: CommandRisk; timedOut: boolean }

function isRisk(value: unknown): value is CommandRisk {
  return value === "read" || value === "test" || value === "build" || value === "install";
}

function parseContext(value: unknown): ContextView {
  if (!value || typeof value !== "object") return { paths: [], tokens: 0, budget: 6000, omitted: [] };
  const item = value as Record<string, unknown>;
  return {
    paths: Array.isArray(item.paths) ? item.paths.filter((path): path is string => typeof path === "string") : [],
    tokens: typeof item.tokens === "number" ? item.tokens : 0,
    budget: typeof item.budget === "number" ? item.budget : 6000,
    omitted: Array.isArray(item.omitted) ? item.omitted.filter((path): path is string => typeof path === "string") : [],
  };
}

export default function CodeAgent() {
  const { t } = useTranslation();
  const bench = useWorkbench();
  const [draft, setDraft] = useState("");
  const [root, setRoot] = useState("");
  const [nodes, setNodes] = useState<TreeNode[]>([]);
  const [fileFilter, setFileFilter] = useState("");
  const [context, setContext] = useState<ContextView>({ paths: [], tokens: 0, budget: 6000, omitted: [] });
  const [activePath, setActivePath] = useState("");
  const [editor, setEditor] = useState("");
  const [newPath, setNewPath] = useState("");
  const [renameTo, setRenameTo] = useState("");
  const [task, setTask] = useState("");
  const [run, setRun] = useState<RunResult | null>(null);
  const [git, setGit] = useState<GitView>(emptyGitView());
  const [commitMessage, setCommitMessage] = useState("");
  const [allowCommit, setAllowCommit] = useState(false);
  const [command, setCommand] = useState("");
  const [terminal, setTerminal] = useState<TerminalResult | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingRoot, setPendingRoot] = useState("");
  const [copiedPath, setCopiedPath] = useState(false);
  const [index, setIndex] = useState<IndexStatus | null>(null);

  useEffect(() => {
    let live = true;
    apiGet<{ root?: string | null }>("/code/workspace").then((body) => {
      if (!live || !body || typeof body.root !== "string") return;
      setRoot(body.root);
      setDraft(body.root);
    }).catch((error: unknown) => { if (live) setMessage(errorText(error) || t("code.unavailable")); });
    return () => { live = false; };
  }, [t]);

  useEffect(() => {
    if (!root) return;
    let live = true;
    apiGet<unknown>("/code/tree").then((body) => { if (live) setNodes(parseProjectTree(body)); }).catch((error: unknown) => { if (live) setMessage(errorText(error) || t("code.unavailable")); });
    apiGet<unknown>("/code/context").then((body) => { if (live) setContext(parseContext(body)); }).catch(() => { if (live) setContext({ paths: [], tokens: 0, budget: 6000, omitted: [] }); });
    apiGet<unknown>("/code/git").then((body) => { if (live) setGit(parseGitView(body)); }).catch((error: unknown) => { if (live) setGit({ ...emptyGitView(), error: errorText(error) }); });
    return () => { live = false; };
  }, [root, t]);

  useEffect(() => {
    if (!root) return;
    let live = true;
    let timer = 0;
    const load = () => {
      apiGet<unknown>("/code/index").then((body) => {
        if (!live) return;
        const parsed = parseIndex(body);
        setIndex(parsed);
        if (!parsed || parsed.state === "error" || parsed.state === "idle") return;
        timer = window.setTimeout(load, parsed.state === "indexing" ? 800 : 4000);
      }).catch(() => { if (live) setIndex(null); });
    };
    load();
    return () => { live = false; window.clearTimeout(timer); };
  }, [root]);

  function saveRoot(next = draft.trim()) {
    if (!next) return;
    setCopiedPath(false);
    setPendingRoot(next);
  }

  async function confirmRoot() {
    const next = pendingRoot.trim();
    if (!next) return;
    setBusy(true);
    try {
      const saved = await apiPost<{ root: string }>("/code/workspace", { root: next, confirmed: true });
      setRoot(saved.root);
      setDraft(saved.root);
      setPendingRoot("");
      setMessage(t("code.savedRoot"));
    } catch (error) {
      setMessage(errorText(error) || t("code.failed"));
    } finally { setBusy(false); }
  }

  async function copyRoot() {
    const copied = await copyText(pendingRoot);
    setCopiedPath(copied);
  }

  async function persistRoot(next: string) {
    setBusy(true);
    setCopiedPath(false);
    try {
      const saved = await apiPost<{ root: string }>("/code/workspace", { root: next, confirmed: true });
      const stored = typeof saved?.root === "string" && saved.root ? saved.root : next;
      setRoot(stored);
      setDraft(stored);
      setPendingRoot("");
      setMessage(t("code.savedRoot"));
    } catch (error) {
      setDraft(next);
      setMessage(errorText(error) || t("code.failed"));
    } finally {
      setBusy(false);
    }
  }

  async function openFolder() {
    if (busy) return;
    const picked = await novaDesktop()?.pickDirectory?.();
    if (!picked) return;
    setDraft(picked);
    await persistRoot(picked);
  }

  async function refreshTree() {
    const listed = await apiGet<unknown>("/code/tree");
    setNodes(parseProjectTree(listed));
  }

  async function refreshGit() {
    try { setGit(parseGitView(await apiGet<unknown>("/code/git"))); }
    catch (error) { setGit({ ...emptyGitView(), error: errorText(error) }); }
  }

  async function openFile(filePath: string) {
    setActivePath(filePath);
    setRenameTo(filePath);
    try {
      const file = await apiGet<{ content?: string }>(`/code/file?path=${encodeURIComponent(filePath)}`);
      setEditor(typeof file.content === "string" ? file.content : "");
    } catch (error) {
      setMessage(errorText(error) || t("code.failed"));
    }
  }

  async function saveFile() {
    if (!activePath) return;
    setBusy(true);
    try {
      await apiPost("/code/file", { action: "write", path: activePath, content: editor, confirmed: true });
      setMessage(t("code.fileSaved"));
      await refreshTree();
    } catch (error) {
      setMessage(errorText(error) || t("code.failed"));
    } finally { setBusy(false); }
  }

  async function createFile(event: FormEvent) {
    event.preventDefault();
    if (!newPath.trim()) return;
    setBusy(true);
    try {
      await apiPost("/code/file", { action: "create", path: newPath.trim(), content: "", confirmed: true });
      setMessage(t("code.fileSaved"));
      setNewPath("");
      await refreshTree();
    } catch (error) {
      setMessage(errorText(error) || t("code.failed"));
    } finally { setBusy(false); }
  }

  async function renameFile(event: FormEvent) {
    event.preventDefault();
    if (!activePath || !renameTo.trim() || renameTo.trim() === activePath) return;
    if (!window.confirm(t("code.confirmRename"))) return;
    setBusy(true);
    try {
      const renamed = await apiPost<{ path: string }>("/code/file", { action: "rename", path: activePath, to: renameTo.trim(), confirmed: true });
      setActivePath(renamed.path);
      setRenameTo(renamed.path);
      setMessage(t("code.fileRenamed"));
      await refreshTree();
    } catch (error) {
      setMessage(errorText(error) || t("code.failed"));
    } finally { setBusy(false); }
  }

  async function deleteFile() {
    if (!activePath || !window.confirm(t("code.confirmDelete"))) return;
    setBusy(true);
    try {
      await apiPost("/code/file", { action: "delete", path: activePath, confirmed: true });
      setActivePath("");
      setEditor("");
      setMessage(t("code.fileDeleted"));
      await refreshTree();
    } catch (error) {
      setMessage(errorText(error) || t("code.failed"));
    } finally { setBusy(false); }
  }

  function revertEditor() {
    if (!activePath) return;
    if (!window.confirm(t("workbench.diff.revertConfirm"))) return;
    void openFile(activePath);
    setMessage(t("workbench.diff.reverted"));
  }

  const fileNonce = bench.fileRequest?.nonce ?? 0;
  const requestedFile = bench.fileRequest?.path ?? "";
  const taskNonce = bench.taskRequest?.nonce ?? 0;
  const requestedTask = bench.taskRequest?.text ?? "";
  useEffect(() => {
    if (!root || !fileNonce || !requestedFile) return;
    void openFile(requestedFile);
  }, [root, fileNonce, requestedFile]);
  useEffect(() => {
    if (!taskNonce || !requestedTask) return;
    setTask(requestedTask);
  }, [taskNonce, requestedTask]);
  useEffect(() => {
    bench.setOutline(activePath, outlineLines(editor));
  }, [activePath, editor, bench.setOutline]);

  async function toggleContext(filePath: string, checked: boolean) {
    const paths = checked ? [...context.paths, filePath] : context.paths.filter((item) => item !== filePath);
    try {
      const saved = parseContext(await apiPost<unknown>("/code/context", { paths, confirmed: true }));
      setContext(saved);
    } catch (error) {
      setMessage(errorText(error) || t("code.failed"));
    }
  }

  async function start() {
    if (!root || !task.trim() || !window.confirm(allowCommit ? t("code.confirmRunCommit") : t("code.confirmRun"))) return;
    setBusy(true);
    setMessage(t("code.running"));
    try {
      const payload: { task: string; confirmed: true; allowCommit?: true } = { task: task.trim(), confirmed: true };
      if (allowCommit) payload.allowCommit = true;
      const result = await apiPost<RunResult>("/code/run", payload);
      setRun(result);
      setMessage(result.finished ? t("code.done") : result.summary);
      await refreshTree();
      await refreshGit();
    } catch (error) {
      setMessage(errorText(error) || t("code.failed"));
    } finally { setBusy(false); notifyBudgetChanged(); }
  }

  async function runShell(event: FormEvent) {
    event.preventDefault();
    const requested = command.trim();
    if (!root || !requested) return;
    setBusy(true);
    try {
      const plan = await apiPost<{ command?: string; risk?: string }>("/code/plan", { command: requested });
      if (!plan || !isRisk(plan.risk) || typeof plan.command !== "string") {
        setMessage(t("code.failed"));
        return;
      }
      if (!window.confirm(t(`code.confirmCommand.${plan.risk}`, { command: plan.command }))) {
        setMessage(t("code.commandCancelled"));
        return;
      }
      const result = await apiPost<{ command: string; exitCode: number | null; output: string; risk?: string; timedOut?: boolean }>("/code/exec", {
        command: plan.command,
        confirmed: true,
        risk: plan.risk,
      });
      setTerminal({
        command: result.command,
        exitCode: result.exitCode,
        output: result.output,
        risk: isRisk(result.risk) ? result.risk : plan.risk,
        timedOut: result.timedOut === true,
      });
      setMessage(t("code.commandDone"));
      await refreshTree();
      await refreshGit();
    } catch (error) {
      setMessage(errorText(error) || t("code.failed"));
    } finally { setBusy(false); }
  }

  async function suggestCommit() {
    if (!root || !git.files.length || !window.confirm(t("code.confirmSuggest"))) return;
    setBusy(true);
    try {
      const suggested = await apiPost<{ message?: string }>("/code/git/message", { confirmed: true });
      if (typeof suggested.message === "string") setCommitMessage(suggested.message);
      setMessage(t("code.suggestReady"));
    } catch (error) {
      setMessage(errorText(error) || t("code.failed"));
    } finally { setBusy(false); notifyBudgetChanged(); }
  }

  async function commitChanges(event: FormEvent) {
    event.preventDefault();
    const text = commitMessage.trim();
    if (!root || !text || !git.files.length) return;
    const files = git.files.slice(0, 8).map((file) => file.path).join(", ");
    if (!window.confirm(t("code.confirmCommit", { message: text, files }))) return;
    setBusy(true);
    try {
      const committed = await apiPost<{ hash: string; message: string }>("/code/git/commit", { message: text, confirmed: true });
      setCommitMessage("");
      setMessage(t("code.committed", { hash: committed.hash }));
      await refreshGit();
      await refreshTree();
    } catch (error) {
      setMessage(errorText(error) || t("code.failed"));
    } finally { setBusy(false); }
  }

  const field = "mt-1.5 w-full border border-line bg-page px-2 py-1.5 font-mono text-[13px] text-ink outline-none focus:border-sky/50";
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="code-agent">
      <div className="grid min-h-0 flex-1 grid-cols-1 min-[1100px]:grid-cols-[minmax(320px,400px)_minmax(0,1fr)]">
        <aside className="flex min-h-0 flex-col border-b border-line bg-panel min-[1100px]:border-b-0 min-[1100px]:border-r">
          <form onSubmit={(event) => { event.preventDefault(); void saveRoot(); }} className="border-b border-line px-3 py-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[13px] font-medium text-ink">{t("code.library")}</h2>
              <button type="button" className={btn.ghost} data-testid="code-open-folder" disabled={busy} onClick={() => void openFolder()}>{t("code.openFolder")}</button>
            </div>
            <div className="mt-2">
              <div className="flex items-center gap-1.5 text-[13px] text-ink-body">
                <span>{t("code.workspace")}</span>
                <InfoTip testId="workspace-hint" label={t("code.hint")} text={t("code.workspaceHint")} />
              </div>
              <textarea rows={2} aria-label={t("code.workspace")} className={`${field} min-h-16 cursor-pointer whitespace-pre-wrap break-all`} data-testid="code-workspace" value={draft} onChange={(event) => setDraft(event.target.value)} onClick={() => void openFolder()} placeholder="C:\\dev\\mein-projekt" />
            </div>
            <button className={`${btn.primary} mt-3`} disabled={busy || !draft.trim()}>{t("code.saveWorkspace")}</button>
            {!root && <p className="mt-2 text-[13px] text-ink-body">{t("code.noRoot")}</p>}
          </form>
          <div className="px-3 py-2 text-[13px] font-medium text-ink">{t("code.files")}</div>
          <label className="block px-3 pb-2 text-[12px] text-ink-3">{t("code.filter")}
            <input className="mt-1 w-full border border-line bg-page px-2 py-1 font-mono text-[12px] text-ink outline-none" data-testid="code-file-filter" value={fileFilter} onChange={(event) => setFileFilter(event.target.value)} />
          </label>
          {index && index.state !== "idle" && (
            <p role="status" data-testid="workspace-index-status" className="px-3 pb-2 text-[12px] text-ink-3">
              {index.state === "indexing" ? t("code.indexing") : index.state === "error" ? t("code.indexFailed") : t("code.indexed", { count: index.files })}
            </p>
          )}
          <p className="px-3 pb-2 text-[13px] leading-5 text-ink-body" data-testid="code-context-meter">{t("code.contextTokens", { tokens: context.tokens, budget: context.budget })}{context.omitted.length ? ` · ${t("code.contextOmitted", { count: context.omitted.length })}` : ""}</p>
          {root && <GitPanel git={git} message={commitMessage} busy={busy} onMessage={setCommitMessage} onSuggest={() => void suggestCommit()} onCommit={(event) => void commitChanges(event)} onRefresh={() => void refreshGit()} />}
          <ProjectExplorer nodes={nodes} activePath={activePath} context={context.paths} changes={Object.fromEntries(git.files.map((file) => [file.path, file.status]))} query={fileFilter} onOpen={(filePath) => void openFile(filePath)} onToggle={(filePath, checked) => void toggleContext(filePath, checked)} />
          {!nodes.length && <p className="px-3 pb-3 text-[13px] text-ink-body">{t("code.noFiles")}</p>}
          <form onSubmit={(event) => void createFile(event)} className="border-t border-line px-3 py-3">
            <label className="block text-[13px] text-ink-body">{t("code.newFile")}
              <input className={field} data-testid="code-new-file" value={newPath} onChange={(event) => setNewPath(event.target.value)} placeholder="src/Note.tsx" />
            </label>
            <button className={`${btn.ghost} mt-2`} disabled={busy || !root || !newPath.trim()}>{t("code.createFile")}</button>
          </form>
        </aside>
        <section className="flex min-h-0 flex-col">
          <div className="border-b border-line px-4 py-3">
            <div>
              <div className="flex items-center gap-1.5 text-[13px] text-ink-body">
                <span>{t("code.task")}</span>
                <InfoTip testId="task-hint" label={t("code.hint")} text={t("code.description")} />
              </div>
              <textarea aria-label={t("code.task")} className={`${field} min-h-16`} data-testid="code-task" maxLength={4000} value={task} onChange={(event) => setTask(event.target.value)} placeholder={t("code.taskPlaceholder")} />
            </div>
            <label className="mt-2 flex items-center gap-2 text-[13px] text-ink-body">
              <input type="checkbox" data-testid="code-allow-commit" checked={allowCommit} onChange={(event) => setAllowCommit(event.target.checked)} />
              {t("code.allowCommit")}
            </label>
            <div className="mt-2 flex items-center gap-3">
              <button className={btn.primary} data-testid="code-run" disabled={busy || !root || !task.trim()} onClick={() => void start()}>{t("code.run")}</button>
              <p role="status" className="truncate text-[13px] text-ink-body">{message}</p>
            </div>
            <BudgetNotice className="mt-2" />
          </div>
          {activePath ? (
            <form onSubmit={(event) => void renameFile(event)} className="flex flex-wrap items-end gap-2 border-b border-line px-4 py-3">
              <label className="min-w-48 flex-1 text-[13px] text-ink-body">{t("code.renameFile")}
                <input className={field} data-testid="code-rename" value={renameTo} onChange={(event) => setRenameTo(event.target.value)} />
              </label>
              <button className={btn.ghost} disabled={busy}>{t("code.renameAction")}</button>
              <button type="button" className={btn.ghost} disabled={busy} onClick={() => void deleteFile()}>{t("code.deleteFile")}</button>
            </form>
          ) : null}
          <div className="min-h-0 flex-1 overflow-auto px-4 py-3">
            <DiffReviewBar
              files={[...new Set([...git.files.map((file) => file.path), ...(run?.changes.map((change) => change.path) ?? [])])]}
              activePath={activePath}
              onOpen={(filePath) => void openFile(filePath)}
              onReload={revertEditor}
              onKeep={() => setMessage(t("workbench.diff.kept"))}
            />
            {activePath ? (
              <>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="truncate font-mono text-[13px] text-ink">{activePath}</h2>
                  <button type="button" className={btn.primary} data-testid="code-save-file" disabled={busy} onClick={() => void saveFile()}>{t("code.saveFile")}</button>
                </div>
                <textarea className={`${field} min-h-40`} data-testid="code-editor" value={editor} onChange={(event) => setEditor(event.target.value)} />
              </>
            ) : null}
            {run && (
              <>
                <p className="mt-4 text-[13px] font-medium text-ink">{t("code.summary")}</p>
                <p className="mt-1 text-[13px] leading-5 text-ink-body" data-testid="code-summary">{run.summary}</p>
                {run.corrections ? <p className="mt-1 text-[13px] text-ink-body">{t("code.corrections", { count: run.corrections })}</p> : null}
                {run.commit?.hash ? <p className="mt-1 font-mono text-[13px] text-ink" data-testid="code-agent-commit">{t("code.agentCommit", { hash: run.commit.hash })} {run.commit.message}</p> : null}
                <h3 className="mt-4 text-[13px] font-medium text-ink">{t("code.steps")}</h3>
                <ul className="mt-1 space-y-1 font-mono text-[13px] text-ink-body">{run.steps.map((step, index) => <li key={`${step.action}-${index}`}>{step.ok ? "✓" : "×"} {step.action}: {step.detail}</li>)}</ul>
                <h3 className="mt-4 text-[13px] font-medium text-ink">{t("code.changes")}</h3>
                {!run.changes.length && <p className="mt-1 text-[13px] text-ink-body">{t("code.noChanges")}</p>}
                {run.changes.map((change) => (
                  <article key={change.path} className="mt-3 border border-line" data-testid={`code-change-${change.path}`}>
                    <div className="flex items-center justify-between border-b border-line bg-panel px-3 py-1.5">
                      <strong className="font-mono text-[13px] font-medium text-ink">{change.path}</strong>
                      <span className="font-mono text-[12px] text-ink-body">+{change.added} / -{change.removed}</span>
                    </div>
                    <pre className="overflow-auto whitespace-pre-wrap px-3 py-2 font-mono text-[13px] leading-5 text-ink-body">{change.preview}</pre>
                  </article>
                ))}
              </>
            )}
          </div>
        </section>
      </div>
      <section className="max-h-64 shrink-0 overflow-auto border-t border-line bg-panel px-4 py-2 font-mono text-[13px] leading-5 text-ink-body" aria-label={t("code.terminal")}>
        <form onSubmit={(event) => void runShell(event)} className="flex flex-wrap items-end gap-2">
          <div className="min-w-56 flex-1">
            <div className="flex items-center gap-1.5 text-[13px] text-ink">
              <span>{t("code.terminal")}</span>
              <InfoTip testId="terminal-hint" label={t("code.hint")} text={t("code.commandHint")} />
            </div>
            <input aria-label={t("code.terminal")} className={`${field} mt-1`} data-testid="code-command" maxLength={240} spellCheck={false} autoComplete="off" value={command} onChange={(event) => setCommand(event.target.value)} placeholder={t("code.commandPlaceholder")} />
          </div>
          <button className={btn.primary} data-testid="code-command-run" disabled={busy || !root || !command.trim()}>{t("code.runCommand")}</button>
        </form>
        {terminal && (
          <article className="mt-2" data-testid="code-command-output">
            <p className={terminal.risk === "install" ? "text-err" : terminal.risk === "build" ? "text-warn" : "text-ink"}>
              {t(`code.risk.${terminal.risk}`)} · {terminal.command} · {terminal.timedOut ? t("code.timedOut") : terminal.exitCode === 0 ? "0" : t("code.testFailed", { code: terminal.exitCode ?? "—" })}
            </p>
            <pre className="whitespace-pre-wrap text-ink-body">{terminal.output || "—"}</pre>
          </article>
        )}
        <p className="mt-2 text-[13px] font-medium text-ink">{t("code.tests")}</p>
        {run?.tests.map((result) => (
          <article key={result.command} className="mt-1">
            <p className={result.exitCode === 0 ? "text-ink" : "text-err"}>{result.command} · {result.exitCode === 0 ? result.exitCode : t("code.testFailed", { code: result.exitCode ?? "—" })}</p>
            <pre className="whitespace-pre-wrap text-ink-body">{result.output}</pre>
          </article>
        ))}
        {!run?.tests.length && <p className="mt-1 text-ink-body">—</p>}
      </section>
      {pendingRoot && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" role="presentation">
          <div role="dialog" aria-modal="true" aria-labelledby="workspace-grant-title" className="max-h-[calc(100vh-2rem)] w-[min(720px,calc(100vw-2rem))] overflow-y-auto border border-line bg-panel p-5" data-testid="workspace-grant">
            <h2 id="workspace-grant-title" className="text-[15px] font-medium text-ink">{t("code.confirmTitle")}</h2>
            <p className="mt-2 text-[13px] leading-5 text-ink-2">{t("code.confirmRoot")}</p>
            <label className="mt-4 block text-[13px] text-ink-2">{t("code.workspace")}
              <textarea readOnly rows={3} className="mt-1.5 w-full whitespace-pre-wrap break-all border border-line bg-page px-3 py-2 font-mono text-[13px] leading-5 text-ink outline-none" data-testid="workspace-grant-path" value={pendingRoot} onFocus={(event) => event.currentTarget.select()} />
            </label>
            <button type="button" className={`${btn.ghost} mt-2`} onClick={() => void copyRoot()}>{copiedPath ? t("code.copiedPath") : t("code.copyPath")}</button>
            <ul className="mt-4 list-disc space-y-1 pl-5 text-[13px] leading-5 text-ink-2">
              <li>{t("code.rightsRead")}</li>
              <li>{t("code.rightsWrite")}</li>
              <li>{t("code.rightsRun")}</li>
            </ul>
            <div className="mt-5 flex flex-wrap gap-2">
              <button type="button" className={btn.primary} data-testid="workspace-grant-confirm" disabled={busy} onClick={() => void confirmRoot()}>{t("code.grant")}</button>
              <button type="button" className={btn.ghost} disabled={busy} onClick={() => setPendingRoot("")}>{t("chat.cancel")}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
