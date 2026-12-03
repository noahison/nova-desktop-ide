import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";

export type Perspective = "workbench" | "agents";
export type SidebarTab = "explorer" | "search" | "git" | "knowledge" | "policies";
export type DockTab = "problems" | "output" | "policy" | "terminal" | "ports";
export type Harness = "orchestrator" | "coding" | "general" | "plan";
export type PolicyLevel = "ask" | "read";
export type EditorTab = "page" | "browser";

export interface FileTab { path: string }
export interface OutlineState { path: string; lines: string[] }
export interface FileRequest { path: string; nonce: number }
export interface TaskRequest { text: string; nonce: number }

interface WorkbenchValue {
  perspective: Perspective;
  setPerspective: (next: Perspective) => void;
  togglePerspective: () => void;
  sidebarOpen: boolean;
  toggleSidebar: () => void;
  setSidebarOpen: (next: boolean) => void;
  dockOpen: boolean;
  toggleDock: () => void;
  setDockOpen: (next: boolean) => void;
  agentOpen: boolean;
  toggleAgent: () => void;
  setAgentOpen: (next: boolean) => void;
  sidebarTab: SidebarTab;
  setSidebarTab: (next: SidebarTab) => void;
  dockTab: DockTab;
  setDockTab: (next: DockTab) => void;
  harness: Harness;
  setHarness: (next: Harness) => void;
  continueAgents: boolean;
  setContinueAgents: (next: boolean) => void;
  policyLevel: PolicyLevel;
  setPolicyLevel: (next: PolicyLevel) => void;
  contextLimit: number;
  setContextLimit: (next: number) => void;
  openMenu: string | null;
  setOpenMenu: (next: string | null) => void;
  editorTab: EditorTab;
  setEditorTab: (next: EditorTab) => void;
  fileTabs: FileTab[];
  fileRequest: FileRequest | null;
  openFileTab: (path: string) => void;
  taskRequest: TaskRequest | null;
  requestCodeTask: (text: string) => void;
  outline: OutlineState;
  setOutline: (path: string, lines: string[]) => void;
  terminalFocus: number;
  focusTerminal: () => void;
}

const Ctx = createContext<WorkbenchValue | null>(null);

function clampLimit(value: number): number {
  if (!Number.isFinite(value)) return 100;
  return Math.max(10, Math.min(100, Math.round(value)));
}

export function WorkbenchProvider({ children }: { children: ReactNode }) {
  const [perspective, setPerspective] = useState<Perspective>("workbench");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [dockOpen, setDockOpen] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("explorer");
  const [dockTab, setDockTab] = useState<DockTab>("terminal");
  const [harness, setHarness] = useState<Harness>("orchestrator");
  const [continueAgents, setContinueAgents] = useState(true);
  const [policyLevel, setPolicyLevel] = useState<PolicyLevel>("ask");
  const [contextLimit, setContextLimitState] = useState(100);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [editorTab, setEditorTab] = useState<EditorTab>("page");
  const [fileTabs, setFileTabs] = useState<FileTab[]>([]);
  const [fileRequest, setFileRequest] = useState<FileRequest | null>(null);
  const [taskRequest, setTaskRequest] = useState<TaskRequest | null>(null);
  const [outline, setOutlineState] = useState<OutlineState>({ path: "", lines: [] });
  const [terminalFocus, setTerminalFocus] = useState(0);
  const ticket = useRef(0);

  const togglePerspective = useCallback(() => {
    setPerspective((current) => current === "workbench" ? "agents" : "workbench");
    setEditorTab("page");
    setOpenMenu(null);
  }, []);
  const toggleSidebar = useCallback(() => setSidebarOpen((current) => !current), []);
  const toggleDock = useCallback(() => setDockOpen((current) => !current), []);
  const toggleAgent = useCallback(() => setAgentOpen((current) => !current), []);
  const setContextLimit = useCallback((next: number) => setContextLimitState(clampLimit(next)), []);
  const setOutline = useCallback((path: string, lines: string[]) => {
    setOutlineState((current) => {
      if (current.path === path && current.lines.join("\n") === lines.join("\n")) return current;
      return { path, lines };
    });
  }, []);
  const openFileTab = useCallback((path: string) => {
    const next = path.trim();
    if (!next) return;
    ticket.current += 1;
    setFileTabs((tabs) => [{ path: next }, ...tabs.filter((tab) => tab.path !== next)].slice(0, 8));
    setFileRequest({ path: next, nonce: ticket.current });
    setPerspective("workbench");
    setEditorTab("page");
    setOpenMenu(null);
  }, []);
  const requestCodeTask = useCallback((text: string) => {
    const next = text.trim();
    if (!next) return;
    ticket.current += 1;
    setTaskRequest({ text: next, nonce: ticket.current });
    setPerspective("workbench");
    setEditorTab("page");
    setOpenMenu(null);
  }, []);
  const focusTerminal = useCallback(() => {
    setPerspective("workbench");
    setDockOpen(true);
    setDockTab("terminal");
    setTerminalFocus((current) => current + 1);
    setOpenMenu(null);
  }, []);

  const value = useMemo<WorkbenchValue>(() => ({
    perspective, setPerspective, togglePerspective,
    sidebarOpen, toggleSidebar, setSidebarOpen,
    dockOpen, toggleDock, setDockOpen,
    agentOpen, toggleAgent, setAgentOpen,
    sidebarTab, setSidebarTab,
    dockTab, setDockTab,
    harness, setHarness,
    continueAgents, setContinueAgents,
    policyLevel, setPolicyLevel,
    contextLimit, setContextLimit,
    openMenu, setOpenMenu,
    editorTab, setEditorTab,
    fileTabs, fileRequest, openFileTab,
    taskRequest, requestCodeTask,
    outline, setOutline,
    terminalFocus, focusTerminal,
  }), [
    perspective, togglePerspective, sidebarOpen, toggleSidebar, dockOpen, toggleDock, agentOpen, toggleAgent,
    sidebarTab, dockTab, harness, continueAgents, policyLevel, contextLimit, setContextLimit, openMenu, editorTab,
    fileTabs, fileRequest, openFileTab, taskRequest, requestCodeTask, outline, setOutline, terminalFocus, focusTerminal,
  ]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useOptionalWorkbench(): WorkbenchValue | null {
  return useContext(Ctx);
}

export function useWorkbench(): WorkbenchValue {
  const value = useOptionalWorkbench();
  if (!value) throw new Error("useWorkbench must be used inside WorkbenchProvider");
  return value;
}
