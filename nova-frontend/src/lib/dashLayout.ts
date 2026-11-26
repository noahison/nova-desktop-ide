import { useCallback, useMemo, useState } from "react";

export type CardId = "focus" | "assistants" | "pulse" | "projects";
export type CardSize = "compact" | "wide";

export const CARD_LABELS: Record<CardId, string> = {
  focus: "Active focus",
  assistants: "Quick assistants",
  pulse: "NOVA Pulse",
  projects: "Recent projects",
};

interface Layout {
  order: CardId[];
  hidden: CardId[];
  pinned: CardId[];
  sizes: Record<CardId, CardSize>;
}

const DEFAULT_SIZES: Record<CardId, CardSize> = { focus: "compact", assistants: "compact", pulse: "compact", projects: "wide" };

const KEY = "nova.dashLayout";
const DEFAULT: Layout = { order: ["focus", "assistants", "pulse", "projects"], hidden: [], pinned: [], sizes: DEFAULT_SIZES };
const ALL = DEFAULT.order;

function read(): Layout {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT;
    const v = JSON.parse(raw) as Partial<Layout>;
    const valid = (xs: unknown): CardId[] => (Array.isArray(xs) ? xs.filter((x): x is CardId => ALL.includes(x as CardId)) : []);
    const order = valid(v.order);
    // make sure every card exists exactly once
    const full = [...new Set([...order, ...ALL])];
    const sizes = { ...DEFAULT_SIZES };
    if (v.sizes && typeof v.sizes === "object")
      for (const id of ALL) {
        const sz = (v.sizes as Record<string, unknown>)[id];
        if (sz === "compact" || sz === "wide") sizes[id] = sz;
      }
    return { order: full, hidden: valid(v.hidden), pinned: valid(v.pinned), sizes };
  } catch {
    return DEFAULT;
  }
}

/** Simple-dashboard card layout: pinned cards first, hidden cards removed. Saved in this browser. */
export function useDashLayout() {
  const [layout, setLayout] = useState<Layout>(read);

  const save = useCallback((next: Layout) => {
    setLayout(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable */
    }
  }, []);

  const sorted = useMemo(() => {
    const p = layout.order.filter((id) => layout.pinned.includes(id));
    const u = layout.order.filter((id) => !layout.pinned.includes(id));
    return [...p, ...u];
  }, [layout]);

  const visible = useMemo(() => sorted.filter((id) => !layout.hidden.includes(id)), [sorted, layout.hidden]);

  const neighbour = (id: CardId, dir: -1 | 1): CardId | null => {
    const i = visible.indexOf(id);
    const n = visible[i + dir];
    if (!n) return null;
    // pinned cards stay in the pinned group, unpinned in theirs
    return layout.pinned.includes(n) === layout.pinned.includes(id) ? n : null;
  };

  const move = (id: CardId, dir: -1 | 1) => {
    const n = neighbour(id, dir);
    if (!n) return;
    const order = [...sorted];
    const a = order.indexOf(id);
    const b = order.indexOf(n);
    [order[a], order[b]] = [order[b], order[a]];
    save({ ...layout, order });
  };

  /** Drag & drop: put `id` where `target` is. The card joins the target's pinned/unpinned group. */
  const place = (id: CardId, target: CardId) => {
    if (id === target) return;
    const from = sorted.indexOf(id);
    const to = sorted.indexOf(target);
    const order = sorted.filter((x) => x !== id);
    const at = order.indexOf(target) + (from < to ? 1 : 0);
    order.splice(at, 0, id);
    const targetPinned = layout.pinned.includes(target);
    const pinned = targetPinned ? [...new Set([...layout.pinned, id])] : layout.pinned.filter((x) => x !== id);
    save({ ...layout, order, pinned });
  };

  const togglePin = (id: CardId) => {
    const pinned = layout.pinned.includes(id) ? layout.pinned.filter((x) => x !== id) : [...layout.pinned, id];
    save({ ...layout, order: sorted, pinned });
  };
  const hide = (id: CardId) => save({ ...layout, hidden: [...layout.hidden, id], pinned: layout.pinned.filter((x) => x !== id) });
  const show = (id: CardId) => save({ ...layout, hidden: layout.hidden.filter((x) => x !== id) });
  const reset = () => save(DEFAULT);
  const toggleSize = (id: CardId) => save({ ...layout, sizes: { ...layout.sizes, [id]: layout.sizes[id] === "wide" ? "compact" : "wide" } });

  return {
    visible,
    hidden: layout.hidden,
    isPinned: (id: CardId) => layout.pinned.includes(id),
    canMove: (id: CardId, dir: -1 | 1) => neighbour(id, dir) !== null,
    move,
    place,
    togglePin,
    hide,
    show,
    reset,
    sizeOf: (id: CardId) => layout.sizes[id],
    toggleSize,
    isDefault: JSON.stringify(layout) === JSON.stringify(DEFAULT),
  };
}
