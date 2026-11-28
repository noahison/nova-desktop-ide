import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { apiPost } from "@/lib/api";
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
        <p className="mt-1 text-[13px] leading-5 text-ink-3">{t("settings.backgroundBody")}</p>
        <label className="mt-3 flex items-center gap-2 text-[13px] text-ink-2">
          <input type="checkbox" checked={status?.active ?? false} disabled={!status} onChange={() => void toggle()} />
          {t("settings.backgroundActive")}
        </label>
        <p role="status" className="mt-2 font-mono text-[12px] text-ink-3">{failure || status?.lastError || (status ? t("settings.interval", { minutes: Math.round(status.intervalMs / 60000) }) : t("settings.loading"))}</p>
      </Row>
    </div>
  );
}

function BudgetUsage() {
  const { t } = useTranslation();
  const { data, error } = useApiResource("/status", { parse: parseBudget, refreshEvent: BUDGET_CHANGED_EVENT });
  if (!data) return error ? <p className="font-mono text-[11px] text-ink-3">{t("settings.usageUnavailable")}</p> : null;
  const values = { month: formatUsd(data.monthlyUsd), limit: formatUsd(data.monthlyLimitUsd), today: formatUsd(data.dailyUsd), dailyLimit: data.dailyLimitUsd === null ? "" : formatUsd(data.dailyLimitUsd) };
  return (
    <p className="flex items-center gap-2 font-mono text-[11px] text-ink-3" data-testid="budget-usage" data-state={data.level}>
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

function SettingsView() {
  const { t } = useTranslation();
  const { isPro } = useMode();
  const cache = useQueryClient();
  const configQuery = useDesktopConfig();
  const hydrated = useRef(false);
  const [config, setConfig] = useState<Config | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [preset, setPreset] = useState<"openrouter" | "openai" | null>(null);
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
    setSaving(true);
    setMessage("");
    try {
      const saved = await apiPost<Config>("/config", isPro
        ? { apiKey: key, baseURL: config.baseURL, model: config.model, inputPriceUsdPerMillion: priceIn === "" ? null : Number(priceIn), outputPriceUsdPerMillion: priceOut === "" ? null : Number(priceOut), allowUnknownModelPrices: config.allowUnknownModelPrices, dailyLimitUsd: daily === "" ? null : Number(daily) }
        : { apiKey: key, ...(preset === "openrouter" ? { baseURL: "https://openrouter.ai/api/v1", model: "openrouter/free" } : preset === "openai" ? { baseURL: "https://api.openai.com/v1", model: "gpt-4o" } : {}) });
      setConfig(saved);
      cache.setQueryData(desktopKeys.config, saved);
      setKey("");
      setShowKey(false);
      setPreset(null);
      setMessage(t("settings.saved"));
    } catch (error) { setMessage(errorText(error) || t("settings.saveFailed")); }
    finally { setSaving(false); }
  }
  const provider = config?.baseURL.startsWith("https://openrouter.ai/") ? "OpenRouter" : config?.baseURL.startsWith("https://api.openai.com/") ? "OpenAI" : t("settings.configured");
  const presetName = preset === "openrouter" ? "OpenRouter" : "OpenAI";
  return (
    <div className="mx-auto h-full w-full max-w-xl overflow-y-auto">
      <header className="border-b border-line px-4 py-3">
        <h1 className="text-[15px] font-medium text-ink">{t("nav.settings")}</h1>
        <p className="mt-1 text-[13px] leading-5 text-ink-3">{isPro ? t("settings.proDescription") : t("settings.simpleDescription")}</p>
      </header>
      {!isPro ? (
        <>
          <div id="tour-provider">
            <Row>
              <h2 className="text-[13px] font-medium text-ink">{t("settings.connection")}</h2>
              <p className="mt-1 text-[13px] leading-5 text-ink-3">{t("settings.connectionLead")}</p>
              {!config ? <p role="status" className="mt-3 text-[13px] text-ink-3">{message || t("settings.loading")}</p> : (
                <>
                  <p className="mt-3 text-[13px] text-ink">{config.hasApiKey ? t("settings.keyStored") : t("settings.notConnected")}</p>
                  <p className="mt-2 text-[13px] leading-5 text-ink-2">{config.hasApiKey ? t("settings.keyReady", { provider }) : t("settings.keyNeeded", { provider })}</p>
                  <p className="mt-2 font-mono text-[11px] text-ink-3">{config.secureStorageAvailable ? t("settings.secure") : t("settings.insecure")}</p>
                  {!showKey ? (
                    <button type="button" className={`${btn.ghost} mt-3`} disabled={!config.secureStorageAvailable} onClick={() => setShowKey(true)}>{config.hasApiKey ? t("settings.changeKey") : t("settings.addKey")}</button>
                  ) : (
                    <form onSubmit={save} className="mt-3 space-y-3">
                      <p className="text-[13px] text-ink-2">{t("settings.currentProvider", { provider })}</p>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className={btn.ghost} aria-pressed={preset === "openrouter"} onClick={() => setPreset("openrouter")}>{t("settings.openrouter")}</button>
                        <button type="button" className={btn.ghost} aria-pressed={preset === "openai"} onClick={() => setPreset("openai")}>{t("settings.openai")}</button>
                        <button type="button" className={btn.ghost} aria-pressed={preset === null} onClick={() => setPreset(null)}>{t("settings.keep")}</button>
                      </div>
                      <p className="font-mono text-[11px] text-ink-3">{preset ? t("settings.chosen", { provider: presetName }) : t("settings.unchanged")}</p>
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
              {!config ? <p role="status" className="mt-3 text-[13px] text-ink-3">{message || t("settings.loadingPro")}</p> : (
                <form onSubmit={save} className="mt-3 max-w-xl space-y-3">
                  <p className="text-[13px] text-ink-2">{config.secureStorageAvailable ? t("settings.securePro") : t("settings.insecurePro")} {config.keySource === "environment" && t("settings.envKey")}</p>
                  <label className="block text-[13px] text-ink-2">{t("settings.apiKey", { value: config.hasApiKey ? config.maskedApiKey : t("settings.missingKey") })}<input className={field} type="password" autoComplete="off" maxLength={512} placeholder={t("settings.keepKey")} value={key} onChange={e => setKey(e.target.value)} disabled={!config.secureStorageAvailable} /></label>
                  <label className="block text-[13px] text-ink-2">{t("settings.endpoint")}<input className={field} type="url" required value={config.baseURL} onChange={e => setConfig({ ...config, baseURL: e.target.value })} /></label>
                  <label className="block text-[13px] text-ink-2">{t("settings.model")}<input className={field} required maxLength={120} value={config.model} onChange={e => { setConfig({ ...config, model: e.target.value }); setPriceIn(""); setPriceOut(""); }} /></label>
                  <label id="tour-pricing" className="block text-[13px] text-ink-2">{t("settings.priceIn")}<input className={field} type="number" min="0" max="100000" step="any" value={priceIn} onChange={e => setPriceIn(e.target.value)} /></label>
                  <label className="block text-[13px] text-ink-2">{t("settings.priceOut")}<input className={field} type="number" min="0" max="100000" step="any" value={priceOut} onChange={e => setPriceOut(e.target.value)} /></label>
                  <label className="flex items-center gap-2 text-[13px] text-ink-2"><input type="checkbox" checked={config.allowUnknownModelPrices} onChange={e => setConfig({ ...config, allowUnknownModelPrices: e.target.checked })} /> {t("settings.unknownPrices")}</label>
                  <p className="text-[12px] leading-5 text-ink-3">{t("settings.estimateNote")}</p>
                  <label className="block text-[13px] text-ink-2">{t("settings.daily")}<input className={field} type="number" min="0.0001" max="5" step="0.0001" value={daily} onChange={e => setDaily(e.target.value)} /></label>
                  <BudgetUsage />
                  <button className={btn.primary} disabled={saving}>{t("settings.save")}</button>
                  <span role="status" className="ml-3 text-[13px] text-ink-2">{message}</span>
                </form>
              )}
            </Row>
          </div>
          <BackgroundStatus />
        </>
      )}
    </div>
  );
}

export default function Settings() {
  return <QueryClientProvider client={queryClient}><SettingsView /></QueryClientProvider>;
}
