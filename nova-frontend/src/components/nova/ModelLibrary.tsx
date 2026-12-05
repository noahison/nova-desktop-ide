import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ModelEntry } from "@/components/nova/ModelMeta";
import { catalogFileBytes, filterCatalog, type CatalogFilter, type CatalogModel } from "@/components/nova/models-catalog";
import { parseRuntime, useOptionalRuntime } from "@/components/nova/RuntimeControls";
import { apiPost } from "@/lib/api";
import { errorText } from "@/lib/errors";

interface ScannedFile {
  path: string;
  fileName: string;
  bytes: number;
}

const FILTERS: CatalogFilter[] = ["all", "fit", "coding", "reasoning", "fast"];
const CATALOG_URL = "https://huggingface.co/models?library=gguf&sort=trending";

type DesktopBridge = {
  pickDirectory?: () => Promise<string | null>;
  pickModelFile?: () => Promise<string | null>;
};

type AdoptRuntime = {
  snapshot: { models: { id: string }[]; mode?: string } | null;
  configureModel: (id: string) => Promise<void>;
  choose: (mode: "local" | "byok") => void;
};

function bridge(): DesktopBridge | undefined {
  return (window as Window & { novaDesktop?: DesktopBridge }).novaDesktop;
}

function parseScanned(value: unknown): ScannedFile[] {
  if (!value || typeof value !== "object") return [];
  const files = (value as { files?: unknown }).files;
  if (!Array.isArray(files)) return [];
  return files.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const item = entry as Record<string, unknown>;
    if (typeof item.path !== "string" || typeof item.fileName !== "string" || typeof item.bytes !== "number") return [];
    return [{ path: item.path, fileName: item.fileName, bytes: item.bytes }];
  });
}

export async function adoptListedModel(runtime: AdoptRuntime, body: { url: string; label?: string } | { path: string }): Promise<string> {
  const before = new Set((runtime.snapshot?.models ?? []).map((model) => model.id));
  const next = parseRuntime(await apiPost<unknown>("/inference/models/import", body));
  const added = next?.models.find((model) => !before.has(model.id));
  if (added) {
    await runtime.configureModel(added.id);
    if (runtime.snapshot?.mode !== "local") runtime.choose("local");
  }
  return added?.label ?? "";
}

