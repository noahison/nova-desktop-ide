import { useSyncExternalStore } from "react";
import { PROJECTS } from "@/lib/demo";

export interface Milestone {
  id: string;
  title: string;
  date: string;
  done: boolean;
}

const BASE = [
  ["Kick-off & goals", "12 May"],
  ["Research & inputs", "26 May"],
  ["First draft", "9 Jun"],
  ["Review round", "20 Jun"],
  ["Launch & handover", "4 Jul"],
] as const;

type Store = Record<string, Milestone[]>;

// In-memory demo store shared across pages (resets on reload).
let store: Store = Object.fromEntries(
  PROJECTS.map((p) => [
    p.id,
    BASE.map(([title, date], i) => ({ id: `${p.id}-m${i}`, title, date, done: i < Math.floor(p.progress / 20) })),
  ]),
);
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
let seq = 0;

// Celebration events: fired when a project crosses into 100% via a milestone tick.
export interface Celebration {
  id: number;
  projectId: string;
  projectName: string;
  origin?: { x: number; y: number };
}
const celebrationListeners = new Set<(c: Celebration) => void>();
export function onCelebrate(l: (c: Celebration) => void) {
  celebrationListeners.add(l);
  return () => {
    celebrationListeners.delete(l);
  };
}
let celebrationSeq = 0;
const pct = (ms: Milestone[]) => (ms.length ? ms.filter((m) => m.done).length / ms.length : 0);

function update(projectId: string, fn: (ms: Milestone[]) => Milestone[]) {
  store = { ...store, [projectId]: fn(store[projectId] ?? []) };
  emit();
}

export function useMilestones(projectId: string | null) {
  const all = useSyncExternalStore(subscribe, () => store);
  const items = projectId ? (all[projectId] ?? []) : [];
  return {
    items,
    toggle: (id: string, origin?: { x: number; y: number }) => {
      if (!projectId) return;
      const before = pct(store[projectId] ?? []);
      update(projectId, (ms) => ms.map((m) => (m.id === id ? { ...m, done: !m.done } : m)));
      const after = pct(store[projectId] ?? []);
      if (before < 1 && after === 1) {
        const name = PROJECTS.find((p) => p.id === projectId)?.name ?? "Project";
        const c: Celebration = { id: ++celebrationSeq, projectId, projectName: name, origin };
        celebrationListeners.forEach((l) => l(c));
      }
    },
    rename: (id: string, title: string) => projectId && update(projectId, (ms) => ms.map((m) => (m.id === id ? { ...m, title } : m))),
    add: (title: string, date: string) =>
      projectId && update(projectId, (ms) => [...ms, { id: `${projectId}-new${seq++}`, title, date: date || "TBD", done: false }]),
    remove: (id: string) => projectId && update(projectId, (ms) => ms.filter((m) => m.id !== id)),
  };
}

/** Project completion derived from milestones: done / total (0 when there are none). */
export function useProjectProgress() {
  const all = useSyncExternalStore(subscribe, () => store);
  return (projectId: string) => {
    const ms = all[projectId] ?? [];
    return ms.length ? Math.round((ms.filter((m) => m.done).length / ms.length) * 100) : 0;
  };
}
