// Keyboard shortcuts: Ctrl/Cmd+K opens the palette, ? the shortcuts list, and "g then a letter" goes to a page.
import { useEffect } from 'react';

const typing = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export function useShortcuts({ palette, help, go }: { palette: () => void; help: () => void; go: Record<string, () => void> }) {
  useEffect(() => {
    let leader = 0;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        palette();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || document.querySelector('[role="dialog"]')) return;
      if (e.key === '?') { e.preventDefault(); help(); return; }
      if (e.key === 'g') { leader = Date.now(); return; }
      if (leader && Date.now() - leader < 1200 && go[e.key]) { e.preventDefault(); go[e.key](); }
      leader = 0;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [palette, help, go]);
}
