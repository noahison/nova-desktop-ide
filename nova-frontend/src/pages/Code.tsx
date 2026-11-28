import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { apiGet, apiPost } from "@/lib/api";
import { btn } from "@/components/nova/primitives";
import BudgetNotice from "@/components/nova/BudgetNotice";
import { notifyBudgetChanged } from "@/lib/budget";
import { errorText } from "@/lib/errors";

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
    }).catch((error: unknown) => { if (live) setMessage(errorText(error) || t("code.unavailable")); });
    return () => { live = false; };
  }, [t]);

  useEffect(() => {
    if (!root) return;
    let live = true;
    apiGet<{ files?: FileEntry[] }>("/code/scan").then((body) => {
      if (live && Array.isArray(body?.files)) setFiles(body.files);
    }).catch((error: unknown) => { if (live) setMessage(errorText(error) || t("code.unavailable")); });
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
      setMessage(errorText(error) || t("code.failed"));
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
      setMessage(errorText(error) || t("code.failed"));
    } finally { setBusy(false); notifyBudgetChanged(); }
  }

  const field = "mt-1.5 w-full border border-line bg-page px-2 py-1.5 font-mono text-[12px] text-ink outline-none focus:border-sky/50";
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="code-agent">
      <div className="grid min-h-0 flex-1 grid-cols-[240px_minmax(0,1fr)]">
        <aside className="flex min-h-0 flex-col border-r border-line bg-panel">
          <form onSubmit={(event) => void saveRoot(event)} className="border-b border-line px-3 py-3">
            <label className="block text-[12px] text-ink-2">{t("code.workspace")}
              <input className={field} data-testid="code-workspace" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="C:\\dev\\mein-projekt" />
            </label>
            <p className="mt-2 text-[11px] leading-4 text-ink-3">{t("code.workspaceHint")}</p>
            <button className={`${btn.primary} mt-3`} disabled={busy || !draft.trim()}>{t("code.saveWorkspace")}</button>
            {!root && <p className="mt-2 text-[12px] text-ink-3">{t("code.noRoot")}</p>}
          </form>
          <div className="px-3 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">{t("code.files")}</div>
          <ul className="min-h-0 flex-1 overflow-auto pb-3">
            {files.slice(0, 40).map((file) => <li key={file.path} className="truncate px-3 py-1 font-mono text-[12px] text-ink-2 hover:bg-raised">{file.path}</li>)}
          </ul>
          {!files.length && <p className="px-3 pb-3 text-[12px] text-ink-3">{t("code.noFiles")}</p>}
        </aside>
        <section className="flex min-h-0 flex-col">
          <div className="border-b border-line px-4 py-3">
            <label className="block text-[12px] text-ink-2">{t("code.task")}
              <textarea className={`${field} min-h-16`} data-testid="code-task" maxLength={4000} value={task} onChange={(event) => setTask(event.target.value)} placeholder={t("code.taskPlaceholder")} />
            </label>
            <div className="mt-2 flex items-center gap-3">
              <button className={btn.primary} data-testid="code-run" disabled={busy || !root || !task.trim()} onClick={() => void start()}>{t("code.run")}</button>
              <p role="status" className="truncate text-[12px] text-ink-3">{message}</p>
            </div>
            <BudgetNotice className="mt-2" />
          </div>
          <div className="min-h-0 flex-1 overflow-auto px-4 py-3">
            {run && (
              <>
                <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink-3">{t("code.summary")}</p>
                <p className="mt-1 text-[13px] text-ink" data-testid="code-summary">{run.summary}</p>
                <h3 className="mt-4 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-3">{t("code.steps")}</h3>
                <ul className="mt-1 space-y-1 font-mono text-[12px] text-ink-2">{run.steps.map((step, index) => <li key={`${step.action}-${index}`}>{step.ok ? "✓" : "×"} {step.action}: {step.detail}</li>)}</ul>
                <h3 className="mt-4 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-3">{t("code.changes")}</h3>
                {!run.changes.length && <p className="mt-1 text-[12px] text-ink-3">{t("code.noChanges")}</p>}
                {run.changes.map((change) => (
                  <article key={change.path} className="mt-3 border border-line" data-testid={`code-change-${change.path}`}>
                    <div className="flex items-center justify-between border-b border-line bg-panel px-3 py-1.5">
                      <strong className="font-mono text-[12px] font-medium">{change.path}</strong>
                      <span className="font-mono text-[11px] text-ink-3">+{change.added} / -{change.removed}</span>
                    </div>
                    <pre className="overflow-auto whitespace-pre-wrap px-3 py-2 font-mono text-[12px] leading-5 text-ink-2">{change.preview}</pre>
                  </article>
                ))}
              </>
            )}
            {!run && <p className="text-[13px] text-ink-3">{t("code.description")}</p>}
          </div>
        </section>
      </div>
      <section className="h-36 shrink-0 overflow-auto border-t border-line bg-panel px-4 py-2 font-mono text-[12px] leading-5 text-ink-2" aria-label={t("code.tests")}>
        <p className="text-[10px] uppercase tracking-[0.14em] text-ink-3">{t("code.tests")}</p>
        {run?.tests.map((result) => (
          <article key={result.command} className="mt-1">
            <p>{result.command} · {result.exitCode}</p>
            <pre className="whitespace-pre-wrap text-ink-3">{result.output}</pre>
          </article>
        ))}
        {!run?.tests.length && <p className="mt-1 text-ink-3">—</p>}
      </section>
    </div>
  );
}
