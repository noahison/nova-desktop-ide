import { useEffect, useState, type FormEvent } from "react";
import { apiGet, apiPost } from "@/lib/api";
import { Bento, CardHead } from "@/components/nova/visual";
import { PageHeader, btn } from "@/components/nova/primitives";
import { useMode } from "@/lib/mode";
function BackgroundStatus() {
  const [status, setStatus] = useState<{active:boolean; intervalMs:number; lastError:string|null} | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { let alive = true; const refresh = () => { void apiGet<{active:boolean; intervalMs:number; lastError:string|null}>("/background").then(s => {if (alive) setStatus(s)}).catch(() => {if (alive) setError("Hintergrundprüfung nicht verfügbar.")}); }; refresh(); const timer = setInterval(refresh, 3000); return () => {alive = false; clearInterval(timer)}; }, []);
  async function toggle() { if (!status) return; try { setStatus(await apiPost("/background", {active:!status.active})); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Änderung fehlgeschlagen."); } }
  return <div id="settings-tray"><Bento><CardHead title="Hintergrund-Agent"/><p className="mb-3 text-sm text-ink-2">Prüft Aufgaben und lokales Budget, ohne Aufgaben auszuführen. Die KI-News-Prüfung kannst du in NOVA Pulse zusätzlich einschalten. Dabei können Kosten entstehen.</p><label><input type="checkbox" checked={status?.active ?? false} disabled={!status} onChange={() => void toggle()}/> Hintergrund-Agent aktiv</label><p role="status" className="mt-2 text-sm text-ink-3">{error || status?.lastError || (status ? `Prüfintervall: ${Math.round(status.intervalMs/60000)} Minuten` : "Wird geladen …")}</p></Bento></div>;
}
type Config = { hasApiKey: boolean; maskedApiKey: string; keySource: string; secureStorageAvailable: boolean; model: string; baseURL: string; dailyLimitUsd: number | null; inputPriceUsdPerMillion: number | null; outputPriceUsdPerMillion: number | null; allowUnknownModelPrices: boolean };
export default function Settings() {
  const { isPro } = useMode();
  const [config, setConfig] = useState<Config | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [preset, setPreset] = useState<"openrouter" | "openai" | null>(null);
  const [key, setKey] = useState("");
  const [priceIn, setPriceIn] = useState(""); const [priceOut, setPriceOut] = useState(""); const [daily, setDaily] = useState("");
  const [message, setMessage] = useState(""); const [saving, setSaving] = useState(false);
  useEffect(() => { let alive = true; apiGet<Config>("/config").then(c => { if (!alive) return; setConfig(c); setPriceIn(c.inputPriceUsdPerMillion?.toString() ?? ""); setPriceOut(c.outputPriceUsdPerMillion?.toString() ?? ""); setDaily(c.dailyLimitUsd?.toString() ?? ""); }).catch((e: unknown) => { if (alive) setMessage(e instanceof Error ? e.message : "Einstellungen nicht verfügbar."); }); return () => {alive = false}; }, []);
  async function save(e: FormEvent) {
    e.preventDefault(); if (!config || saving) return;
    if (isPro && (priceIn === "") !== (priceOut === "")) { setMessage("Bitte beide Preise eingeben oder beide leer lassen."); return; }
    if (!isPro && !key.trim()) { setMessage("Bitte einen Verbindungsschlüssel eingeben."); return; }
    setSaving(true); setMessage("");
    try { const saved = await apiPost<Config>("/config", isPro ? {apiKey: key, baseURL: config.baseURL, model: config.model, inputPriceUsdPerMillion: priceIn === "" ? null : Number(priceIn), outputPriceUsdPerMillion: priceOut === "" ? null : Number(priceOut), allowUnknownModelPrices: config.allowUnknownModelPrices, dailyLimitUsd: daily === "" ? null : Number(daily)} : {apiKey:key,...(preset === "openrouter" ? {baseURL:"https://openrouter.ai/api/v1",model:"openrouter/free"} : preset === "openai" ? {baseURL:"https://api.openai.com/v1",model:"gpt-4o"} : {})}); setConfig(saved); setKey(""); setShowKey(false); setPreset(null); setMessage("Lokal gespeichert."); }
    catch (error) {setMessage(error instanceof Error ? error.message : "Einstellungen konnten nicht gespeichert werden.");}
    finally {setSaving(false);}
  }
  const field = "mt-2 w-full rounded-lg border border-line bg-page p-3 text-ink";
  const provider = config?.baseURL.startsWith("https://openrouter.ai/") ? "OpenRouter" : config?.baseURL.startsWith("https://api.openai.com/") ? "OpenAI" : "eingerichteter Anbieter";
  if (!isPro) return <div className="space-y-6"><PageHeader title="Einstellungen" description="Deine KI-Verbindung auf einen Blick."/><BackgroundStatus/><div><Bento className="max-w-2xl"><div id="tour-provider"><CardHead title="KI-Verbindung"/></div><p className="mb-4 text-sm text-ink-3">Richte deine Verbindung ein und nutze NOVA für Fragen, Dokumente und KI-Nachrichten.</p>{!config?<p role="status">{message||"Wird geladen …"}</p>:<><p className="text-lg font-semibold">{config.hasApiKey?"Verbindungsschlüssel gespeichert":"Noch nicht verbunden"}</p><p className="mt-3 text-sm leading-relaxed text-ink-2">{config.hasApiKey?`Ein Schlüssel für ${provider} ist hinterlegt. Ob der Anbieter erreichbar ist, zeigt sich bei der nächsten Anfrage.`:`Für KI-Antworten brauchst du einen Schlüssel für ${provider}. Anfragen können Kosten verursachen.`}</p><p className="mt-2 text-xs text-ink-3">{config.secureStorageAvailable?"Neue Schlüssel werden verschlüsselt auf diesem Gerät gespeichert.":"Sicherer Speicher nicht verfügbar; ein neuer Schlüssel kann nicht gespeichert werden."}</p>{!showKey?<button type="button" className={`${btn.ghost} mt-5`} disabled={!config.secureStorageAvailable} onClick={()=>setShowKey(true)}>{config.hasApiKey?"Schlüssel ändern":"Schlüssel hinterlegen"}</button>:<form onSubmit={save} className="mt-5 space-y-3"><p className="text-sm text-ink-2">Aktueller Anbieter: {provider}. Optional kannst du zu einem voreingestellten Anbieter wechseln:</p><div className="flex flex-wrap gap-2"><button type="button" className={btn.ghost} aria-pressed={preset==="openrouter"} onClick={()=>setPreset("openrouter")}>OpenRouter · freie Modellauswahl</button><button type="button" className={btn.ghost} aria-pressed={preset==="openai"} onClick={()=>setPreset("openai")}>OpenAI · Standardmodell</button><button type="button" className={btn.ghost} aria-pressed={preset===null} onClick={()=>setPreset(null)}>Aktuellen Anbieter behalten</button></div><p className="text-xs text-ink-3">{preset?`Gewählt: ${preset === "openrouter" ? "OpenRouter" : "OpenAI"}. Der Schlüssel muss zu diesem Anbieter passen. Ein Wechsel wird erst beim Speichern übernommen.`:"Aktueller Anbieter und Modell bleiben unverändert."}</p><label className="block text-sm">Verbindungsschlüssel<input className={field} type="password" autoComplete="off" maxLength={512} value={key} onChange={e=>setKey(e.target.value)} required/></label><div className="flex gap-2"><button className={btn.primary} disabled={saving}>Sicher speichern</button><button type="button" className={btn.ghost} onClick={()=>{setKey("");setPreset(null);setShowKey(false)}}>Abbrechen</button></div></form>}<p role="status" className="mt-3 text-sm text-ink-2">{message}</p></>}</Bento></div></div>;
  return <div className="space-y-6"><PageHeader title="Einstellungen" description="Lokaler Anbieter, sicheres Schlüsselmanagement und Kostenschätzung." />
  <BackgroundStatus/>
  <div><Bento><div id="tour-provider"><CardHead title="KI-Anbieter" /></div>{!config ? <p role="status">{message || "Einstellungen werden geladen …"}</p> : <form onSubmit={save} className="space-y-4 max-w-2xl">
    <p className="text-sm text-ink-2">{config.secureStorageAvailable ? "Neue Schlüssel werden im sicheren Speicher des Betriebssystems verschlüsselt." : "Sicherer Speicher nicht verfügbar. Neue Schlüssel können nicht gespeichert werden."} {config.keySource === "environment" && "Der Umgebungsschlüssel ist nicht durch diese App verschlüsselt."}</p>
    <label className="block">API-Schlüssel · {config.hasApiKey ? config.maskedApiKey : "nicht hinterlegt"}<input className={field} type="password" autoComplete="off" maxLength={512} placeholder="Leer lassen, um den Schlüssel zu behalten" value={key} onChange={e => setKey(e.target.value)} disabled={!config.secureStorageAvailable}/></label>
    <label className="block">API-Endpunkt<input className={field} type="url" required value={config.baseURL} onChange={e => setConfig({...config, baseURL:e.target.value})}/></label>
    <label className="block">Modell-ID<input className={field} required maxLength={120} value={config.model} onChange={e => {setConfig({...config, model:e.target.value}); setPriceIn(""); setPriceOut("");}}/></label>
    <label id="tour-pricing" className="block">Eingabepreis USD / 1 Mio. Tokens<input className={field} type="number" min="0" max="100000" step="any" value={priceIn} onChange={e => setPriceIn(e.target.value)}/></label>
    <label className="block">Ausgabepreis USD / 1 Mio. Tokens<input className={field} type="number" min="0" max="100000" step="any" value={priceOut} onChange={e => setPriceOut(e.target.value)}/></label>
    <label className="block"><input type="checkbox" checked={config.allowUnknownModelPrices} onChange={e => setConfig({...config,allowUnknownModelPrices:e.target.checked})}/> Unbekannte Preise mit Ersatzschätzung zulassen</label>
    <p className="text-sm text-ink-3">Die Ersatzschätzung ist keine Preisgarantie. Monats- und Tageslimits sind lokale Schätzungen, keine Anbieterlimits.</p>
    <label className="block">Tageslimit USD (optional)<input className={field} type="number" min="0.0001" max="5" step="0.0001" value={daily} onChange={e => setDaily(e.target.value)}/></label>
    <button className={btn.primary} disabled={saving}>Speichern</button><span role="status" className="ml-3 text-sm text-ink-2">{message}</span>
  </form>}</Bento></div></div>;
}
