import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { describeModel, formatGigabytes, type MachineMemory, type ModelFacts, type ModelFit, type ModelSource } from "@/components/nova/model-facts";
import { catalogDescription, findCatalog } from "@/components/nova/models-catalog";
import { cn } from "@/lib/utils";

export function ModelEntry({
  model,
  machine,
  selected = false,
  disabled = false,
  action,
  onChoose,
}: {
  model: ModelSource;
  machine: MachineMemory;
  selected?: boolean;
  disabled?: boolean;
  action?: string;
  onChoose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const rowRef = useRef<HTMLDivElement>(null);
  const infoRef = useRef<HTMLButtonElement>(null);
  const [hover, setHover] = useState(false);
  const [info, setInfo] = useState(false);
  const facts = describeModel(model, machine);
  const place = (rect: DOMRect) => ({
    top: Math.min(rect.bottom + 6, window.innerHeight - 280),
    left: Math.max(8, Math.min(rect.left, window.innerWidth - 340)),
  });
  const [box, setBox] = useState({ top: 0, left: 0 });

  useEffect(() => {
    if (!info) return;
    const close = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (infoRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest("[data-model-info]")) return;
      setInfo(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setInfo(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [info]);

  function showInfo() {
    const rect = infoRef.current?.getBoundingClientRect() ?? rowRef.current?.getBoundingClientRect();
    if (rect) setBox(place(rect));
    setHover(false);
    setInfo(true);
  }

  return (
    <div
      ref={rowRef}
      className="flex items-center gap-1"
      data-testid={`model-row-${model.id}`}
    >
      <button
        type="button"
        role="option"
        aria-selected={selected}
        disabled={disabled}
        className={cn("min-w-0 flex-1 cursor-pointer truncate px-3 py-1.5 text-left font-mono text-[12px] disabled:cursor-default disabled:opacity-40", selected ? "bg-amber-dim text-amber" : "text-ink hover:bg-raised")}
        onClick={onChoose}
      >
        {model.label}
      </button>
      <button
        ref={infoRef}
        type="button"
        aria-label={t("library.facts.info")}
        data-testid={`model-info-${model.id}`}
        className="h-6 w-6 shrink-0 cursor-pointer rounded-full border border-line font-serif text-[12px] italic text-ink-2 hover:bg-raised hover:text-ink"
        onMouseEnter={(event) => {
          setBox(place(event.currentTarget.getBoundingClientRect()));
          setHover(true);
        }}
        onMouseLeave={() => setHover(false)}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          event.preventDefault();
          if (info) setInfo(false);
          else showInfo();
        }}
      >
        i
      </button>
      {action ? (
        <button type="button" className="h-6 shrink-0 cursor-pointer px-1.5 text-[11px] text-amber disabled:opacity-40" disabled={disabled} onClick={onChoose}>{action}</button>
      ) : null}
      {hover && !info ? <FactCard testId="model-tooltip" facts={facts} model={model} machine={machine} language={i18n.language} box={box} compact /> : null}
      {info ? <FactCard testId="model-detail" facts={facts} model={model} machine={machine} language={i18n.language} box={box} /> : null}
    </div>
  );
}

function FactCard({
  testId,
  facts,
  model,
  machine,
  language,
  box,
  compact = false,
}: {
  testId: string;
  facts: ModelFacts;
  model: ModelSource;
  machine: MachineMemory;
  language: string;
  box: { top: number; left: number };
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const listed = findCatalog(model.id);
  const amount = facts.memoryKind === "cloud"
    ? t("library.facts.cloudMemory")
    : facts.memoryBytes === null
      ? t("library.facts.memoryUnknown")
      : t("library.facts.memory", {
        amount: formatGigabytes(facts.memoryBytes, language),
        kind: t(facts.memoryKind === "vram" ? "library.facts.vram" : "library.facts.ram"),
      });
  const fitClass: Record<ModelFit, string> = {
    ok: "text-emerald-400",
    tight: "text-amber",
    over: "text-red-400",
    unknown: "text-ink-3",
  };
  const card = (
    <div
      data-testid={testId}
      data-model-info={compact ? undefined : "open"}
      className={cn("fixed z-[90] border border-line bg-panel p-2.5 shadow-[0_12px_40px_rgba(0,0,0,0.45)]", compact ? "pointer-events-none w-64" : "z-[100] w-80")}
      style={{ top: box.top, left: box.left }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="rounded-sm border border-line px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-ink-2">{t(`library.facts.focus.${facts.focus}`)}</span>
        <span className={cn("text-[12px] font-medium", fitClass[facts.fit])}>{t(`library.facts.fit.${facts.fit}`)}</span>
      </div>
      <p className="mt-1.5 text-[12px] text-ink">{t("library.facts.memoryLabel")}: {amount}</p>
      {facts.intelligence !== null ? <p className="text-[12px] text-ink">{t("library.facts.intelligence", { score: facts.intelligence })}</p> : null}
      {compact ? null : (
        <div className="mt-2 space-y-1.5 text-[12px] leading-5 text-ink-2">
          <p>{catalogDescription(model.id, language) ?? t(facts.aboutKey, { size: model.label })}</p>
          {listed ? <p>{t("library.facts.vendor", { name: listed.vendor })}</p> : null}
          {listed ? <p className="break-all font-mono text-[11px] text-ink-3">{listed.repo}</p> : null}
          <p>
            {facts.paramsBillion ? t("library.facts.params", { params: facts.paramsBillion }) : t("library.facts.paramsUnknown")}
            {facts.quant ? ` · ${t("library.facts.quant", { quant: facts.quant })}` : ""}
            {facts.fileBytes ? ` · ${t("library.facts.file", { size: formatGigabytes(facts.fileBytes, language) })}` : ""}
          </p>
          <p>{machineLine(machine, language, t)}</p>
          <p>{t(`library.facts.compat.${facts.fit}`)}</p>
          {facts.intelligence !== null ? <p className="text-ink-3">{t("library.facts.note")}</p> : null}
        </div>
      )}
    </div>
  );
  return createPortal(card, document.body);
}

function machineLine(machine: MachineMemory, language: string, t: ReturnType<typeof useTranslation>["t"]): string {
  if (!machine.ramBytes) return t("library.facts.machineUnknown");
  const vram = machine.vramBytes ? t("library.facts.machineVram", { vram: formatGigabytes(machine.vramBytes, language) }) : "";
  return t("library.facts.machine", { ram: formatGigabytes(machine.ramBytes, language), vram });
}
