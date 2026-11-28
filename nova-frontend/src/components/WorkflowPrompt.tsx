import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiGet, apiPost } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { btn } from "@/components/nova/primitives";
import DictationButton from "@/components/DictationButton";
import SkillSuggestions from "@/components/SkillSuggestions";
import { parseSkillSuggestions, suggestionsPath, type SkillSuggestion } from "@/lib/skill-suggestions";

export const WORKFLOW_EXAMPLES = [
  "Fasse mir täglich KI-News zusammen",
  "Prüfe regelmäßig neue Dateien im Ordner",
  "Schreibe montags eine kurze Aufgabennotiz",
];
export const INCOMPLETE_WORKFLOW_MESSAGE = "Die KI-Antwort enthielt keinen vollständigen Workflow. Bitte formuliere die Routine genauer.";

export type GeneratedWorkflow = {
  id: string;
  name: string;
  description: string;
  graph: { nodes: { id: string; kind: string; title: string; x: number; y: number; config: Record<string, string> }[]; edges: { source: string; target: string }[] };
  schedule: { scheduleEnabled?: boolean } | null;
  executed: false;
};

function isGenerated(value: unknown): value is GeneratedWorkflow {
  const item = value && typeof value === "object" ? value as Record<string, unknown> : null;
  const graph = item?.graph && typeof item.graph === "object" ? item.graph as Record<string, unknown> : null;
  return !!item && typeof item.id === "string" && typeof item.name === "string" && item.executed === false && !!graph && Array.isArray(graph.nodes) && graph.nodes.length > 0 && Array.isArray(graph.edges) && (item.schedule == null || (typeof item.schedule === "object" && (item.schedule as { scheduleEnabled?: boolean }).scheduleEnabled !== true));
}

function examplesFrom(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export default function WorkflowPrompt({ onSaved }: { onSaved: (workflow: GeneratedWorkflow) => void }) {
  const { t } = useTranslation();
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [routines, setRoutines] = useState<SkillSuggestion[]>([]);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    let live = true;
    const handle = window.setTimeout(() => {
      void apiGet<unknown>(suggestionsPath(prompt))
        .then((body) => { if (live) setRoutines(parseSkillSuggestions(body).filter((item) => item.kind === "routine")); })
        .catch(() => { if (live) setRoutines([]); });
    }, prompt.trim() ? 300 : 0);
    return () => { live = false; window.clearTimeout(handle); };
  }, [prompt]);
  const examples = examplesFrom(t("workflow.examples", { returnObjects: true }));
  function show(error: unknown): string {
    const text = errorText(error);
    if (!text || text === INCOMPLETE_WORKFLOW_MESSAGE) return t("workflow.incomplete");
    return text;
  }
  async function build() {
    const text = prompt.trim();
    if (busy || text.length < 8) { setMessage(t("workflow.tooShort")); return; }
    if (!window.confirm(t("workflow.confirm"))) return;
    setBusy(true); setMessage("");
    try {
      const saved = await apiPost<unknown>("/workflows/generate", { prompt: text });
      if (!isGenerated(saved)) throw new Error(INCOMPLETE_WORKFLOW_MESSAGE);
      setPrompt("");
      setMessage(t("workflow.saved"));
      onSaved(saved);
    } catch (error) {
      setMessage(show(error));
    } finally { setBusy(false); }
  }
  return (
    <section id="workflow-prompt" aria-label={t("workflow.region")} className="border-b border-line bg-panel px-4 py-3" data-testid="workflow-prompt">
      <label className="block text-[13px] font-medium text-ink" htmlFor="workflow-prompt-input">{t("workflow.title")}</label>
      <p className="mb-2 mt-1 text-[13px] text-ink-3">{t("workflow.body")}</p>
      <textarea ref={promptRef} id="workflow-prompt-input" className="min-h-16 w-full border border-line bg-page px-2 py-1.5 font-mono text-[13px] text-ink outline-none focus:border-sky/50" placeholder={t("workflow.placeholder")} maxLength={2000} value={prompt} disabled={busy} onChange={event => setPrompt(event.target.value)} />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {examples.map(example => <button key={example} type="button" className={btn.ghost} disabled={busy} onClick={() => setPrompt(example)}>{example}</button>)}
        <SkillSuggestions items={routines} disabled={busy} onPick={setPrompt} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <DictationButton fieldRef={promptRef} getValue={() => prompt} setValue={setPrompt} maxLength={2000} disabled={busy} />
        <button type="button" className={btn.primary} disabled={busy} aria-busy={busy} onClick={() => void build()}>
          {busy && <span className="inline-block size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />}
          {busy ? t("workflow.building") : t("workflow.build")}
        </button>
        {message && <p role="status" className="text-sm text-ink-2">{message}</p>}
      </div>
    </section>
  );
}
