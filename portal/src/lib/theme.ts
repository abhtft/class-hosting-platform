// Light, dark or match the device. Stored on this device only. The tokens use light-dark(), so the theme is one attribute.
import { useSyncExternalStore } from 'react';

export type Theme = 'system' | 'light' | 'dark';
const KEY = 'portal-theme';

export function getTheme(): Theme {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

/** The theme actually showing (system resolved), for the classic screens inside frames. */
export function resolvedTheme(): 'light' | 'dark' {
  const t = getTheme();
  if (t !== 'system') return t;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyTheme(theme: Theme = getTheme()) {
  const root = document.documentElement;
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
}

export function setTheme(theme: Theme) {
  try {
    if (theme === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch { /* private window: the choice lasts until reload */ }
  applyTheme(theme);
  window.dispatchEvent(new Event('portal-theme'));
}

const subscribe = (fn: () => void) => {
  window.addEventListener('portal-theme', fn);
  return () => window.removeEventListener('portal-theme', fn);
};
export const useTheme = () => useSyncExternalStore(subscribe, getTheme, getTheme);
