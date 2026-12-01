import { Activity, LayoutGrid,
  MessageSquare,
  Sparkles,
  FolderKanban,
  Newspaper,
  Library,
  Network,
  Workflow,
  Route as RouteIcon,
  FileCode2,
  Code2,
  ShieldCheck,
  BarChart3,
  Settings,
  type LucideIcon,
} from "lucide-react";

export type NavGroup = "workspace" | "build" | "operate" | "system";

export interface NavItem {
  id: string;
  path: string;
  icon: LucideIcon;
  pro?: boolean;
  group: NavGroup;
}

export const NAV: NavItem[] = [
  { id: "dashboard", path: "/", icon: LayoutGrid, group: "workspace" },
  { id: "chat", path: "/chat", icon: MessageSquare, group: "workspace" },
  { id: "assistants", path: "/assistants", icon: Sparkles, group: "workspace" },
  { id: "projects", path: "/projects", icon: FolderKanban, group: "workspace" },
  { id: "pulse", path: "/pulse", icon: Newspaper, group: "workspace" },
  { id: "knowledge", path: "/knowledge", icon: Library, group: "workspace" },
  { id: "orchestrator", path: "/orchestrator", icon: Network, group: "build", pro: true },
  { id: "automation", path: "/automation", icon: Workflow, group: "build" },
  { id: "prompts", path: "/prompts", icon: FileCode2, group: "build", pro: true },
  { id: "code", path: "/code", icon: Code2, group: "build" },
  { id: "routing", path: "/routing", icon: RouteIcon, group: "operate", pro: true },
  { id: "security", path: "/security", icon: ShieldCheck, group: "operate", pro: true },
  { id: "analytics", path: "/analytics", icon: BarChart3, group: "operate", pro: true },
  { id: "monitor", path: "/monitor", icon: Activity, group: "operate" },
  { id: "settings", path: "/settings", icon: Settings, group: "system" },
];

export function findNav(pathname: string): NavItem | undefined {
  return NAV.find((n) => (n.path === "/" ? pathname === "/" : pathname.startsWith(n.path)));
}
