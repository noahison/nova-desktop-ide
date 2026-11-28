import path from "node:path";
import type { AutomatonDatabase } from "../../types.js";

export type DesktopMode = "simple" | "pro";
export type SidebarName = "navigation" | "chat";

const KEYS = {
  tour: "nova_tour_completed",
  proTour: "pro_tour_completed",
  mode: "desktop_ui_mode",
  workspace: "desktop_code_workspace",
  sidebar: (name: SidebarName) => `desktop_sidebar_${name}`,
} as const;

function isWorkspacePath(value: unknown): value is string {
  return typeof value === "string" && path.isAbsolute(value) && !value.includes("\0") && value.length <= 1024;
}

/** Small UI preferences persisted in the runtime KV table. */
export class PreferenceRepository {
  constructor(private readonly db: AutomatonDatabase) {}

  onboardingCompleted(): boolean { return this.db.getKV(KEYS.tour) === "true"; }
  completeOnboarding(): { completed: true } { this.db.setKV(KEYS.tour, "true"); return { completed: true }; }
  proOnboardingCompleted(): boolean { return this.db.getKV(KEYS.proTour) === "true"; }
  completeProOnboarding(): { completed: true } { this.db.setKV(KEYS.proTour, "true"); return { completed: true }; }

  sidebar(): Record<SidebarName, boolean> {
    return { navigation: this.db.getKV(KEYS.sidebar("navigation")) === "collapsed", chat: this.db.getKV(KEYS.sidebar("chat")) === "collapsed" };
  }

  setSidebar(name: unknown, collapsed: unknown): Record<SidebarName, boolean> {
    if ((name !== "navigation" && name !== "chat") || typeof collapsed !== "boolean") throw new Error("Invalid sidebar preference");
    this.db.setKV(KEYS.sidebar(name), collapsed ? "collapsed" : "expanded");
    return this.sidebar();
  }

  mode(): DesktopMode {
    return this.db.getKV(KEYS.mode) === "pro" ? "pro" : "simple";
  }

  setMode(value: unknown): DesktopMode {
    if (value !== "simple" && value !== "pro") throw new Error("Invalid desktop mode");
    this.db.setKV(KEYS.mode, value);
    return value;
  }

  codeWorkspace(): string | null {
    const value = this.db.getKV(KEYS.workspace);
    return isWorkspacePath(value) ? value : null;
  }

  setCodeWorkspace(root: unknown): { root: string } {
    if (!isWorkspacePath(root)) throw new Error("Invalid workspace");
    const resolved = path.resolve(root);
    this.db.setKV(KEYS.workspace, resolved);
    return { root: resolved };
  }
}
