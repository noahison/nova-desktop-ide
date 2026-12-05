import { useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { apiPost } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { btn } from "@/components/nova/primitives";
import PanelEmpty, { panelAction } from "@/components/nova/workbench/PanelEmpty";

interface BrowserResult { answer: string; steps: string[] }

function parseResult(value: unknown): BrowserResult | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (typeof item.answer !== "string") return null;
  const steps = Array.isArray(item.steps) ? item.steps.flatMap((step) => typeof step === "string" ? [step] : []) : [];
  return { answer: item.answer, steps };
}

export default function BrowserTask() {
  const { t } = useTranslation();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [task, setTask] = useState("");
  const [result, setResult] = useState<BrowserResult | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function send(event: FormEvent) {
    event.preventDefault();
    const text = task.trim();
    if (!text || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const body = parseResult(await apiPost<unknown>("/browser/task", { task: text }));
      if (!body) throw new Error(t("workbench.dock.unavailable"));
      setResult(body);
    } catch (error) {
      setMessage(errorText(error) || t("workbench.dock.unavailable"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col" data-testid="live-browser" aria-label={t("workbench.browser.title")}>
      <h2 className="text-[13px] font-medium text-ink">{t("workbench.browser.title")}</h2>
      <p className="mt-1 max-w-2xl text-[13px] leading-5 text-ink-2">{t("workbench.browser.body")}</p>
      <form onSubmit={(event) => void send(event)} className="mt-3 max-w-2xl">
        <label className="block text-[13px] text-ink-2">{t("workbench.browser.task")}
          <textarea ref={fieldRef} className="mt-1.5 min-h-24 w-full resize-none bg-transparent px-0 py-1.5 font-mono text-[13px] text-ink outline-none" data-testid="browser-task" maxLength={2000} value={task} onChange={(event) => setTask(event.target.value)} />
        </label>
        <button className={`${btn.primary} mt-2`} data-testid="browser-send" disabled={busy || !task.trim()}>{t("workbench.browser.send")}</button>
      </form>
      {message ? <p role="alert" className="mt-3 text-[13px] text-err">{message}</p> : null}
      <div className="mt-4 min-h-0 flex-1">
        {!result ? (
          <PanelEmpty
            testId="browser-empty"
            title={t("workbench.empty.browserTitle")}
            body={t("workbench.empty.browserBody")}
            action={<button type="button" className={panelAction} onClick={() => fieldRef.current?.focus()}>{t("workbench.empty.writeTask")}</button>}
          />
        ) : (
          <article>
            <p className="whitespace-pre-wrap text-[13px] leading-5 text-ink">{result.answer}</p>
            {result.steps.length > 0 ? (
              <>
                <h3 className="mt-3 text-[13px] font-medium text-ink">{t("workbench.browser.steps")}</h3>
                <ol className="mt-1 list-decimal space-y-1 pl-5 font-mono text-[12px] text-ink-2">
                  {result.steps.map((step, index) => <li key={`${index}-${step.slice(0, 24)}`}>{step}</li>)}
                </ol>
              </>
            ) : null}
          </article>
        )}
      </div>
    </section>
  );
}
