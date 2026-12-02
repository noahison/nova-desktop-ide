import {useEffect,useMemo,useState} from "react";
import {useTranslation} from "react-i18next";
import {Activity,Coins,Gauge as GaugeIcon,Search,Wallet} from "lucide-react";
import {apiGet} from "@/lib/api";
import {errorText} from "@/lib/errors";
import {Bento,CardHead,Gauge,Pill,StatCard,ThickBar} from "@/components/nova/visual";
import {PageHeader} from "@/components/nova/primitives";
type Status={monthlyEstimatedUsd:number;monthlyLimitUsd:number;dailyEstimatedUsd:number;dailyLimitUsd?:number};
type Log={time:string;message:string};
type Session={totalTokens:number;tokensPerSecond:number};
function sessionOf(value: unknown): Session | null {
  if (!value || typeof value !== "object") return null;
  const session = (value as { session?: unknown }).session;
  if (!session || typeof session !== "object") return null;
  const row = session as { totalTokens?: unknown; tokensPerSecond?: unknown };
  if (typeof row.totalTokens !== "number" || typeof row.tokensPerSecond !== "number") return null;
  return { totalTokens: row.totalTokens, tokensPerSecond: row.tokensPerSecond };
}
export default function Analytics(){
 const {t}=useTranslation();
 const [status,setStatus]=useState<Status|null>(null);const [logs,setLogs]=useState<Log[]>([]);const [session,setSession]=useState<Session|null>(null);const [error,setError]=useState("");const [query,setQuery]=useState("");
 useEffect(()=>{let active=true;async function refresh(){try{const [s,l,monitor]=await Promise.all([apiGet<Status>("/status"),apiGet<Log[]>("/logs"),apiGet<unknown>("/inference/monitor").catch(()=>null)]);if(active){setStatus(s);setLogs(l);setSession(sessionOf(monitor));setError("")}}catch(e){if(active)setError(errorText(e)||t("analytics.unavailable"))}}void refresh();const timer=window.setInterval(()=>void refresh(),3000);return()=>{active=false;window.clearInterval(timer)}},[t]);
 const filtered=useMemo(()=>logs.slice().reverse().filter(l=>(l.time+" "+l.message).toLocaleLowerCase().includes(query.toLocaleLowerCase())),[logs,query]);
 const pct=status&&status.monthlyLimitUsd>0?Math.max(0,Math.round(status.monthlyEstimatedUsd/status.monthlyLimitUsd*100)):0;
 return <div className="space-y-8"><PageHeader eyebrow={t("analytics.eyebrow")} title={t("nav.analytics")} description={t("analytics.description")}/>{error&&<p role="alert" className="text-err">{error}</p>}
 <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4" data-testid="analytics-metrics"><StatCard label={t("analytics.today")} value={status?`$${status.dailyEstimatedUsd.toFixed(4)}`:"—"} sub={t("analytics.localCost")} icon={Coins} hue="amber"/><StatCard label={t("analytics.tokens")} value={session?String(session.totalTokens):"—"} sub={session?`${session.tokensPerSecond.toFixed(1)} ${t("analytics.speed")}`:t("analytics.tokensHint")} icon={GaugeIcon} hue="amber"/><StatCard label={t("analytics.month")} value={status?`$${status.monthlyEstimatedUsd.toFixed(4)}`:"—"} sub={t("analytics.notInvoice")} icon={Wallet} hue="sage"/><Bento className="flex flex-col items-center justify-center p-5"><Gauge value={pct} unit="%" label={status?t("analytics.monthGauge",{amount:status.monthlyLimitUsd.toFixed(2)}) : t("analytics.loadingBudget")} hue="amber" size={150}/></Bento><StatCard label={t("analytics.events")} value={String(logs.length)} sub={t("analytics.sessionCap")} icon={Activity} hue="sky"/></div>
 <div className="grid grid-cols-12 gap-5"><Bento className="col-span-12 xl:col-span-8"><CardHead title={t("analytics.costs")} icon={Coins} hue="amber"/><p className="text-sm leading-relaxed text-ink-2">{t("analytics.costsBody")}</p><div className="mt-6 flex justify-between gap-4 text-sm"><span className="text-ink-2">{t("analytics.monthBudget")}</span><strong>{status?`$${status.monthlyEstimatedUsd.toFixed(4)} / $${status.monthlyLimitUsd.toFixed(2)}`:"—"}</strong></div><ThickBar value={Math.min(pct,100)} className="mt-3"/><p className="mt-5 text-xs text-ink-3">{t("analytics.noHistory")}</p></Bento><Bento className="col-span-12 xl:col-span-4"><CardHead title={t("analytics.budget")} icon={GaugeIcon} hue="sage"/><div className="num text-[40px] font-semibold">{status?`${pct}%`:"—"}</div><p className="mt-2 text-sm text-ink-3">{t("analytics.share")}</p></Bento></div>
 <Bento testId="analytics-logs"><CardHead title={t("analytics.activity")} icon={Activity} hue="sky" action={<Pill tone="ok">{t("analytics.every3s")}</Pill>}/><label className="mb-5 flex max-w-lg items-center gap-2 rounded-lg border border-line bg-page px-3"><Search className="size-4 text-ink-3"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder={t("analytics.searchPlaceholder")} aria-label={t("analytics.search")} className="h-10 w-full bg-transparent text-sm outline-none"/></label><div className="max-h-[450px] space-y-2 overflow-auto">{filtered.length?filtered.map((l,i)=><div key={`${l.time}-${i}`} className="grid gap-2 rounded-lg border border-line bg-page/50 px-4 py-3 text-sm sm:grid-cols-[180px_1fr]"><time className="font-mono text-ink-3">{l.time}</time><span className="break-words text-ink-2">{l.message}</span></div>):<p className="text-ink-3">{logs.length?t("analytics.noMatch"):t("analytics.empty")}</p>}</div></Bento></div>
}
