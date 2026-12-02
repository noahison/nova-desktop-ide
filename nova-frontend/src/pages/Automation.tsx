import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { queryClient } from "@/lib/queryClient";
import { desktopKeys, useWorkflows, type WorkflowListItem } from "@/lib/queries";
import { formatLocale } from "@/lib/i18n";
import WorkflowPrompt, { type GeneratedWorkflow } from "@/components/WorkflowPrompt";
import { toast } from "sonner";
import { Minus, Play, Plus, Trash2, Webhook, Brain, Filter, Send, Database, Timer } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Toggle, btn } from "@/components/nova/primitives";
import { cn } from "@/lib/utils";
import { HUES, IconBadge, type Hue } from "@/components/nova/visual";

type Kind = "trigger" | "llm" | "filter" | "store" | "output" | "delay";
interface Node {
  id: string;
  kind: Kind;
  title: string;
  x: number;
  y: number;
  config: Record<string, string>;
}
type RunState = "waiting" | "running" | "success" | "error";
type WorkflowRun = {id:string;status:"running"|"success"|"error";nodes:Record<string,{status:RunState;message?:string;output?:string}>};
const INTERVALS = ["15m", "30m", "hourly", "6h", "12h", "daily", "weekly", "monthly", "custom"] as const;
type ScheduleInterval = (typeof INTERVALS)[number];
type EveryUnit = "minutes" | "hours" | "days";
type Schedule = {workflowId:string;scheduleEnabled:boolean;scheduleInterval:ScheduleInterval;dailyTime:string;everyCount:number;everyUnit:EveryUnit;weekday:number;monthDay:number;input:string;lastRunAt:string|null;nextRunAt:string|null};
type ScheduleStatus = {dailyLimit:number|null;todayCount:number|null;schedules:Schedule[];schedulesKnown:boolean};

// API responses are untrusted: an older backend or partial response must not break the view.
function normalizeScheduleStatus(value: unknown): ScheduleStatus {
  const data = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const rawSchedules = Array.isArray(data.schedules) ? data.schedules : [];
  const schedules: Schedule[] = [];
  let schedulesKnown = Array.isArray(data.schedules);
  for (const entry of rawSchedules) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) { schedulesKnown = false; continue; }
    const item = entry as Record<string, unknown>;
    if (typeof item.workflowId !== "string" || typeof item.scheduleEnabled !== "boolean") { schedulesKnown = false; continue; }
    schedules.push({
      workflowId: item.workflowId,
      scheduleEnabled: item.scheduleEnabled,
      scheduleInterval: INTERVALS.includes(item.scheduleInterval as ScheduleInterval) ? item.scheduleInterval as ScheduleInterval : "hourly",
      dailyTime: typeof item.dailyTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(item.dailyTime) ? item.dailyTime : "09:00",
      everyCount: typeof item.everyCount === "number" && Number.isInteger(item.everyCount) && item.everyCount >= 1 && item.everyCount <= 525600 ? item.everyCount : 1,
      everyUnit: item.everyUnit === "minutes" || item.everyUnit === "days" ? item.everyUnit : "hours",
      weekday: typeof item.weekday === "number" && Number.isInteger(item.weekday) && item.weekday >= 0 && item.weekday <= 6 ? item.weekday : 1,
      monthDay: typeof item.monthDay === "number" && Number.isInteger(item.monthDay) && item.monthDay >= 1 && item.monthDay <= 28 ? item.monthDay : 1,
      input: typeof item.input === "string" ? item.input : "",
      lastRunAt: typeof item.lastRunAt === "string" ? item.lastRunAt : null,
      nextRunAt: typeof item.nextRunAt === "string" && Number.isFinite(Date.parse(item.nextRunAt)) ? item.nextRunAt : null,
    });
  }
  const dailyLimit = typeof data.dailyLimit === "number" && Number.isInteger(data.dailyLimit) && data.dailyLimit >= 1 && data.dailyLimit <= 100 ? data.dailyLimit : null;
  const todayCount = typeof data.todayCount === "number" && Number.isInteger(data.todayCount) && data.todayCount >= 0 ? data.todayCount : null;
  return { dailyLimit, todayCount, schedules, schedulesKnown };
}

