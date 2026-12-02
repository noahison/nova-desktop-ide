import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost } from "@/lib/api";
import { GpuAcceleration, parseGpuView, type GpuPreference, type GpuView } from "@/components/nova/GpuAcceleration";
import { LocalModelChoices, parseModels, type ModelOption } from "@/components/nova/LocalModelChoices";
import { useOptionalRuntime } from "@/components/nova/RuntimeControls";
import { btn } from "@/components/nova/primitives";
import { useMode } from "@/lib/mode";
import { BUDGET_CHANGED_EVENT, formatUsd, parseBudget } from "@/lib/budget";
import { errorText } from "@/lib/errors";
import { useApiResource } from "@/lib/use-api-resource";
import { queryClient } from "@/lib/queryClient";
import { desktopKeys, useDesktopConfig, type DesktopConfig } from "@/lib/queries";

const MONTHLY_LIMIT_USD = 5;
const MAX_PRICE = 100_000;

function Row({ children }: { children: ReactNode }) {
  return <div className="border-b border-line px-4 py-3">{children}</div>;
}

type Background = { active: boolean; intervalMs: number; lastError: string | null };

function parseBackground(body: unknown): Background | null {
  if (!body || typeof body !== "object") return null;
  const value = body as Partial<Background>;
  return typeof value.active === "boolean" && typeof value.intervalMs === "number" ? { active: value.active, intervalMs: value.intervalMs, lastError: typeof value.lastError === "string" ? value.lastError : null } : null;
}

function BackgroundStatus() {
  const { t } = useTranslation();
  const { data: status, error: loadError, mutate } = useApiResource("/background", { parse: parseBackground, intervalMs: 3000 });
  const [error, setError] = useState("");
  async function toggle() {
    if (!status) return;
    try { mutate(parseBackground(await apiPost("/background", { active: !status.active }))); setError(""); }
    catch (e) { setError(errorText(e) || t("settings.changeFailed")); }
  }
  const failure = error || (loadError && !status ? t("settings.backgroundMissing") : "");
  return (
    <div id="settings-tray">
      <Row>
        <h2 className="text-[13px] font-medium text-ink">{t("settings.background")}</h2>
        <p className="mt-1 text-[13px] leading-5 text-ink-body">{t("settings.backgroundBody")}</p>
        <label className="mt-3 flex items-center gap-2 text-[13px] text-ink-2">
          <input type="checkbox" checked={status?.active ?? false} disabled={!status} onChange={() => void toggle()} />
          {t("settings.backgroundActive")}
        </label>
        <p role="status" className="mt-2 font-mono text-[12px] text-ink-body">{failure || status?.lastError || (status ? t("settings.interval", { minutes: Math.round(status.intervalMs / 60000) }) : t("settings.loading"))}</p>
      </Row>
    </div>
  );
}

function BudgetUsage() {
  const { t } = useTranslation();
  const { data, error } = useApiResource("/status", { parse: parseBudget, refreshEvent: BUDGET_CHANGED_EVENT });
  if (!data) return error ? <p className="font-mono text-[11px] text-ink-body">{t("settings.usageUnavailable")}</p> : null;
  const values = { month: formatUsd(data.monthlyUsd), limit: formatUsd(data.monthlyLimitUsd), today: formatUsd(data.dailyUsd), dailyLimit: data.dailyLimitUsd === null ? "" : formatUsd(data.dailyLimitUsd) };
  return (
    <p className="flex items-center gap-2 font-mono text-[11px] text-ink-body" data-testid="budget-usage" data-state={data.level}>
      <span className={`size-1.5 shrink-0 rounded-full ${data.level === "exhausted" ? "bg-err" : data.level === "warning" ? "bg-amber" : "bg-sage"}`} aria-hidden="true" />
      {t(data.dailyLimitUsd === null ? "settings.usage" : "settings.usageDaily", values)}
    </p>
  );
}

/** Mirrors the backend rules so the user sees the problem before saving. */
function validateLimits(priceIn: string, priceOut: string, daily: string): "bothPrices" | "priceInvalid" | "dailyInvalid" | null {
  if ((priceIn === "") !== (priceOut === "")) return "bothPrices";
  const prices = [priceIn, priceOut].filter((value) => value !== "").map(Number);
  if (prices.some((value) => !Number.isFinite(value) || value < 0 || value > MAX_PRICE)) return "priceInvalid";
  if (daily !== "") {
    const limit = Number(daily);
    if (!Number.isFinite(limit) || limit <= 0 || limit > MONTHLY_LIMIT_USD) return "dailyInvalid";
  }
  return null;
}

