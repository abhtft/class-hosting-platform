// True from laptop width up (where a board or table fits), following the window.
import { useSyncExternalStore } from 'react';

const wide = () => window.matchMedia('(min-width: 1024px)');
export const useWide = () => useSyncExternalStore(
  (fn) => { const m = wide(); m.addEventListener('change', fn); return () => m.removeEventListener('change', fn); },
  () => wide().matches,
);