const KIND_HUE: Record<Kind, Hue> = { trigger: "sage", llm: "amber", filter: "sky", store: "teal", delay: "neutral", output: "coral" };

const KIND_META: Record<Kind, { label: string; icon: typeof Webhook; defaults: Record<string, string> }> = {
  trigger: { label: "Manueller Start", icon: Webhook, defaults: {} },
  llm: { label: "KI-Schritt", icon: Brain, defaults: { model: "gpt-5-mini", prompt: "Classify intent: {{body}}", temperature: "0.2" } },
  filter: { label: "Textfilter", icon: Filter, defaults: { expression: "contains:Begriff" } },
  store: { label: "Dokument vorschlagen", icon: Database, defaults: { title: "Workflow-Vorschlag" } },
  delay: { label: "Wartezeit", icon: Timer, defaults: { duration: "1s" } },
  output: { label: "Lokales Ergebnis", icon: Send, defaults: { channel: "local" } },
};

const W = 200;
const H = 88;
const GRID = 16;

function AutomationStudio() {
  const { t } = useTranslation();
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<[string, string][]>([]);
  const [workflowId, setWorkflowId] = useState("");
  const [workflowName, setWorkflowName] = useState("");
  const cache = useQueryClient();
  const workflowsQuery = useWorkflows();
  const [workflows, setWorkflows] = useState<WorkflowListItem[]>([]);
  const [notice, setNotice] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [snap, setSnap] = useState(true);
  const [run, setRun] = useState<Record<string, {status:RunState;message?:string;output?:string}>>({});
  const [runId, setRunId] = useState("");
  const [running, setRunning] = useState(false);
  const [runInput, setRunInput] = useState("");
  const [schedules, setSchedules] = useState<ScheduleStatus | null>(null);
  const [scheduleInterval, setScheduleInterval] = useState<ScheduleInterval>("hourly");
  const [dailyTime, setDailyTime] = useState("09:00");
  const [everyCount, setEveryCount] = useState("1");
  const [everyUnit, setEveryUnit] = useState<EveryUnit>("hours");
  const [weekday, setWeekday] = useState("1");
  const [monthDay, setMonthDay] = useState("1");
  const [scheduleInput, setScheduleInput] = useState("");
  const [dailyLimit, setDailyLimit] = useState("10");
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [wire, setWire] = useState<{ from: string; x: number; y: number } | null>(null);
  const wireRef = useRef<{ from: string; x: number; y: number } | null>(null);
  const drag = useRef<{ id: string; ox: number; oy: number } | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const openedFromPrompt = useRef("");
  const selected = nodes.find((n) => n.id === sel) ?? null;

  const loadWorkflows = async () => { const result = await workflowsQuery.refetch(); if (result.error) setNotice(errorText(result.error) || t("automation.unavailable")); };
  const loadSchedules = async () => { try { const state=normalizeScheduleStatus(await apiGet<unknown>("/workflows/schedule")); setSchedules(state); setDailyLimit(String(state.dailyLimit ?? 10)); } catch(e) { setNotice(errorText(e)||t("automation.schedulesFailed")); } };
  useEffect(() => { if (workflowsQuery.data) setWorkflows(workflowsQuery.data); }, [workflowsQuery.data]);
  useEffect(() => { if (workflowsQuery.error) setNotice(errorText(workflowsQuery.error) || t("automation.unavailable")); }, [workflowsQuery.error, t]);
  useEffect(() => { void loadSchedules(); }, []);
  const currentSchedule = schedules?.schedules.find(s=>s.workflowId===workflowId);
  useEffect(() => { setScheduleInterval(currentSchedule?.scheduleInterval??"hourly"); setDailyTime(currentSchedule?.dailyTime??"09:00"); setEveryCount(String(currentSchedule?.everyCount??1)); setEveryUnit(currentSchedule?.everyUnit??"hours"); setWeekday(String(currentSchedule?.weekday??1)); setMonthDay(String(currentSchedule?.monthDay??1)); setScheduleInput(currentSchedule?.input??""); }, [workflowId,currentSchedule?.scheduleInterval,currentSchedule?.dailyTime,currentSchedule?.everyCount,currentSchedule?.everyUnit,currentSchedule?.weekday,currentSchedule?.monthDay,currentSchedule?.input]);
  const updateSchedule = async (enabled:boolean) => {
    if (!workflowId || !schedules || scheduleBusy || (enabled && (!schedules.schedulesKnown || schedules.dailyLimit === null))) return;
    const count = Number(everyCount);
    const max = everyUnit === "minutes" ? 525600 : everyUnit === "hours" ? 8760 : 366;
    if (enabled && scheduleInterval === "custom" && (!Number.isInteger(count) || count < 1 || count > max)) { setNotice(t("automation.customInvalid")); return; }
    if (enabled && !window.confirm(t("automation.scheduleConfirm", { limit: schedules.dailyLimit }))) return;
    setScheduleBusy(true);
    try { const status=normalizeScheduleStatus(await apiPost<unknown>("/workflows/schedule",{id:workflowId,enabled,interval:scheduleInterval,dailyTime,input:scheduleInput,everyCount:Number.isInteger(count)&&count>=1?count:1,everyUnit,weekday:Number(weekday),monthDay:Number(monthDay),confirmed:enabled}));setSchedules(status);setNotice(status.schedulesKnown ? (enabled?t("automation.enabled"):t("automation.disabled")) : t("automation.refreshStatus")); }
    catch(e){setNotice(errorText(e)||t("automation.scheduleFailed"));} finally{setScheduleBusy(false);}
  };
  const updateLimit = async () => {
    const limit=Number(dailyLimit);if(!Number.isInteger(limit)||limit<1||limit>100){setNotice(t("automation.limitRange"));return;}
    if(!window.confirm(t("automation.limitConfirm", { limit })))return;
    setScheduleBusy(true);try{const status=normalizeScheduleStatus(await apiPost<unknown>("/workflows/schedule/limit",{limit,confirmed:true}));setSchedules(status);setNotice(status.dailyLimit === limit ? t("automation.limitSaved") : t("automation.refreshStatus"));}catch(e){setNotice(errorText(e)||t("automation.limitFailed"));}finally{setScheduleBusy(false);}
  };
  const showGenerated = (saved: GeneratedWorkflow) => {
    const graph = saved.graph as { nodes: (Node & { type?: string })[]; edges: { source: string; target: string }[] };
    const next = [{ id: saved.id, name: saved.name, graph: saved.graph }, ...workflows.filter(item => item.id !== saved.id)];
    cache.setQueryData(desktopKeys.workflows, next);
    setWorkflows(next);
    setWorkflowId(saved.id); setWorkflowName(saved.name); setNodes(graph.nodes); setEdges(graph.edges.map(edge => [edge.source, edge.target]));
    setSel(graph.nodes[0]?.id ?? null); setRun({}); setRunId(""); setNotice(t("automation.generated"));
    void loadSchedules();
  };
  const openWorkflow = (id: string, noticeText = "") => {
    if (running) return;
    setRun({}); setRunId("");
    if (!id) { setWorkflowId(""); setWorkflowName(""); setNodes([]); setEdges([]); setSel(null); return; }
    const w = workflows.find(x => x.id === id); if (!w) return;
    try {
      const ns = w.graph.nodes as (Node & {type:string})[];
      const es = w.graph.edges as {source:string;target:string}[];
      if (!Array.isArray(ns) || !Array.isArray(es) || ns.some(n => !n || !(n.kind in KIND_META) || typeof n.x !== "number" || typeof n.y !== "number" || typeof n.title !== "string" || !n.config || typeof n.config !== "object") || es.some(e => !e || typeof e.source !== "string" || typeof e.target !== "string")) throw new Error(t("automation.badFormat"));
      setWorkflowId(id); setWorkflowName(w.name); setNodes(ns); setEdges(es.map(e => [e.source,e.target])); setSel(null); setNotice(noticeText);
    } catch (e) { setNotice(errorText(e) || t("automation.invalid")); }
  };
  useEffect(() => {
    const query = window.location.hash.includes("?") ? window.location.hash.slice(window.location.hash.indexOf("?") + 1) : window.location.search.slice(1);
    const id = new URLSearchParams(query).get("workflow") ?? "";
    if (!id || openedFromPrompt.current === id || !workflows.some(item => item.id === id)) return;
    openedFromPrompt.current = id;
    openWorkflow(id, t("automation.generated"));
  }, [workflows]);
  const saveWorkflow = async () => { try {
    const saved = await apiPost<{id:string}>("/workflows", { ...(workflowId ? {id:workflowId} : {}), name:workflowName, graph:{nodes:nodes.map(n => ({...n,type:n.kind})),edges:edges.map(([source,target])=>({source,target}))} });
    setWorkflowId(saved.id); setNotice(t("automation.saved")); await loadWorkflows(); await loadSchedules(); return saved.id;
  } catch (e) { setNotice(errorText(e) || t("automation.saveFailed")); return undefined; } };
  const startRun = async () => {
    if (running) return;
    if (nodes.some(n => n.kind === "llm") && !window.confirm(t("automation.runConfirm"))) return;
    setRunning(true); setNotice(t("automation.starting"));
    try { const id = await saveWorkflow(); if (!id) { setRunning(false); return; }
      const result = await apiPost<WorkflowRun>("/workflows/run", {id,input:runInput}); setRun(result.nodes); setRunId(result.id);
    } catch (e) { setNotice(errorText(e) || t("automation.startFailed")); setRunning(false); }
  };
  useEffect(() => {
    if (!runId) return;
    let active = true; let timer: ReturnType<typeof setTimeout>;
    async function poll() { try { const result = await apiGet<WorkflowRun>(`/workflows/run?id=${encodeURIComponent(runId)}`); if (!active) return; setRun(result.nodes);
      if (result.status === "running") timer = setTimeout(poll, 300); else { setRunning(false); setNotice(result.status === "success" ? t("automation.finished") : t("automation.finishedErrors")); }
    } catch (e) { if (active) { setRunning(false); setNotice(errorText(e) || t("automation.statusFailed")); } } }
    void poll(); return () => {active=false;clearTimeout(timer)};
  }, [runId]);

  const toCanvas = (e: RPointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left + canvasRef.current!.scrollLeft) / zoom, y: (e.clientY - r.top + canvasRef.current!.scrollTop) / zoom };
  };

  const onNodeDown = (e: RPointerEvent<HTMLDivElement>, n: Node) => {
    if ((e.target as HTMLElement).closest("[data-port]")) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const p = toCanvas(e);
    drag.current = { id: n.id, ox: p.x - n.x, oy: p.y - n.y };
    setSel(n.id);
  };
  const onMove = (e: RPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const p = toCanvas(e);
    let x = Math.max(0, p.x - drag.current.ox);
    let y = Math.max(0, p.y - drag.current.oy);
    if (snap) {
      x = Math.round(x / GRID) * GRID;
      y = Math.round(y / GRID) * GRID;
    }
    const id = drag.current.id;
    setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, x, y } : n)));
  };
  const onUp = () => {
    drag.current = null;
  };

  const addNode = (kind: Kind) => {
    const id = `n${Date.now()}`;
    const maxX = Math.max(...nodes.map((n) => n.x), 0);
    setNodes((ns) => [...ns, { id, kind, title: t(`automation.kinds.${kind}`), x: Math.min(maxX, 864), y: 384, config: { ...KIND_META[kind].defaults } }]);
    setSel(id);
  };
  const removeNode = (id: string) => {
    setNodes((ns) => ns.filter((n) => n.id !== id));
    setEdges((es) => es.filter(([a, b]) => a !== id && b !== id));
    setSel(null);
  };
  const rememberWire = (next: { from: string; x: number; y: number } | null) => {
    wireRef.current = next;
    setWire(next);
  };
  const finishLink = (from: string, to: string) => {
    if (from !== to && !edges.some(([a, b]) => a === from && b === to)) {
      setEdges((es) => [...es, [from, to]]);
      toast(t("automation.connected"), { description: `${nodes.find((n) => n.id === from)?.title} → ${nodes.find((n) => n.id === to)?.title}` });
    }
    setConnectFrom(null);
    rememberWire(null);
  };
  const onPortDown = (e: RPointerEvent<HTMLButtonElement>, id: string, side: "in" | "out") => {
    e.stopPropagation();
    e.preventDefault();
    if (side === "in") {
      if (connectFrom) finishLink(connectFrom, id);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    setConnectFrom(id);
    const p = toCanvas(e);
    rememberWire({ from: id, x: p.x, y: p.y });
  };
  const onPortMove = (e: RPointerEvent<HTMLButtonElement>) => {
    if (!wireRef.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const p = toCanvas(e);
    rememberWire({ from: wireRef.current.from, x: p.x, y: p.y });
  };
  const onPortUp = (e: RPointerEvent<HTMLButtonElement>) => {
    const current = wireRef.current;
    if (!current) return;
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const port = hit instanceof Element ? hit.closest("[data-port='in']") : null;
    const to = port?.getAttribute("data-node") ?? "";
    if (to) finishLink(current.from, to);
    else rememberWire(null);
  };

  const pos = Object.fromEntries(nodes.map((n) => [n.id, n]));

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="automation-page">
      <div className="max-h-[46%] shrink-0 overflow-y-auto">
      <WorkflowPrompt onSaved={showGenerated} />
      <div className="border-b border-line">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <span className="micro-label">{t("nav.automation")}</span>
          <select className="rounded border border-line bg-page p-1" value={workflowId} disabled={running} onChange={e => openWorkflow(e.target.value)} aria-label={t("automation.pick")}><option value="">{t("automation.new")}</option>{workflows.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
          <input className="rounded border border-line bg-page p-1" placeholder={t("automation.name")} maxLength={100} value={workflowName} onChange={e => setWorkflowName(e.target.value)} aria-label={t("automation.name")} />
          <button type="button" className={btn.ghost} onClick={() => void saveWorkflow()} disabled={!workflowName.trim()}>{t("automation.save")}</button>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <label className="mr-2 flex items-center gap-2 text-[13px] text-ink-3">
            {t("automation.snap")}
            <Toggle checked={snap} onChange={setSnap} testId="automation-snap-toggle" label={t("automation.snap")} />
          </label>
          <div className="flex items-center rounded-md border border-line">
            <button type="button" className="grid size-7 place-items-center text-ink-2 hover:bg-raised" onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.1).toFixed(1)))} data-testid="automation-zoom-out" aria-label={t("automation.zoomOut")}><Minus className="size-3" /></button>
            <span className="num w-12 text-center font-mono text-[12px] text-ink-2" data-testid="automation-zoom-level">{Math.round(zoom * 100)}%</span>
            <button type="button" className="grid size-7 place-items-center text-ink-2 hover:bg-raised" onClick={() => setZoom((z) => Math.min(1.4, +(z + 0.1).toFixed(1)))} data-testid="automation-zoom-in" aria-label={t("automation.zoomIn")}><Plus className="size-3" /></button>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger className={btn.ghost} data-testid="automation-add-node-button">
              <Plus className="size-3.5" /> {t("automation.add")}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {(Object.keys(KIND_META) as Kind[]).map((k) => {
                const Icon = KIND_META[k].icon;
                return (
                  <DropdownMenuItem key={k} onClick={() => addNode(k)} data-testid={`automation-add-${k}`}>
                    <Icon className="size-3.5" /> {t(`automation.kinds.${k}`)}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
          <input className="w-32 rounded border border-line bg-page p-1" placeholder={t("automation.startText")} aria-label={t("automation.startLabel")} maxLength={4000} value={runInput} onChange={e=>setRunInput(e.target.value)} />
          <button type="button" className={btn.primary} disabled={running || !workflowName.trim() || !nodes.length} onClick={() => void startRun()} data-testid="automation-test-run-button">
            <Play className="size-3.5" /> {running ? t("automation.runningButton") : t("automation.start")}
          </button>
        </div>
      </div>
      <p role="status" className="h-5 truncate px-4 text-[12px] leading-5 text-ink-2" title={notice}>{notice || "\u00a0"}</p>
      </div>

      <section aria-label={t("automation.schedule")} className="flex shrink-0 flex-wrap items-end gap-3 border-b border-line px-4 py-3 text-sm">
        <label>{t("automation.interval")} <select aria-label={t("automation.intervalLabel")} className="rounded border border-line bg-page p-1" value={scheduleInterval} onChange={e=>setScheduleInterval(e.target.value as ScheduleInterval)}>{INTERVALS.map(id=><option key={id} value={id}>{t(`automation.${id==="15m"?"every15":id==="30m"?"every30":id==="6h"?"every6h":id==="12h"?"every12h":id}`)}</option>)}</select></label>
        {scheduleInterval==="weekly" && <label>{t("automation.weekday")} <select aria-label={t("automation.weekday")} className="rounded border border-line bg-page p-1" value={weekday} onChange={e=>setWeekday(e.target.value)}>{[0,1,2,3,4,5,6].map(day=><option key={day} value={day}>{t(`automation.weekdays.${day}`)}</option>)}</select></label>}
        {scheduleInterval==="monthly" && <label>{t("automation.monthDay")} <input aria-label={t("automation.monthDay")} className="w-16 rounded border border-line bg-page p-1" type="number" min={1} max={28} value={monthDay} onChange={e=>setMonthDay(e.target.value)} /></label>}
        {(scheduleInterval==="daily"||scheduleInterval==="weekly"||scheduleInterval==="monthly") && <label>{t("automation.time")} <input aria-label={t("automation.timeLabel")} className="rounded border border-line bg-page p-1" type="time" value={dailyTime} onChange={e=>setDailyTime(e.target.value)} /></label>}
        {scheduleInterval==="custom" && <><label>{t("automation.everyCount")} <input aria-label={t("automation.everyCount")} className="w-24 rounded border border-line bg-page p-1" type="number" min={1} max={525600} value={everyCount} onChange={e=>setEveryCount(e.target.value)} /></label><label>{t("automation.everyUnit")} <select aria-label={t("automation.everyUnit")} className="rounded border border-line bg-page p-1" value={everyUnit} onChange={e=>setEveryUnit(e.target.value as EveryUnit)}><option value="minutes">{t("automation.units.minutes")}</option><option value="hours">{t("automation.units.hours")}</option><option value="days">{t("automation.units.days")}</option></select></label></>}
        <label>{t("automation.startText")} <input aria-label={t("automation.autoText")} className="rounded border border-line bg-page p-1" maxLength={4000} value={scheduleInput} onChange={e=>setScheduleInput(e.target.value)} /></label>
        <button type="button" className={btn.ghost} disabled={!workflowId||!schedules?.schedulesKnown||schedules.dailyLimit===null||scheduleBusy||running} onClick={()=>void updateSchedule(true)}>{t("automation.enable")}</button>
        {currentSchedule?.scheduleEnabled && <button type="button" className={btn.ghost} disabled={scheduleBusy} onClick={()=>void updateSchedule(false)}>{t("automation.disable")}</button>}
        <label>{t("automation.dailyLimit")} <input aria-label={t("automation.dailyLimitLabel")} type="number" min={1} max={100} className="w-16 rounded border border-line bg-page p-1" value={dailyLimit} onChange={e=>setDailyLimit(e.target.value)} /></label>
        <button type="button" className={btn.ghost} disabled={!schedules||scheduleBusy} onClick={()=>void updateLimit()}>{t("automation.saveLimit")}</button>
        <button type="button" className={btn.ghost} onClick={()=>void loadSchedules()}>{t("automation.refresh")}</button>
        <p className="w-full pb-1 text-sm leading-5 text-ink-2">{t("automation.today", { count: schedules?.todayCount ?? "—", limit: schedules?.dailyLimit ?? "—" })} {!schedules?.schedulesKnown || schedules.dailyLimit === null ? t("automation.incomplete") : currentSchedule?.scheduleEnabled ? (currentSchedule.nextRunAt ? t("automation.next", { time: new Date(currentSchedule.nextRunAt).toLocaleString(formatLocale()) }) : t("automation.unknownNext")) : t("automation.pickSchedule")} {t("automation.scheduleNote")}</p>
      </section>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_300px]">
        <div className="relative min-h-0">
        <div
          ref={canvasRef}
          className="line-grid relative h-full overflow-auto bg-page"
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerDown={() => {
            setSel(null);
            setConnectFrom(null);
            rememberWire(null);
          }}
          data-testid="automation-canvas"
        >
          <div className="relative origin-top-left" style={{ transform: `scale(${zoom})`, width: 1200, height: 560 }}>
            <svg className="pointer-events-none absolute inset-0" width={1200} height={560}>
              {edges.map(([a, b]) => {
                const s = pos[a];
                const t = pos[b];
                if (!s || !t) return null;
                const x1 = s.x + W;
                const y1 = s.y + 58;
                const x2 = t.x;
                const y2 = t.y + 58;
                const dx = Math.max(40, (x2 - x1) / 2);
                const hot = sel === a || sel === b;
                const done = run[a]?.status === "success" && run[b]?.status === "success";
                return (
                  <path
                    key={`${a}-${b}`}
                    d={`M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke={done ? "#34D399" : hot ? "#E5A93B" : "#3A3A42"}
                    strokeWidth={1.75}
                  />
                );
              })}
              {wire && pos[wire.from] && (
                <path d={`M ${pos[wire.from].x + W} ${pos[wire.from].y + 58} L ${wire.x} ${wire.y}`} fill="none" stroke="#E5A93B" strokeWidth={1.75} data-testid="automation-wire" />
              )}
            </svg>
            {nodes.map((n) => {
              const Icon = KIND_META[n.kind].icon;
              const r = run[n.id]?.status ?? "waiting";
              return (
                <div
                  key={n.id}
                  onPointerDown={(e) => onNodeDown(e, n)}
                  data-testid={`automation-node-${n.id}`}
                  className={cn(
                    "absolute cursor-grab select-none overflow-hidden rounded-xl border bg-panel transition-[border-color,background-color,box-shadow] duration-150 active:cursor-grabbing",
                    sel === n.id ? "border-sky/60" : "border-line hover:bg-raised",
                    r === "success" && sel !== n.id && "border-ok/50",
                    r === "error" && "border-err/50",
                  )}
                  style={{ left: n.x, top: n.y, width: W, height: H }}
                >
                  <div className="flex h-7 items-center justify-between px-3" style={{ background: `${HUES[KIND_HUE[n.kind]]}1F`, borderBottom: `1px solid ${HUES[KIND_HUE[n.kind]]}30` }}>
                    <span className="text-[10.5px] font-medium uppercase tracking-[0.08em]" style={{ color: HUES[KIND_HUE[n.kind]] }}>{t(`automation.kinds.${n.kind}`)}</span>
                    <span
                      className={cn("inline-flex h-4 items-center rounded-full px-1.5 text-[9.5px] font-medium", r === "running" && "animate-live")}
                      style={{ background: r === "success" ? "#34D39926" : r === "running" ? "#E5A93B26" : r === "error" ? "#FF525226" : "#25273080", color: r === "success" ? "#34D399" : r === "running" ? "#E5A93B" : r === "error" ? "#FF6B6B" : "#A0A0A8" }}
                      title={run[n.id]?.message}
                      data-testid={`automation-node-status-${n.id}`}
                    >
                      {t(`automation.run.${r}`)}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 px-3" style={{ height: H - 28 }}>
                    <IconBadge icon={Icon} hue={KIND_HUE[n.kind]} size="sm" />
                    <div className="min-w-0">
                      <div className="truncate text-[14px] font-medium text-ink">{n.title}</div>
                      <div className="truncate font-mono text-[10.5px] text-ink-3">{Object.values(n.config)[0]}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    data-port="in"
                    data-node={n.id}
                    onPointerDown={(e) => onPortDown(e, n.id, "in")}
                    title={t("automation.connectHelp")}
                    className={cn("absolute -left-1 top-[58px] size-4 -translate-y-1/2 rounded-full border-2 bg-page", connectFrom ? "border-amber" : "border-ink-2")}
                    data-testid={`automation-port-in-${n.id}`}
                    aria-label={t("automation.portIn")}
                  />
                  <button
                    type="button"
                    data-port="out"
                    data-node={n.id}
                    onPointerDown={(e) => onPortDown(e, n.id, "out")}
                    onPointerMove={onPortMove}
                    onPointerUp={onPortUp}
                    title={t("automation.connectHelp")}
                    className={cn("absolute -right-1 top-[58px] size-4 -translate-y-1/2 rounded-full border-2 bg-page", connectFrom === n.id ? "border-sky bg-sky" : "border-ink-2")}
                    data-testid={`automation-port-out-${n.id}`}
                    aria-label={t("automation.portOut")}
                  />
                </div>
              );
            })}
          </div>
        </div>
        <p className="pointer-events-none absolute bottom-3 left-3 z-10 max-w-lg rounded-md border border-line bg-panel px-3 py-1.5 text-[13px] leading-5 text-ink-2" data-testid="automation-connect-hint">
          {connectFrom ? t("automation.connectHint") : t("automation.connectHelp")}
        </p>
        </div>

        <aside className="flex min-h-0 flex-col overflow-hidden border-l border-line bg-panel" data-testid="automation-config-panel">
          <div className="flex h-11 items-center justify-between border-b border-line px-5">
            <span className="micro-label">{t("automation.inspector")}</span>
            {selected && (
              <button type="button" className={btn.quiet} onClick={() => removeNode(selected.id)} data-testid="automation-delete-node" aria-label={t("automation.remove")}>
                <Trash2 className="size-3.5" />
              </button>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
          {selected ? (
            <div key={selected.id} className="space-y-5 px-5 py-5 animate-fade-up">
              <div>
                <label className="micro-label mb-1.5 block">{t("automation.nodeName")}</label>
                <input
                  value={selected.title}
                  onChange={(e) => setNodes((ns) => ns.map((n) => (n.id === selected.id ? { ...n, title: e.target.value } : n)))}
                  className="h-8 w-full rounded-md border border-line bg-page px-2.5 text-[14px] text-ink outline-none focus:border-[#3A3A42]"
                  data-testid="automation-node-name-input"
                />
              </div>
              {Object.entries(selected.config).map(([k, v]) => (
                <div key={k}>
                  <label className="micro-label mb-1.5 block">{k}</label>
                  {k === "prompt" || k === "template" ? (
                    <textarea
                      value={v}
                      rows={3}
                      onChange={(e) => setNodes((ns) => ns.map((n) => (n.id === selected.id ? { ...n, config: { ...n.config, [k]: e.target.value } } : n)))}
                      className="w-full resize-none rounded-md border border-line bg-page p-2.5 font-mono text-[13px] text-ink-2 outline-none focus:border-[#3A3A42]"
                      data-testid={`automation-config-${k}`}
                    />
                  ) : (
                    <input
                      value={v}
                      onChange={(e) => setNodes((ns) => ns.map((n) => (n.id === selected.id ? { ...n, config: { ...n.config, [k]: e.target.value } } : n)))}
                      className="h-8 w-full rounded-md border border-line bg-page px-2.5 font-mono text-[13px] text-ink-2 outline-none focus:border-[#3A3A42]"
                      data-testid={`automation-config-${k}`}
                    />
                  )}
                </div>
              ))}
              {run[selected.id]?.message && <p role="status" className="whitespace-pre-wrap text-sm text-ink-2">{run[selected.id].message}</p>}
              {run[selected.id]?.output !== undefined && <p className="whitespace-pre-wrap text-sm text-ink-2">{run[selected.id].output}</p>}
              <div className="border-t border-line pt-4 font-mono text-[12px] leading-relaxed text-ink-3">
                <div>id: {selected.id}</div>
                <div>pos: {selected.x}, {selected.y}</div>
                <div>in: {edges.filter(([, b]) => b === selected.id).length} · out: {edges.filter(([a]) => a === selected.id).length}</div>
              </div>
            </div>
          ) : (
            <div className="px-5 py-6 text-[14px] leading-relaxed text-ink-2" data-testid="automation-config-empty">
{t("automation.empty")}
            </div>
          )}
          </div>
          <div className="shrink-0 border-t border-line px-5 py-3 font-mono text-[12px] leading-5 text-ink-2">
            {t("automation.counts", { nodes: nodes.length, edges: edges.length })}<br />{t("automation.footer")}
          </div>
        </aside>
      </div>
    </div>
  );
}

export default function Automation() {
  return <QueryClientProvider client={queryClient}><AutomationStudio /></QueryClientProvider>;
}