type Config = DesktopConfig;

const field = "mt-1.5 w-full border border-line bg-page px-2 py-1.5 font-mono text-[13px] text-ink outline-none focus:border-sky/50";

function readChoices(body: unknown): { gpu: GpuView | null; models: ModelOption[]; selectedId: string | null } | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const record = body as { gpu?: unknown; models?: unknown; model?: { id?: unknown } | null };
  const gpu = parseGpuView(record.gpu);
  const models = parseModels(record.models);
  const selectedId = record.model && typeof record.model === "object" && typeof record.model.id === "string" ? record.model.id : null;
  if (!gpu && models.length === 0) return null;
  return { gpu, models, selectedId };
}

function LocalGpuSettings() {
  const { t } = useTranslation();
  const [choices, setChoices] = useState<{ gpu: GpuView | null; models: ModelOption[]; selectedId: string | null } | null>(null);
  useEffect(() => {
    let alive = true;
    apiGet<unknown>("/inference").then((body) => {
      if (!alive) return;
      const next = readChoices(body);
      if (next) setChoices(next);
    }).catch(() => { if (alive) setChoices(null); });
    return () => { alive = false; };
  }, []);
  if (!choices) return null;
  async function saveGpu(preference: GpuPreference) {
    try {
      const next = readChoices(await apiPost<unknown>("/inference/gpu", { preference }));
      if (next) setChoices(next);
    } catch { /* the previous choice stays visible */ }
  }
  async function saveModel(id: string) {
    try {
      const next = readChoices(await apiPost<unknown>("/inference/model", { id }));
      if (next) setChoices(next);
    } catch { /* the previous model stays selected */ }
  }
  return (
    <div>
      {choices.models.length > 0 ? (
        <div className="border-b border-line px-4 py-4" data-testid="settings-models">
          <h2 className="text-[13px] font-medium text-ink">{t("settings.modelTitle")}</h2>
          <p className="mt-1 text-[13px] leading-5 text-ink-body">{t("settings.modelBody")}</p>
          <LocalModelChoices models={choices.models} selectedId={choices.selectedId} onSelect={saveModel} />
        </div>
      ) : null}
      {choices.gpu ? (
        <div className="border-b border-line px-4 py-4" data-testid="settings-gpu">
          <h2 className="text-[13px] font-medium text-ink">{t("settings.gpuTitle")}</h2>
          <p className="mt-1 text-[13px] leading-5 text-ink-body">{t("settings.gpuBody")}</p>
          <GpuAcceleration gpu={choices.gpu} onChange={saveGpu} />
        </div>
      ) : null}
    </div>
  );
}

function parseRagEnabled(value: unknown): boolean | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const enabled = (value as { enabled?: unknown }).enabled;
  return typeof enabled === "boolean" ? enabled : null;
}

