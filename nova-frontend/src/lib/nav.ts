import {
  LayoutGrid,
  MessageSquare,
  Sparkles,
  FolderKanban,
  Newspaper,
  Library,
  Network,
  Workflow,
  Route as RouteIcon,
  FileCode2,
  ShieldCheck,
  BarChart3,
  Settings,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  id: string;
  path: string;
  label: string;
  icon: LucideIcon;
  pro?: boolean;
  group: "Workspace" | "Build" | "Operate" | "System";
  hint?: string;
}

export const NAV: NavItem[] = [
  { id: "dashboard", path: "/", label: "Dashboard", icon: LayoutGrid, group: "Workspace", hint: "Overview of today" },
  { id: "chat", path: "/chat", label: "Chat & Tasks", icon: MessageSquare, group: "Workspace", hint: "Talk to NOVA" },
  { id: "assistants", path: "/assistants", label: "Assistants", icon: Sparkles, group: "Workspace", hint: "Ready-made helpers" },
  { id: "projects", path: "/projects", label: "Projects", icon: FolderKanban, group: "Workspace", hint: "Workspaces & tasks" },
  { id: "pulse", path: "/pulse", label: "NOVA Pulse", icon: Newspaper, group: "Workspace", hint: "Weekly AI intelligence" },
  { id: "knowledge", path: "/knowledge", label: "Knowledge Hub", icon: Library, group: "Workspace", hint: "Documents & memory" },
  { id: "orchestrator", path: "/orchestrator", label: "Orchestrator", icon: Network, group: "Build", pro: true, hint: "Assistenten & Abläufe" },
  { id: "automation", path: "/automation", label: "Automation Studio", icon: Workflow, group: "Build", pro: true, hint: "Node workflows" },
  { id: "prompts", path: "/prompts", label: "Prompt Studio", icon: FileCode2, group: "Build", pro: true, hint: "Versioned prompts" },
  { id: "routing", path: "/routing", label: "Model Routing", icon: RouteIcon, group: "Operate", pro: true, hint: "Providers & fallbacks" },
  { id: "security", path: "/security", label: "Security Center", icon: ShieldCheck, group: "Operate", pro: true, hint: "Approvals & quarantine" },
  { id: "analytics", path: "/analytics", label: "Analytics & Logs", icon: BarChart3, group: "Operate", pro: true, hint: "Tokens, latency, logs" },
  { id: "settings", path: "/settings", label: "Settings", icon: Settings, group: "System", hint: "Keys, budgets, models" },
];

export function findNav(pathname: string): NavItem | undefined {
  return NAV.find((n) => (n.path === "/" ? pathname === "/" : pathname.startsWith(n.path)));
}
