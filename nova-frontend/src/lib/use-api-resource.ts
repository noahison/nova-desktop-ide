import { useCallback, useEffect, useRef, useState } from "react";
import { apiGet } from "@/lib/api";
import { errorText } from "@/lib/errors";

export type ApiResource<T> = {
  data: T | null;
  error: string;
  loading: boolean;
  reload: () => void;
  /** Replaces the data (e.g. with a POST result) and discards responses still in flight. */
  mutate: (value: T | null) => void;
};

type Options<T> = {
  /** Validates the untrusted response; `null` keeps `data` empty without an error. */
  parse: (body: unknown) => T | null;
  /** Poll interval; polling pauses while the window is hidden. */
  intervalMs?: number;
  /** Window event that triggers an immediate reload. */
  refreshEvent?: string;
  /** Message when the request fails without one of its own. */
  fallbackError?: string;
};

/**
 * Loads a local API resource and ignores responses that arrive after unmount
 * or after a newer request, so stale data never overwrites fresh state.
 */
export function useApiResource<T>(path: string | null, options: Options<T>): ApiResource<T> {
  const { intervalMs, refreshEvent } = options;
  const config = useRef(options);
  config.current = options;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(path !== null);
  const generation = useRef(0);

  const load = useCallback(() => {
    if (path === null) return;
    const request = ++generation.current;
    apiGet<unknown>(path)
      .then((body) => {
        if (request !== generation.current) return;
        setData(config.current.parse(body));
        setError("");
      })
      .catch((cause: unknown) => {
        if (request === generation.current) setError(errorText(cause) || (config.current.fallbackError ?? ""));
      })
      .finally(() => { if (request === generation.current) setLoading(false); });
  }, [path]);

  useEffect(() => {
    load();
    const timer = intervalMs ? window.setInterval(() => { if (document.visibilityState !== "hidden") load(); }, intervalMs) : undefined;
    const onRefresh = () => load();
    if (refreshEvent) window.addEventListener(refreshEvent, onRefresh);
    return () => {
      generation.current += 1;
      if (timer !== undefined) window.clearInterval(timer);
      if (refreshEvent) window.removeEventListener(refreshEvent, onRefresh);
    };
  }, [load, intervalMs, refreshEvent]);

  const mutate = useCallback((value: T | null) => {
    generation.current += 1;
    setData(value);
    setError("");
    setLoading(false);
  }, []);

  return { data, error, loading, reload: load, mutate };
}