function WorkspaceRagSetting() {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(false);
  const [error, setError] = useState("");
  const touched = useRef(false);
  useEffect(() => {
    let live = true;
    apiGet<unknown>("/code/rag").then((body) => {
      const parsed = parseRagEnabled(body);
      if (live && !touched.current && parsed !== null) setEnabled(parsed);
    }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  async function toggle() {
    const next = !enabled;
    touched.current = true;
    setEnabled(next);
    try {
      const saved = parseRagEnabled(await apiPost("/code/rag", { enabled: next }));
      if (saved === null) throw new Error("invalid");
      setEnabled(saved);
      setError("");
    } catch (toggleError) {
      setEnabled(!next);
      setError(errorText(toggleError) || t("settings.changeFailed"));
    }
  }
  return (
    <div className="border-b border-line px-4 py-4" data-testid="settings-rag">
      <h2 className="text-[13px] font-medium text-ink">{t("settings.ragTitle")}</h2>
      <p className="mt-1 text-[13px] leading-5 text-ink-body">{t("settings.ragBody")}</p>
      <label className="mt-3 flex items-center gap-2 text-[13px] text-ink-2">
        <input type="checkbox" data-testid="settings-rag-toggle" checked={enabled} onChange={() => void toggle()} />
        {t("settings.ragToggle")}
      </label>
      {error ? <p role="alert" className="mt-2 text-[13px] text-err">{error}</p> : null}
    </div>
  );
}

function SettingsView() {
  const { t } = useTranslation();
  const { isPro } = useMode();
  const runtime = useOptionalRuntime();
  const localAi = runtime?.snapshot?.mode === "local";
  const cache = useQueryClient();
  const configQuery = useDesktopConfig();
  const hydrated = useRef(false);
  const [config, setConfig] = useState<Config | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [preset, setPreset] = useState<"openrouter" | "openai" | "anthropic" | "custom" | null>(null);
  const [customUrl, setCustomUrl] = useState("");
  const [customModel, setCustomModel] = useState("");
  const [key, setKey] = useState("");
  const [priceIn, setPriceIn] = useState("");
  const [priceOut, setPriceOut] = useState("");
  const [daily, setDaily] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const remote = configQuery.data;
    if (!remote || hydrated.current) return;
    hydrated.current = true;
    setConfig(remote);
    setPriceIn(remote.inputPriceUsdPerMillion?.toString() ?? "");
    setPriceOut(remote.outputPriceUsdPerMillion?.toString() ?? "");
    setDaily(remote.dailyLimitUsd?.toString() ?? "");
  }, [configQuery.data]);
  useEffect(() => {
    if (configQuery.error) setMessage(errorText(configQuery.error) || t("settings.unavailable"));
  }, [configQuery.error, t]);
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!config || saving) return;
    const invalid = isPro ? validateLimits(priceIn, priceOut, daily) : null;
    if (invalid) { setMessage(t(`settings.${invalid}`, { limit: MONTHLY_LIMIT_USD })); return; }
    if (!isPro && !key.trim()) { setMessage(t("settings.keyRequired")); return; }
    if (!isPro && preset === "custom" && (!customUrl.trim() || !customModel.trim())) { setMessage(t("settings.customRequired")); return; }
    const presetBody = preset === "openrouter" ? { baseURL: "https://openrouter.ai/api/v1", model: "openrouter/free" }
      : preset === "openai" ? { baseURL: "https://api.openai.com/v1", model: "gpt-4o" }
      : preset === "anthropic" ? { baseURL: "https://api.anthropic.com/v1", model: "claude-3-5-sonnet-latest" }
      : preset === "custom" ? { baseURL: customUrl.trim(), model: customModel.trim() }
      : {};
    const nextBase = (isPro ? config.baseURL : "baseURL" in presetBody ? presetBody.baseURL : config.baseURL) ?? config.baseURL;
    const nextModel = (isPro ? config.model : "model" in presetBody ? presetBody.model : config.model) ?? config.model;
    const byokProvider = nextBase.includes("api.anthropic.com") ? "anthropic" : nextBase.startsWith("https://openrouter.ai/") ? "openrouter" : nextBase.startsWith("https://api.openai.com/") ? "openai" : "custom";
    setSaving(true);
    setMessage("");
    try {
      if (key.trim()) await apiPost("/inference/byok", { provider: byokProvider, apiKey: key, baseURL: nextBase, model: nextModel });
      const saved = await apiPost<Config>("/config", isPro
        ? { apiKey: key, baseURL: config.baseURL, model: config.model, inputPriceUsdPerMillion: priceIn === "" ? null : Number(priceIn), outputPriceUsdPerMillion: priceOut === "" ? null : Number(priceOut), allowUnknownModelPrices: config.allowUnknownModelPrices, dailyLimitUsd: daily === "" ? null : Number(daily) }
        : { apiKey: key, ...presetBody });
      setConfig(saved);
      cache.setQueryData(desktopKeys.config, saved);
      setKey("");
      setShowKey(false);
      setPreset(null);
      setCustomUrl("");
      setCustomModel("");
      setMessage(t("settings.saved"));
    } catch (error) { setMessage(errorText(error) || t("settings.saveFailed")); }
    finally { setSaving(false); }
  }
  const provider = config?.baseURL.includes("api.anthropic.com") ? "Anthropic" : config?.baseURL.startsWith("https://openrouter.ai/") ? "OpenRouter" : config?.baseURL.startsWith("https://api.openai.com/") ? "OpenAI" : t("settings.configured");
  const presetName = preset === "openrouter" ? "OpenRouter" : preset === "anthropic" ? "Anthropic" : preset === "custom" ? t("settings.custom") : preset === "openai" ? "OpenAI" : provider;
  return (
    <div className="mx-auto h-full w-full max-w-[1680px] overflow-y-auto px-2 sm:px-4">
      <header className="border-b border-line px-4 py-4">
        <h1 className="text-[15px] font-medium text-ink">{t("nav.settings")}</h1>
        <p className="mt-1 text-[13px] leading-5 text-ink-body">{isPro ? t("settings.proDescription") : t("settings.simpleDescription")}</p>
        <button type="button" className={`${btn.ghost} mt-3`} onClick={() => void apiPost("/inference/setup-choice", { choice: "prompt" })}>{t("settings.localSetup")}</button>
        <p className="mt-1 text-[12px] leading-5 text-ink-body">{t("settings.localSetupHint")}</p>
      </header>
      <WorkspaceRagSetting />
      <div className="grid min-[1100px]:grid-cols-2 min-[1100px]:items-start">
      <LocalGpuSettings />
      <div>
      {!isPro ? (
        <>
          <div id="tour-provider">
            <Row>
              <h2 className="text-[13px] font-medium text-ink">{t("settings.connection")}</h2>
              <p className="mt-1 text-[13px] leading-5 text-ink-body">{t("settings.connectionLead")}</p>
              <p className="mt-2 text-[12px] leading-5 text-ink-body">{t("settings.modeHint")} {t("settings.byokNote")}</p>
              {!config ? <p role="status" className="mt-3 text-[13px] text-ink-body">{message || t("settings.loading")}</p> : (
                <>
                  <p className="mt-3 text-[13px] text-ink">{config.hasApiKey ? t("settings.keyStored") : t("settings.notConnected")}</p>
                  <p className="mt-2 text-[13px] leading-5 text-ink-2">{config.hasApiKey ? t("settings.keyReady", { provider }) : t("settings.keyNeeded", { provider })}</p>
                  <p className="mt-2 font-mono text-[11px] text-ink-body">{config.secureStorageAvailable ? t("settings.secure") : t("settings.insecure")}</p>
                  {!showKey ? (
                    <button type="button" className={`${btn.ghost} mt-3`} disabled={!config.secureStorageAvailable} onClick={() => setShowKey(true)}>{config.hasApiKey ? t("settings.changeKey") : t("settings.addKey")}</button>
                  ) : (
                    <form onSubmit={save} className="mt-3 space-y-3">
                      <p className="text-[13px] text-ink-2">{t("settings.currentProvider", { provider })}</p>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className={btn.ghost} aria-pressed={preset === "openrouter"} onClick={() => setPreset("openrouter")}>{t("settings.openrouter")}</button>
                        <button type="button" className={btn.ghost} aria-pressed={preset === "openai"} onClick={() => setPreset("openai")}>{t("settings.openai")}</button>
                        <button type="button" className={btn.ghost} aria-pressed={preset === "anthropic"} onClick={() => setPreset("anthropic")}>{t("settings.anthropic")}</button>
                        <button type="button" className={btn.ghost} aria-pressed={preset === "custom"} onClick={() => setPreset("custom")}>{t("settings.custom")}</button>
                        <button type="button" className={btn.ghost} aria-pressed={preset === null} onClick={() => setPreset(null)}>{t("settings.keep")}</button>
                      </div>
                      <p className="font-mono text-[11px] text-ink-body">{preset ? t("settings.chosen", { provider: presetName }) : t("settings.unchanged")}</p>
                      {preset === "custom" && (
                        <>
                          <label className="block text-[13px] text-ink-2">{t("settings.customEndpoint")}<input className={field} type="url" required value={customUrl} onChange={e => setCustomUrl(e.target.value)} /></label>
                          <label className="block text-[13px] text-ink-2">{t("settings.customModel")}<input className={field} required maxLength={120} value={customModel} onChange={e => setCustomModel(e.target.value)} /></label>
                        </>
                      )}
                      <label className="block text-[13px] text-ink-2">{t("settings.key")}<input className={field} type="password" autoComplete="off" maxLength={512} value={key} onChange={e => setKey(e.target.value)} required /></label>
                      <div className="flex gap-2">
                        <button className={btn.primary} disabled={saving}>{t("settings.saveSecure")}</button>
                        <button type="button" className={btn.ghost} onClick={() => { setKey(""); setPreset(null); setShowKey(false); }}>{t("settings.cancel")}</button>
                      </div>
                    </form>
                  )}
                  <p role="status" className="mt-3 text-[13px] text-ink-2">{message}</p>
                </>
              )}
            </Row>
          </div>
          <BackgroundStatus />
        </>
      ) : (
        <>
          <div id="tour-provider">
            <Row>
              <h2 className="text-[13px] font-medium text-ink">{t("settings.provider")}</h2>
              <p className="mt-1 text-[12px] leading-5 text-ink-body">{t("settings.modeHint")} {localAi ? "" : t("settings.byokNote")}</p>
              {localAi ? (
                <div className="mt-3 space-y-3">
                  <p className="text-[13px] leading-5 text-ink-2">{t("settings.localInstead")}</p>
                  <p id="tour-pricing" className="text-[13px] leading-5 text-ink-2">{t("settings.localCosts")}</p>
                </div>
              ) : (<>
              {!config ? <p role="status" className="mt-3 text-[13px] text-ink-body">{message || t("settings.loadingPro")}</p> : (
                <form onSubmit={save} className="mt-3 space-y-3">
                  <p className="text-[13px] text-ink-2">{config.secureStorageAvailable ? t("settings.securePro") : t("settings.insecurePro")} {config.keySource === "environment" && t("settings.envKey")}</p>
                  <label className="block text-[13px] text-ink-2">{t("settings.apiKey", { value: config.hasApiKey ? config.maskedApiKey : t("settings.missingKey") })}<input className={field} type="password" autoComplete="off" maxLength={512} placeholder={t("settings.keepKey")} value={key} onChange={e => setKey(e.target.value)} disabled={!config.secureStorageAvailable} /></label>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={btn.ghost} onClick={() => { setConfig({ ...config, baseURL: "https://api.openai.com/v1", model: "gpt-4o" }); setPriceIn(""); setPriceOut(""); }}>{t("settings.openai")}</button>
                    <button type="button" className={btn.ghost} onClick={() => { setConfig({ ...config, baseURL: "https://api.anthropic.com/v1", model: "claude-3-5-sonnet-latest" }); setPriceIn(""); setPriceOut(""); }}>{t("settings.anthropic")}</button>
                    <button type="button" className={btn.ghost} onClick={() => { setConfig({ ...config, baseURL: "https://openrouter.ai/api/v1", model: "openrouter/free" }); setPriceIn(""); setPriceOut(""); }}>{t("settings.openrouter")}</button>
                    <button type="button" className={btn.ghost} onClick={() => { setPriceIn(""); setPriceOut(""); }}>{t("settings.custom")}</button>
                  </div>
                  <label className="block text-[13px] text-ink-2">{t("settings.endpoint")}<input className={field} type="url" required value={config.baseURL} onChange={e => setConfig({ ...config, baseURL: e.target.value })} /></label>
                  <label className="block text-[13px] text-ink-2">{t("settings.model")}<input className={field} required maxLength={120} value={config.model} onChange={e => { setConfig({ ...config, model: e.target.value }); setPriceIn(""); setPriceOut(""); }} /></label>
                  <label id="tour-pricing" className="block text-[13px] text-ink-2">{t("settings.priceIn")}<input className={field} type="number" min="0" max="100000" step="any" value={priceIn} onChange={e => setPriceIn(e.target.value)} /></label>
                  <label className="block text-[13px] text-ink-2">{t("settings.priceOut")}<input className={field} type="number" min="0" max="100000" step="any" value={priceOut} onChange={e => setPriceOut(e.target.value)} /></label>
                  <label className="flex items-center gap-2 text-[13px] text-ink-2"><input type="checkbox" checked={config.allowUnknownModelPrices} onChange={e => setConfig({ ...config, allowUnknownModelPrices: e.target.checked })} /> {t("settings.unknownPrices")}</label>
                  <p className="text-[12px] leading-5 text-ink-body">{t("settings.estimateNote")}</p>
                  <label className="block text-[13px] text-ink-2">{t("settings.daily")}<input className={field} type="number" min="0.0001" max="5" step="0.0001" value={daily} onChange={e => setDaily(e.target.value)} /></label>
                  <BudgetUsage />
                  <button className={btn.primary} disabled={saving}>{t("settings.save")}</button>
                  <span role="status" className="ml-3 text-[13px] text-ink-2">{message}</span>
                </form>
              )}
              </>)}
            </Row>
          </div>
          <BackgroundStatus />
        </>
      )}
      </div>
      </div>
    </div>
  );
}

export default function Settings() {
  return <QueryClientProvider client={queryClient}><SettingsView /></QueryClientProvider>;
}