export default function ModelLibrary() {
  const { t } = useTranslation();
  const runtime = useOptionalRuntime();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [box, setBox] = useState({ top: 0, right: 8 });
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<CatalogFilter>("all");
  const [url, setUrl] = useState("");
  const [scanned, setScanned] = useState<ScannedFile[]>([]);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const hardware = {
    ramBytes: runtime?.snapshot?.hardware?.ramBytes ?? null,
    vramBytes: runtime?.snapshot?.hardware?.vramBytes ?? null,
  };
  const hardwareKnown = Boolean(hardware.ramBytes || hardware.vramBytes);
  const visible = filterCatalog(query, filter, hardware);

  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return;
    const rect = buttonRef.current.getBoundingClientRect();
    setBox({ top: rect.bottom + 4, right: Math.max(8, window.innerWidth - rect.right) });
  }, [open]);

  function reveal(next: boolean) {
    setOpen(next);
  }

  useEffect(() => {
    const openLibrary = () => reveal(true);
    window.addEventListener("nova-open-model-library", openLibrary);
    return () => window.removeEventListener("nova-open-model-library", openLibrary);
  });

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (buttonRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest("[data-model-info]")) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (document.querySelector("[data-model-info]")) return;
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function adopt(body: { url: string; label?: string } | { path: string }) {
    if (!runtime || busy) return;
    setBusy(true);
    setNotice(t("library.busy"));
    try {
      const label = await adoptListedModel(runtime, body);
      setNotice(label || t("library.saved"));
    } catch (error) {
      setNotice(errorText(error) || t("library.failed"));
    } finally {
      setBusy(false);
    }
  }

  async function scanFolder() {
    const directory = await bridge()?.pickDirectory?.();
    if (!directory) return;
    setBusy(true);
    setNotice("");
    try {
      const files = parseScanned(await apiPost<unknown>("/inference/models/scan", { directory }));
      setScanned(files);
      if (!files.length) setNotice(t("library.empty"));
    } catch (error) {
      setNotice(errorText(error) || t("library.failed"));
    } finally {
      setBusy(false);
    }
  }

  async function pickFile() {
    const file = await bridge()?.pickModelFile?.();
    if (file) await adopt({ path: file });
  }

  function download(model: CatalogModel) {
    void adopt({ url: model.url, label: model.name });
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-testid="model-library"
        aria-expanded={open}
        className="inline-flex h-7 min-h-7 cursor-pointer items-center rounded-[6px] border border-line px-2 text-[12px] text-ink-2 hover:text-ink"
        onClick={() => reveal(!open)}
      >
        {t("library.open")}
      </button>
      {open ? createPortal(
        <div
          ref={panelRef}
          data-testid="model-library-panel"
          className="nova-still fixed z-[80] flex max-h-[70vh] w-[min(28rem,calc(100vw-1rem))] flex-col overflow-hidden border border-line bg-panel shadow-[0_12px_40px_rgba(0,0,0,0.45)]"
          style={{ top: box.top, right: box.right }}
        >
          <div className="border-b border-line p-3">
            <p className="text-[13px] font-medium text-ink">{t("library.title")}</p>
            <p className="mt-1 text-[12px] leading-5 text-ink-3">{t("library.hint")}</p>
            <div className="mt-3 flex flex-wrap gap-1" role="toolbar" aria-label={t("library.filtersLabel")}>
              {FILTERS.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={filter === id}
                  data-testid={`catalog-filter-${id}`}
                  className={`h-6 cursor-pointer rounded-md border border-line px-2 text-[11px] ${filter === id ? "bg-amber-dim text-amber" : "text-ink"}`}
                  onClick={() => setFilter(id)}
                >
                  {t(`library.filters.${id}`)}
                </button>
              ))}
            </div>
            {!hardwareKnown ? <p className="mt-2 text-[11px] leading-4 text-ink-3">{t("library.assumed")}</p> : null}
            <label className="mt-3 block text-[12px] text-ink-2">{t("library.search")}
              <input
                className="search-field mt-1 w-full border border-line bg-page px-2 py-1 text-[12px] text-ink outline-none"
                value={query}
                data-testid="catalog-search"
                placeholder={t("library.searchPlaceholder")}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <p className="mt-2 font-mono text-[10px] uppercase tracking-widest text-ink-3">{t("library.count", { count: visible.length })}</p>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto" data-testid="catalog-results">
            {visible.length ? visible.map((model) => (
              <ModelEntry
                key={model.id}
                model={{ id: model.id, label: model.name, bytes: catalogFileBytes(model) }}
                machine={hardware}
                disabled={busy}
                action={t("library.download")}
                onChoose={() => download(model)}
              />
            )) : <p className="px-3 py-4 text-[12px] text-ink-3">{t("library.none")}</p>}
          </div>
          <div className="border-t border-line p-3">
            <a className="inline-block cursor-pointer text-[12px] text-amber" href={CATALOG_URL} target="_blank" rel="noreferrer">{t("library.browse")}</a>
            <label className="mt-3 block text-[12px] text-ink-2">{t("library.url")}
              <input className="search-field mt-1 w-full border border-line bg-page px-2 py-1 font-mono text-[12px] text-ink outline-none" value={url} placeholder={t("library.urlPlaceholder")} onChange={(event) => setUrl(event.target.value)} />
            </label>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="h-7 cursor-pointer rounded-md bg-ink px-2 text-[12px] text-page disabled:opacity-40" disabled={busy || !url.trim()} onClick={() => void adopt({ url: url.trim() })}>{t("library.download")}</button>
              <button type="button" className="h-7 cursor-pointer rounded-md border border-line px-2 text-[12px] text-ink" disabled={busy} onClick={() => void scanFolder()}>{t("library.folder")}</button>
              <button type="button" className="h-7 cursor-pointer rounded-md border border-line px-2 text-[12px] text-ink" disabled={busy} onClick={() => void pickFile()}>{t("library.file")}</button>
            </div>
            {scanned.length ? (
              <div className="mt-3">
                <p className="font-mono text-[10px] uppercase tracking-widest text-ink-3">{t("library.scanned")}</p>
                {scanned.map((file) => (
                  <ModelEntry key={file.path} model={{ id: file.path, label: file.fileName, bytes: file.bytes }} machine={hardware} disabled={busy} action={t("library.use")} onChoose={() => void adopt({ path: file.path })} />
                ))}
              </div>
            ) : null}
            {notice ? <p className="mt-2 text-[12px] text-ink-2" role="status">{notice}</p> : null}
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}
