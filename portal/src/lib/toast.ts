// Toasts, and Undo instead of "are you sure?" (decision S17). A reversible action shows at once, waits a few seconds, then reaches the
// server; Undo in that time cancels it and nothing is sent. Leaving the page sends what is still waiting (fetch keepalive).
import { useSyncExternalStore } from 'react';
import { S, VERBS } from './strings';

export const UNDO_MS = 6000;

export type Toast = { id: number; message: string; tone?: 'default' | 'success' | 'danger'; action?: { label: string; run: () => void }; until: number };

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function toast(message: string, { tone = 'default', action, ms = 3500 }: { tone?: Toast['tone']; action?: Toast['action']; ms?: number } = {}) {
  const id = nextId++;
  toasts = [...toasts, { id, message, tone, action, until: Date.now() + ms }].slice(-4);
  emit();
  setTimeout(() => dismiss(id), ms);
  return id;
}

export function dismiss(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

export const useToasts = () => useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => toasts, () => toasts);

// ---- Undo ----
type Commit = (options: { keepalive?: boolean }) => Promise<unknown>;
type Pending = { commit: Commit; timer: ReturnType<typeof setTimeout>; label: string; revert: () => void };
const pending = new Map<number, Pending>();

/**
 * Show the change now (`apply`), send it after a few seconds (`commit`), and offer Undo (`revert`) until then.
 * `commit` gets { keepalive: true } when the page is closing: pass it on to api().
 * If the server refuses, the change is reverted and the toast says so.
 */
export function withUndo({ message, apply, commit, revert, failed }: { message: string; apply: () => void; commit: Commit; revert: () => void; failed?: string }) {
  apply();
  let id = 0;
  const run = async () => {
    pending.delete(id);
    try {
      await commit({});
    } catch (e) {
      revert();
      toast(`${failed ?? S.toast.failed(message)} ${(e as Error).message}`, { tone: 'danger', ms: 6000 });
    }
  };
  id = toast(message, {
    ms: UNDO_MS,
    action: {
      label: VERBS.undo,
      run: () => {
        const p = pending.get(id);
        if (!p) return;
        clearTimeout(p.timer);
        pending.delete(id);
        p.revert();
        dismiss(id);
        toast(S.toast.undone, { ms: 1800 });
      },
    },
  });
  pending.set(id, { commit, revert, label: message, timer: setTimeout(run, UNDO_MS) });
}

/** Send everything still waiting for its Undo time (the page is closing). */
export function flushPending() {
  for (const [id, p] of pending) {
    clearTimeout(p.timer);
    pending.delete(id);
    p.commit({ keepalive: true }).catch(() => {});
  }
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', flushPending);
