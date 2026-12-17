// Load data, keep it fresh every 60 seconds while the tab is visible (like the classic pages), and remember when it last loaded so the
// header can show "Updated 2 minutes ago" (the freshness stamp).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

export const POLL_MS = 60_000;

// ---- the freshness stamp: when anything on the screen last loaded, and whether the last try failed ----
type Fresh = { at: number; failed: boolean; busy: number };
let fresh: Fresh = { at: 0, failed: false, busy: 0 };
const listeners = new Set<() => void>();
const setFresh = (patch: Partial<Fresh>) => {
  fresh = { ...fresh, ...patch };
  listeners.forEach((l) => l());
};
export const useFreshness = () =>
  useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => fresh, () => fresh);

// ---- a refresh bus: "something changed, reload what you show" (after an action, or when a classic screen in a frame changed) ----
const refreshers = new Set<() => void>();
export const refreshAll = () => refreshers.forEach((r) => r());

export type Resource<T> = { data: T | undefined; error: Error | null; loading: boolean; reload: () => Promise<void>; set: (next: T | ((prev: T | undefined) => T)) => void };

/**
 * `load` is called at once, again every 60 seconds while the tab is visible, on refreshAll(), and when `key` changes.
 * A failed refresh keeps the last data (and the header says so).
 */
export function useResource<T>(load: (signal: AbortSignal) => Promise<T>, key: unknown[] = [], { poll = true } = {}): Resource<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);
  const loadRef = useRef(load);
  loadRef.current = load;
  const controller = useRef<AbortController | null>(null);

  const reload = useCallback(async () => {
    controller.current?.abort();
    const c = new AbortController();
    controller.current = c;
    setFresh({ busy: fresh.busy + 1 });
    try {
      const value = await loadRef.current(c.signal);
      if (c.signal.aborted) return;
      setData(value);
      setError(null);
      setFresh({ at: Date.now(), failed: false });
    } catch (e) {
      if (c.signal.aborted || (e as Error)?.name === 'AbortError') return;
      setError(e as Error);
      setFresh({ failed: true });
    } finally {
      setFresh({ busy: Math.max(0, fresh.busy - 1) });
      if (!c.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    reload();
    refreshers.add(reload);
    const timer = poll ? setInterval(() => { if (!document.hidden) reload(); }, POLL_MS) : undefined;
    const onVisible = () => { if (!document.hidden && poll && Date.now() - fresh.at > POLL_MS) reload(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      refreshers.delete(reload);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      controller.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, key);

  return { data, error, loading, reload, set: (next) => setData((prev) => (typeof next === 'function' ? (next as (p: T | undefined) => T)(prev) : next)) };
}
