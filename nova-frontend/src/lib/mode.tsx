import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { apiGet, apiPost } from "./api";
export type Mode = "simple" | "pro";
interface ModeCtx { mode: Mode; isPro: boolean; setMode: (m: Mode) => void; toggle: () => void; loading: boolean; error: string | null; }
const Ctx = createContext<ModeCtx | null>(null);
export function ModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<Mode>("simple");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  useEffect(() => {
    let alive = true;
    apiGet<{mode: Mode}>("/mode").then(result => {
      if (!alive) return;
      if (result.mode !== "simple" && result.mode !== "pro") throw new Error("Ungültiger Modus vom lokalen Dienst.");
      setModeState(result.mode); setError(null);
    }).catch((err: unknown) => { if (alive) setError(err instanceof Error ? err.message : "Modus konnte nicht geladen werden."); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);
  const setMode = useCallback((next: Mode) => {
    if (pending.current || loading) return;
    pending.current = true; setLoading(true); setError(null);
    apiPost<{mode: Mode}>("/mode", {mode: next}).then(result => {
      if (result.mode !== "simple" && result.mode !== "pro") throw new Error("Ungültiger Modus vom lokalen Dienst.");
      setModeState(result.mode);
    }).catch((err: unknown) => setError(err instanceof Error ? err.message : "Modus konnte nicht gespeichert werden."))
      .finally(() => { pending.current = false; setLoading(false); });
  }, [loading]);
  const toggle = useCallback(() => setMode(mode === "pro" ? "simple" : "pro"), [mode, setMode]);
  const value = useMemo(() => ({mode, isPro: mode === "pro", setMode, toggle, loading, error}), [mode, setMode, toggle, loading, error]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useMode(): ModeCtx { const value = useContext(Ctx); if (!value) throw new Error("useMode must be used inside ModeProvider"); return value; }
