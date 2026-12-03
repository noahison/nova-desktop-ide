export const CHORDS = {
  palette: "mod+k",
  sidebar: "mod+b",
  dock: "mod+j",
  agent: "mod+shift+u",
  perspective: "mod+alt+m",
  terminal: "mod+`",
  settings: "mod+,",
  dashboard: "alt+1",
  chat: "alt+2",
  code: "alt+3",
  automation: "alt+4",
  monitor: "alt+5",
  newThread: "alt+n",
  file: "alt+f",
  edit: "alt+e",
  view: "alt+v",
  agents: "alt+a",
  runtime: "alt+r",
  terminalMenu: "alt+t",
  help: "alt+h",
} as const;

export function formatShortcut(language: string, chord: string): string {
  const mod = language.startsWith("en") ? "Ctrl" : "Strg";
  const shift = language.startsWith("en") ? "Shift" : "Umschalt";
  return chord.split("+").map((part) => {
    if (part === "mod") return mod;
    if (part === "shift") return shift;
    if (part === "alt") return "Alt";
    if (part === "`") return "`";
    return part.length === 1 ? part.toUpperCase() : part;
  }).join("+");
}

export function matchChord(event: KeyboardEvent, chord: string): boolean {
  const parts = chord.split("+");
  const key = parts[parts.length - 1] ?? "";
  const mod = parts.includes("mod");
  const shift = parts.includes("shift");
  const alt = parts.includes("alt");
  if (mod !== (event.ctrlKey || event.metaKey)) return false;
  if (shift !== event.shiftKey) return false;
  if (alt !== event.altKey) return false;
  if (event.repeat) return false;
  if (key === "`") return event.key === "`" || event.code === "Backquote";
  if (key === ",") return event.key === ",";
  return event.key.toLowerCase() === key.toLowerCase();
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export function baseName(root: string): string {
  const parts = root.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? root;
}

export function readRoot(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const root = (value as { root?: unknown }).root;
  return typeof root === "string" ? root : "";
}

export interface LogLine { time: string; message: string }

export function parseLogs(value: unknown): LogLine[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const item = entry as Record<string, unknown>;
    if (typeof item.message !== "string" || !item.message) return [];
    return [{ time: typeof item.time === "string" ? item.time : "", message: item.message }];
  });
}

export function isProblem(message: string): boolean {
  return /error|fehl|fail|warn|exception/i.test(message);
}

export interface AuditLine { time: string; tool: string; decision: string; reason: string }

export function parseAudit(value: unknown): AuditLine[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const item = entry as Record<string, unknown>;
    const tool = typeof item.tool_name === "string" ? item.tool_name : "";
    const decision = typeof item.decision === "string" ? item.decision : "";
    if (!tool && !decision) return [];
    return [{
      time: typeof item.created_at === "string" ? item.created_at : "",
      tool,
      decision,
      reason: typeof item.reason === "string" ? item.reason : "",
    }];
  });
}

export interface NamedRecord { id: string; name: string; nodes: string[] }

export function parseWorkflows(value: unknown): NamedRecord[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const item = entry as Record<string, unknown>;
    if (typeof item.id !== "string" || typeof item.name !== "string") return [];
    return [{ id: item.id, name: item.name, nodes: graphNodes(item.graph) }];
  });
}

function graphNodes(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const nodes = (value as { nodes?: unknown }).nodes;
  if (!Array.isArray(nodes)) return [];
  return nodes.flatMap((node) => {
    if (!node || typeof node !== "object") return [];
    const item = node as Record<string, unknown>;
    const kind = typeof item.type === "string" ? item.type : typeof item.kind === "string" ? item.kind : "";
    const id = typeof item.id === "string" ? item.id : "";
    const label = [kind, id].filter(Boolean).join(" · ");
    return label ? [label] : [];
  }).slice(0, 12);
}

export function parseSchedule(value: unknown): { dailyLimit: number | null; todayCount: number | null; enabled: number } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (!Array.isArray(item.schedules) && typeof item.dailyLimit !== "number" && typeof item.todayCount !== "number") return null;
  const schedules = Array.isArray(item.schedules) ? item.schedules : [];
  const enabled = schedules.filter((row) => {
    if (!row || typeof row !== "object") return false;
    const record = row as Record<string, unknown>;
    return record.enabled === true || record.scheduleEnabled === true;
  }).length;
  return {
    dailyLimit: typeof item.dailyLimit === "number" ? item.dailyLimit : null,
    todayCount: typeof item.todayCount === "number" ? item.todayCount : null,
    enabled,
  };
}

export interface ApprovalLine { id: string; action: string; detail: string; status: string }

export function parseApprovals(value: unknown): ApprovalLine[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const item = entry as Record<string, unknown>;
    if (typeof item.id !== "string" || typeof item.action !== "string") return [];
    return [{
      id: item.id,
      action: item.action,
      detail: typeof item.detail === "string" ? item.detail : "",
      status: typeof item.status === "string" ? item.status : "",
    }];
  });
}

export interface TitleLine { id: string; title: string }

export function parseTitles(value: unknown): TitleLine[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const item = entry as Record<string, unknown>;
    const title = typeof item.title === "string" ? item.title : typeof item.name === "string" ? item.name : "";
    const id = typeof item.id === "string" ? item.id : title;
    if (!title) return [];
    return [{ id, title }];
  });
}

export interface MonitorReadout { tokens: number | null; context: number | null; vram: number | null; label: string }

export function parseMonitorReadout(value: unknown): MonitorReadout | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const session = body.session;
  if (!session || typeof session !== "object") return null;
  const stats = session as Record<string, unknown>;
  if (typeof stats.totalTokens !== "number" || typeof stats.contextPercent !== "number") return null;
  const process = body.process && typeof body.process === "object" ? body.process as Record<string, unknown> : null;
  const model = body.model && typeof body.model === "object" ? body.model as Record<string, unknown> : null;
  return {
    tokens: stats.totalTokens,
    context: stats.contextPercent,
    vram: process && typeof process.vramPercent === "number" ? process.vramPercent : null,
    label: model && typeof model.label === "string" ? model.label : "",
  };
}

export function sidecarText(value: unknown, ready: string, off: string): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return off;
  const local = (value as { local?: unknown }).local;
  if (!local || typeof local !== "object") return off;
  const item = local as Record<string, unknown>;
  if (item.available === true) return ready;
  if (typeof item.reason === "string" && item.reason.trim()) return item.reason.trim().slice(0, 80);
  return off;
}

export function readService(value: unknown): { agent: string; heartbeat: string } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (typeof item.agent !== "string" && typeof item.heartbeat !== "string") return null;
  return {
    agent: typeof item.agent === "string" ? item.agent : "—",
    heartbeat: typeof item.heartbeat === "string" ? item.heartbeat : "—",
  };
}

export function clockNow(): string {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
