import { useState } from "react";
import { useTranslation } from "react-i18next";

export interface ModelOption {
  id: string;
  label: string;
  bytes: number;
  fits: boolean;
  recommended: boolean;
}

const COPY: Record<string, string> = {
  "qwen2.5-3b-instruct": "runtime.model3b",
  "qwen2.5-7b-instruct": "runtime.model7b",
};

export function parseModels(value: unknown): ModelOption[] {
  if (!Array.isArray(value)) return [];
  const models: ModelOption[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    if (typeof item.id !== "string" || typeof item.label !== "string" || typeof item.bytes !== "number") continue;
    models.push({
      id: item.id,
      label: item.label,
      bytes: item.bytes,
      fits: item.fits === true,
      recommended: item.recommended === true,
    });
  }
  return models;
}

function gib(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  return `${(bytes / (1024 ** 3)).toFixed(1)} GB`;
}

export function LocalModelChoices({ models, selectedId, onSelect }: { models: ModelOption[]; selectedId: string | null; onSelect: (id: string) => Promise<void> | void }) {
  const { t } = useTranslation();
  const [pending, setPending] = useState(false);
  if (models.length === 0) return null;
  async function choose(id: string) {
    if (pending || id === selectedId) return;
    setPending(true);
    try { await onSelect(id); }
    catch { /* the previous model stays selected */ }
    finally { setPending(false); }
  }
  return (
    <div className="mt-3 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t("runtime.modelChoose")} data-testid="local-model-choices">
      {models.map((model) => {
        const selected = selectedId === model.id;
        return (
          <button
            key={model.id}
            type="button"
            role="radio"
            aria-checked={selected}
            data-testid={`local-model-${model.id}`}
            disabled={!model.fits || pending}
            onClick={() => void choose(model.id)}
            className={`rounded-md border px-3 py-3 text-left disabled:opacity-40 ${selected ? "border-ink bg-ink text-page" : "border-line bg-page text-ink hover:bg-raised"}`}
          >
            <span className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-[13px] font-medium">{model.label}</span>
              <span className={`font-mono text-[12px] ${selected ? "text-page/80" : "text-ink-body"}`}>{gib(model.bytes)}</span>
            </span>
            <span className={`mt-1 block text-[13px] leading-5 ${selected ? "text-page/80" : "text-ink-body"}`}>{t(COPY[model.id] ?? "runtime.modelFallback")}</span>
            {model.recommended ? <span className={`mt-2 block text-[12px] ${selected ? "text-page/80" : "text-ink-body"}`}>{t("runtime.modelSuggested")}</span> : null}
            {model.fits ? null : <span className="mt-2 block text-[12px] leading-5 text-ink-body">{t("runtime.modelTight")}</span>}
          </button>
        );
      })}
    </div>
  );
}
