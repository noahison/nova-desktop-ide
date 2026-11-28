import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { apiGet, apiPost } from "@/lib/api";
import { Bento, CardHead } from "@/components/nova/visual";
import { PageHeader, btn } from "@/components/nova/primitives";
import { useMode } from "@/lib/mode";
import WorkflowPrompt from "@/components/WorkflowPrompt";

function RoutineSetup() {
  const navigate = useNavigate();
  const { isPro, setMode } = useMode();
  return <WorkflowPrompt onSaved={saved => { if (!isPro) setMode("pro"); navigate(`/automation?workflow=${encodeURIComponent(saved.id)}`); }} />;
}
function BackgroundStatus() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<{active:boolean; intervalMs:number; lastError:string|null} | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { let alive = true; const refresh = () => { void apiGet<{active:boolean; intervalMs:number; lastError:string|null}>("/background").then(s => {if (alive) setStatus(s)}).catch(() => {if (alive) setError(t("settings.backgroundMissing"))}); }; refresh(); const timer = setInterval(refresh, 3000); return () => {alive = false; clearInterval(timer)}; }, [t]);
  async function toggle() { if (!status) return; try { setStatus(await apiPost("/background", {active:!status.active})); setError(""); } catch (e) { setError(e instanceof Error ? e.message : t("settings.changeFailed")); } }
  return <div id="settings-tray"><Bento><CardHead title={t("settings.background")}/><p className="mb-3 text-sm text-ink-2">{t("settings.backgroundBody")}</p><label><input type="checkbox" checked={status?.active ?? false} disabled={!status} onChange={() => void toggle()}/> {t("settings.backgroundActive")}</label><p role="status" className="mt-2 text-sm text-ink-3">{error || status?.lastError || (status ? t("settings.interval", { minutes: Math.round(status.intervalMs/60000) }) : t("settings.loading"))}</p></Bento></div>;
}
type Config = { hasApiKey: boolean; maskedApiKey: string; keySource: string; secureStorageAvailable: boolean; model: string; baseURL: string; dailyLimitUsd: number | null; inputPriceUsdPerMillion: number | null; outputPriceUsdPerMillion: number | null; allowUnknownModelPrices: boolean };
export default function Settings() {
  const { t } = useTranslation();
  const { isPro } = useMode();
  const [config, setConfig] = useState<Config | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [preset, setPreset] = useState<"openrouter" | "openai" | null>(null);
  const [key, setKey] = useState("");
  const [priceIn, setPriceIn] = useState(""); const [priceOut, setPriceOut] = useState(""); const [daily, setDaily] = useState("");
  const [message, setMessage] = useState(""); const [saving, setSaving] = useState(false);
  useEffect(() => { let alive = true; apiGet<Config>("/config").then(c => { if (!alive) return; setConfig(c); setPriceIn(c.inputPriceUsdPerMillion?.toString() ?? ""); setPriceOut(c.outputPriceUsdPerMillion?.toString() ?? ""); setDaily(c.dailyLimitUsd?.toString() ?? ""); }).catch((e: unknown) => { if (alive) setMessage(e instanceof Error ? e.message : t("settings.unavailable")); }); return () => {alive = false}; }, [t]);
  async function save(e: FormEvent) {
    e.preventDefault(); if (!config || saving) return;
    if (isPro && (priceIn === "") !== (priceOut === "")) { setMessage(t("settings.bothPrices")); return; }
    if (!isPro && !key.trim()) { setMessage(t("settings.keyRequired")); return; }
    setSaving(true); setMessage("");
    try { const saved = await apiPost<Config>("/config", isPro ? {apiKey: key, baseURL: config.baseURL, model: config.model, inputPriceUsdPerMillion: priceIn === "" ? null : Number(priceIn), outputPriceUsdPerMillion: priceOut === "" ? null : Number(priceOut), allowUnknownModelPrices: config.allowUnknownModelPrices, dailyLimitUsd: daily === "" ? null : Number(daily)} : {apiKey:key,...(preset === "openrouter" ? {baseURL:"https://openrouter.ai/api/v1",model:"openrouter/free"} : preset === "openai" ? {baseURL:"https://api.openai.com/v1",model:"gpt-4o"} : {})}); setConfig(saved); setKey(""); setShowKey(false); setPreset(null); setMessage(t("settings.saved")); }
    catch (error) {setMessage(error instanceof Error ? error.message : t("settings.saveFailed"));}
    finally {setSaving(false);}
  }
  const field = "mt-2 w-full rounded-lg border border-line bg-page p-3 text-ink";
  const provider = config?.baseURL.startsWith("https://openrouter.ai/") ? "OpenRouter" : config?.baseURL.startsWith("https://api.openai.com/") ? "OpenAI" : t("settings.configured");
  const presetName = preset === "openrouter" ? "OpenRouter" : "OpenAI";
  if (!isPro) return <div className="space-y-6"><PageHeader title={t("nav.settings")} description={t("settings.simpleDescription")}/><RoutineSetup /><BackgroundStatus/><div><Bento className="max-w-2xl"><div id="tour-provider"><CardHead title={t("settings.connection")}/></div><p className="mb-4 text-sm text-ink-3">{t("settings.connectionLead")}</p>{!config?<p role="status">{message||t("settings.loading")}</p>:<><p className="text-lg font-semibold">{config.hasApiKey?t("settings.keyStored"):t("settings.notConnected")}</p><p className="mt-3 text-sm leading-relaxed text-ink-2">{config.hasApiKey?t("settings.keyReady",{provider}):t("settings.keyNeeded",{provider})}</p><p className="mt-2 text-xs text-ink-3">{config.secureStorageAvailable?t("settings.secure"):t("settings.insecure")}</p>{!showKey?<button type="button" className={`${btn.ghost} mt-5`} disabled={!config.secureStorageAvailable} onClick={()=>setShowKey(true)}>{config.hasApiKey?t("settings.changeKey"):t("settings.addKey")}</button>:<form onSubmit={save} className="mt-5 space-y-3"><p className="text-sm text-ink-2">{t("settings.currentProvider",{provider})}</p><div className="flex flex-wrap gap-2"><button type="button" className={btn.ghost} aria-pressed={preset==="openrouter"} onClick={()=>setPreset("openrouter")}>{t("settings.openrouter")}</button><button type="button" className={btn.ghost} aria-pressed={preset==="openai"} onClick={()=>setPreset("openai")}>{t("settings.openai")}</button><button type="button" className={btn.ghost} aria-pressed={preset===null} onClick={()=>setPreset(null)}>{t("settings.keep")}</button></div><p className="text-xs text-ink-3">{preset?t("settings.chosen",{provider:presetName}):t("settings.unchanged")}</p><label className="block text-sm">{t("settings.key")}<input className={field} type="password" autoComplete="off" maxLength={512} value={key} onChange={e=>setKey(e.target.value)} required/></label><div className="flex gap-2"><button className={btn.primary} disabled={saving}>{t("settings.saveSecure")}</button><button type="button" className={btn.ghost} onClick={()=>{setKey("");setPreset(null);setShowKey(false)}}>{t("settings.cancel")}</button></div></form>}<p role="status" className="mt-3 text-sm text-ink-2">{message}</p></>}</Bento></div></div>;
  return <div className="space-y-6"><PageHeader title={t("nav.settings")} description={t("settings.proDescription")} />
  <RoutineSetup />
  <BackgroundStatus/>
  <div><Bento><div id="tour-provider"><CardHead title={t("settings.provider")} /></div>{!config ? <p role="status">{message || t("settings.loadingPro")}</p> : <form onSubmit={save} className="space-y-4 max-w-2xl">
    <p className="text-sm text-ink-2">{config.secureStorageAvailable ? t("settings.securePro") : t("settings.insecurePro")} {config.keySource === "environment" && t("settings.envKey")}</p>
    <label className="block">{t("settings.apiKey", { value: config.hasApiKey ? config.maskedApiKey : t("settings.missingKey") })}<input className={field} type="password" autoComplete="off" maxLength={512} placeholder={t("settings.keepKey")} value={key} onChange={e => setKey(e.target.value)} disabled={!config.secureStorageAvailable}/></label>
    <label className="block">{t("settings.endpoint")}<input className={field} type="url" required value={config.baseURL} onChange={e => setConfig({...config, baseURL:e.target.value})}/></label>
    <label className="block">{t("settings.model")}<input className={field} required maxLength={120} value={config.model} onChange={e => {setConfig({...config, model:e.target.value}); setPriceIn(""); setPriceOut("");}}/></label>
    <label id="tour-pricing" className="block">{t("settings.priceIn")}<input className={field} type="number" min="0" max="100000" step="any" value={priceIn} onChange={e => setPriceIn(e.target.value)}/></label>
    <label className="block">{t("settings.priceOut")}<input className={field} type="number" min="0" max="100000" step="any" value={priceOut} onChange={e => setPriceOut(e.target.value)}/></label>
    <label className="block"><input type="checkbox" checked={config.allowUnknownModelPrices} onChange={e => setConfig({...config,allowUnknownModelPrices:e.target.checked})}/> {t("settings.unknownPrices")}</label>
    <p className="text-sm text-ink-3">{t("settings.estimateNote")}</p>
    <label className="block">{t("settings.daily")}<input className={field} type="number" min="0.0001" max="5" step="0.0001" value={daily} onChange={e => setDaily(e.target.value)}/></label>
    <button className={btn.primary} disabled={saving}>{t("settings.save")}</button><span role="status" className="ml-3 text-sm text-ink-2">{message}</span>
  </form>}</Bento></div></div>;
}
