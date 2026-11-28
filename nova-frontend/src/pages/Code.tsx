import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { apiGet, apiPost } from "@/lib/api";
import { Bento, CardHead } from "@/components/nova/visual";
import { PageHeader, btn } from "@/components/nova/primitives";

interface FileEntry { path: string; bytes: number }
interface Change { path: string; added: number; removed: number; preview: string }
interface TestResult { command: string; exitCode: number | null; output: string }
interface RunResult { summary: string; finished: boolean; steps: { action: string; detail: string; ok: boolean }[]; changes: Change[]; tests: TestResult[] }

export default function CodeAgent() {
  const { t } = useTranslation();
  const [draft, setDraft] = useState("");
  const [root, setRoot] = useState("");
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [task, setTask] = useState("");
  const [run, setRun] = useState<RunResult | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    apiGet<{ root?: string | null }>("/code/workspace").then((body) => {
      if (!live || !body || typeof body.root !== "string") return;
      setRoot(body.root);
      setDraft(body.root);
    }).catch((error: unknown) => { if (live) setMessage(error instanceof Error ? error.message : t("code.unavailable")); });
    return () => { live = false; };
  }, [t]);

  useEffect(() => {
    if (!root) return;
    let live = true;
    apiGet<{ files?: FileEntry[] }>("/code/scan").then((body) => {
      if (live && Array.isArray(body?.files)) setFiles(body.files);
    }).catch((error: unknown) => { if (live) setMessage(error instanceof Error ? error.message : t("code.unavailable")); });
    return () => { live = false; };
  }, [root, t]);

  async function saveRoot(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim() || !window.confirm(t("code.confirmRoot"))) return;
    setBusy(true);
    try {
      const saved = await apiPost<{ root: string }>("/code/workspace", { root: draft.trim(), confirmed: true });
      setRoot(saved.root);
      setDraft(saved.root);
      setMessage(t("code.savedRoot"));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("code.failed"));
    } finally { setBusy(false); }
  }

  async function start() {
    if (!root || !task.trim() || !window.confirm(t("code.confirmRun"))) return;
    setBusy(true);
    setMessage(t("code.running"));
    try {
      const result = await apiPost<RunResult>("/code/run", { task: task.trim(), confirmed: true });
      setRun(result);
      setMessage(result.finished ? t("code.done") : result.summary);
      const listed = await apiGet<{ files?: FileEntry[] }>("/code/scan");
      if (Array.isArray(listed.files)) setFiles(listed.files);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("code.failed"));
    } finally { setBusy(false); }
  }

  const field = "mt-2 w-full rounded-lg border border-line bg-page p-3 text-ink";
  return (
    <div className="space-y-6">
      <PageHeader title={t("nav.code")} description={t("code.description")} />
      <p role="status" className="text-ink-2">{message}</p>
      <div className="grid gap-4 lg:grid-cols-2">
        <Bento>
          <CardHead title={t("code.workspace")} />
          <p className="text-sm text-ink-3">{t("code.workspaceHint")}</p>
          <form onSubmit={(event) => void saveRoot(event)} className="mt-4 space-y-4">
            <label className="block">{t("code.workspace")}
              <input className={field} data-testid="code-workspace" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="C:\\dev\\mein-projekt" />
            </label>
            <button className={btn.primary} disabled={busy || !draft.trim()}>{t("code.saveWorkspace")}</button>
          </form>
          {!root && <p className="mt-4 text-sm text-ink-3">{t("code.noRoot")}</p>}
        </Bento>
        <Bento>
          <CardHead title={t("code.files")} />
          <ul className="max-h-64 space-y-2 overflow-auto text-sm">
            {files.slice(0, 40).map((file) => <li key={file.path} className="font-mono text-ink-2">{file.path}</li>)}
          </ul>
          {!files.length && <p className="text-sm text-ink-3">{t("code.noFiles")}</p>}
        </Bento>
      </div>
      <Bento>
        <CardHead title={t("code.task")} />
        <label className="block">{t("code.task")}
          <textarea className={field} data-testid="code-task" maxLength={4000} value={task} onChange={(event) => setTask(event.target.value)} placeholder={t("code.taskPlaceholder")} />
        </label>
        <button className={`${btn.primary} mt-4`} data-testid="code-run" disabled={busy || !root || !task.trim()} onClick={() => void start()}>{t("code.run")}</button>
      </Bento>
      {run && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Bento>
            <CardHead title={t("code.summary")} />
            <p data-testid="code-summary">{run.summary}</p>
            <h3 className="mt-4 text-sm font-medium">{t("code.steps")}</h3>
            <ul className="mt-2 space-y-1 text-sm text-ink-2">{run.steps.map((step, index) => <li key={`${step.action}-${index}`}>{step.ok ? "✓" : "×"} {step.action}: {step.detail}</li>)}</ul>
          </Bento>
          <Bento>
            <CardHead title={t("code.changes")} />
            {!run.changes.length && <p className="text-sm text-ink-3">{t("code.noChanges")}</p>}
            {run.changes.map((change) => (
              <article key={change.path} className="mb-4" data-testid={`code-change-${change.path}`}>
                <strong className="font-mono text-sm">{change.path}</strong>
                <p className="text-xs text-ink-3">+{change.added} / -{change.removed}</p>
                <pre className="mt-2 overflow-auto whitespace-pre-wrap text-xs text-ink-2">{change.preview}</pre>
              </article>
            ))}
            <h3 className="mt-2 text-sm font-medium">{t("code.tests")}</h3>
            {run.tests.map((result) => (
              <article key={result.command} className="mt-2">
                <p className="font-mono text-sm">{result.command} · {result.exitCode}</p>
                <pre className="mt-1 overflow-auto whitespace-pre-wrap text-xs text-ink-2">{result.output}</pre>
              </article>
            ))}
          </Bento>
        </div>
      )}
    </div>
  );
}
