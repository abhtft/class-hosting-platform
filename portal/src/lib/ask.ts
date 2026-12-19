// A small form in a dialog, asked from code (the classic pages' ask()): `const r = await ask({...})` gives the field values, or null when
// the person cancels. AskHost (in App) draws the one open question. Used by screens with many small edit forms (a project's details).
import { useSyncExternalStore } from 'react';

export type AskField = {
  name: string; label: string; value?: string | number; type?: 'text' | 'number' | 'textarea' | 'email' | 'password' | 'date'; options?: [string | number, string][];
  required?: boolean; min?: number; max?: number; step?: string | number; placeholder?: string; maxLength?: number;
  /** Suggestions that follow another field (a select): when it changes, the value moves to the new default unless the person typed their own. */
  follows?: { field: string; by: Record<string, { value: string; suggestions: string[] }> };
};
export type AskOptions = { title: string; text?: string; fields?: AskField[]; confirm: string; danger?: boolean };
export type AskAnswer = Record<string, string>;
type Open = AskOptions & { id: number; resolve: (r: AskAnswer | null) => void };

let open: Open | null = null;
let next = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

export function ask(options: AskOptions): Promise<AskAnswer | null> {
  return new Promise((resolve) => {
    open?.resolve(null); // one question at a time: a new one cancels the old
    open = { ...options, id: next++, resolve };
    emit();
  });
}

export function answer(id: number, result: AskAnswer | null) {
  if (!open || open.id !== id) return;
  const { resolve } = open;
  open = null;
  emit();
  resolve(result);
}

export const useAsk = () => useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => open, () => open);
