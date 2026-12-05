export interface Celebration {
  id: number;
  projectId: string;
  projectName: string;
  origin?: { x: number; y: number };
}

const listeners = new Set<(event: Celebration) => void>();
let seq = 0;

/** Notifies the shell that a real project reached completion. */
export function celebrate(event: Omit<Celebration, "id">): void {
  const next: Celebration = { ...event, id: ++seq };
  listeners.forEach((listener) => listener(next));
}

export function onCelebrate(listener: (event: Celebration) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
