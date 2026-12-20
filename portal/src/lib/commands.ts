// What the Ctrl+K palette offers: the pages of the current side, plus whatever the open screens add (projects, actions).
import { useEffect, useSyncExternalStore } from 'react';

export type Command = { id: string; group: 'pages' | 'projects' | 'actions'; label: string; hint?: string; keywords?: string[]; run: () => void };

let sources = new Map<string, Command[]>();
let all: Command[] = [];
const listeners = new Set<() => void>();
const rebuild = () => {
  all = [...sources.values()].flat();
  listeners.forEach((l) => l());
};

export function setCommands(source: string, commands: Command[]) {
  sources = new Map(sources).set(source, commands);
  rebuild();
}
export function clearCommands(source: string) {
  sources = new Map(sources);
  sources.delete(source);
  rebuild();
}

/** Register commands while a component is on screen. */
export function useCommands(source: string, commands: Command[], deps: unknown[]) {
  useEffect(() => {
    setCommands(source, commands);
    return () => clearCommands(source);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export const useAllCommands = () => useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => all, () => all);

// ---- the palette's open state, shared with the header button and the keyboard ----
let open = false;
const openListeners = new Set<() => void>();
export const setPaletteOpen = (v: boolean) => { open = v; openListeners.forEach((l) => l()); };
export const usePaletteOpen = () => useSyncExternalStore((fn) => { openListeners.add(fn); return () => openListeners.delete(fn); }, () => open, () => open);
