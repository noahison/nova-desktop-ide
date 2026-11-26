// Shared demo data — local only, no network.
import type { Tone } from "@/components/nova/primitives";
import type { Hue } from "@/components/nova/visual";
import { Rocket, FlaskConical, Mail, LifeBuoy, Palette, type LucideIcon } from "lucide-react";

export interface Task {
  id: string;
  title: string;
  project: string;
  status: "todo" | "running" | "review" | "done";
  owner: string;
  due: string;
  progress: number;
}

export const TASKS: Task[] = [
  { id: "T-1042", title: "Draft Q3 investor update from board notes", project: "Northwind Launch", status: "running", owner: "NOVA · Writer", due: "Today", progress: 64 },
  { id: "T-1041", title: "Summarise 14 customer interviews", project: "Research Ops", status: "review", owner: "NOVA · Researcher", due: "Today", progress: 100 },
  { id: "T-1039", title: "Competitor pricing scan — EU market", project: "Northwind Launch", status: "running", owner: "NOVA · Analyst", due: "Tomorrow", progress: 38 },
  { id: "T-1036", title: "Refactor onboarding email sequence", project: "Lifecycle", status: "todo", owner: "You", due: "Fri", progress: 0 },
  { id: "T-1033", title: "Translate help center to German", project: "Support", status: "done", owner: "NOVA · Translator", due: "Mon", progress: 100 },
  { id: "T-1030", title: "Weekly KPI digest for leadership", project: "Research Ops", status: "todo", owner: "NOVA · Analyst", due: "Fri", progress: 0 },
  { id: "T-1027", title: "Clean CRM duplicates (2,140 rows)", project: "Lifecycle", status: "done", owner: "NOVA · Operator", due: "Mon", progress: 100 },
];

export const STATUS_META: Record<Task["status"], { label: string; tone: Tone }> = {
  todo: { label: "To do", tone: "neutral" },
  running: { label: "In progress", tone: "amber" },
  review: { label: "Needs review", tone: "warn" },
  done: { label: "Done", tone: "ok" },
};

export interface Project {
  id: string;
  name: string;
  description: string;
  owner: string;
  updated: string;
  docs: number;
  progress: number;
  status: "active" | "paused" | "shipped";
  icon: LucideIcon;
  hue: Hue;
  members: string[];
  trend: number[];
}

export const PROJECTS: Project[] = [
  { id: "p1", name: "Northwind Launch", description: "Go-to-market for the Northwind product line in DACH.", owner: "Lena Hoffmann", updated: "12 min ago", docs: 38, progress: 62, status: "active", icon: Rocket, hue: "amber", members: ["Lena Hoffmann", "Jonas Meyer", "Marc Weber", "Aylin Kaya", "Tom Brandt"], trend: [3, 5, 4, 6, 8, 7, 9] },
  { id: "p2", name: "Research Ops", description: "Continuous customer research synthesis and reporting.", owner: "Marc Weber", updated: "1 h ago", docs: 112, progress: 81, status: "active", icon: FlaskConical, hue: "sky", members: ["Marc Weber", "Aylin Kaya", "Jonas Meyer"], trend: [6, 7, 7, 8, 9, 10, 11] },
  { id: "p3", name: "Lifecycle", description: "Email, CRM hygiene and retention experiments.", owner: "You", updated: "Yesterday", docs: 24, progress: 45, status: "active", icon: Mail, hue: "sage", members: ["Jonas Meyer", "Tom Brandt"], trend: [2, 3, 2, 4, 3, 5, 4] },
  { id: "p4", name: "Support", description: "Help center localisation and macro library.", owner: "Aylin Kaya", updated: "3 days ago", docs: 61, progress: 100, status: "shipped", icon: LifeBuoy, hue: "teal", members: ["Aylin Kaya", "Lena Hoffmann", "Sara Okafor"], trend: [8, 9, 10, 10, 11, 12, 12] },
  { id: "p5", name: "Brand Refresh", description: "Tone of voice guide and messaging hierarchy.", owner: "You", updated: "2 weeks ago", docs: 9, progress: 20, status: "paused", icon: Palette, hue: "coral", members: ["Jonas Meyer"], trend: [4, 3, 3, 2, 2, 2, 1] },
];

export interface Agent {
  id: string;
  name: string;
  role: string;
  model: string;
  state: "running" | "waiting" | "idle" | "error";
  thread: string;
  tokens: number;
  cost: number;
  uptime: string;
}

export const AGENTS: Agent[] = [
  { id: "a1", name: "Planner", role: "Decomposes goals into steps", model: "claude-sonnet-4.5", state: "running", thread: "T-1042 · investor update", tokens: 48210, cost: 0.72, uptime: "14m" },
  { id: "a2", name: "Researcher", role: "Web + document retrieval", model: "gpt-5-mini", state: "running", thread: "T-1039 · pricing scan", tokens: 121904, cost: 0.41, uptime: "32m" },
  { id: "a3", name: "Writer", role: "Long-form drafting", model: "claude-sonnet-4.5", state: "waiting", thread: "T-1042 · awaiting planner", tokens: 22014, cost: 0.33, uptime: "14m" },
  { id: "a4", name: "Critic", role: "Reviews & scores output", model: "gemini-2.5-pro", state: "idle", thread: "—", tokens: 8840, cost: 0.09, uptime: "2h" },
  { id: "a5", name: "Operator", role: "Executes tools (SQL, email)", model: "gpt-5", state: "error", thread: "T-1044 · CRM export", tokens: 3021, cost: 0.05, uptime: "4m" },
];

export const AGENT_META: Record<Agent["state"], { label: string; tone: Tone }> = {
  running: { label: "Running", tone: "ok" },
  waiting: { label: "Waiting", tone: "amber" },
  idle: { label: "Idle", tone: "neutral" },
  error: { label: "Error", tone: "err" },
};

export const fmt = {
  int: (n: number) => n.toLocaleString("en-US"),
  usd: (n: number) => `$${n.toFixed(2)}`,
  k: (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`),
};
