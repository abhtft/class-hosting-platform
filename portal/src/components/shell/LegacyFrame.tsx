// A classic screen inside the new portal (same origin, so it shares the sign-in). The classic page runs in embed mode (web/embed.js):
// no header or tabs, the portal's theme, and it reports its height so the frame grows with it and the page scrolls as one.
import { ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { refreshAll } from '@/lib/resource';
import { resolvedTheme, useTheme } from '@/lib/theme';
import { S } from '@/lib/strings';
import { Loading } from '@/components/ui/states';

export type LegacyTarget = { page: 'teacher' | 'student'; embed: string; id?: string };

export function legacyUrl({ page, embed, id }: LegacyTarget, theme = resolvedTheme()) {
  const q = new URLSearchParams({ embed, theme });
  if (id) q.set('id', id);
  return `../${page}.html?${q}`;
}

export function LegacyFrame({ target, title, onClose, minHeight = 480 }: { target: LegacyTarget; title: string; onClose?: () => void; minHeight?: number }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(minHeight);
  const [loaded, setLoaded] = useState(false);
  const theme = useTheme();
  const src = legacyUrl(target);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.source !== frame.current?.contentWindow) return;
      if (e.data?.type === 'portal-embed-height') setHeight(Math.max(minHeight, Number(e.data.height) || 0));
      if (e.data?.type === 'portal-embed-changed') refreshAll();
      if (e.data?.type === 'portal-embed-close') onClose?.();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [minHeight, onClose]);

  // the theme switch reaches the classic page without a reload
  useEffect(() => {
    try {
      const root = frame.current?.contentDocument?.documentElement;
      if (root) root.dataset.theme = resolvedTheme();
    } catch { /* not loaded yet: the address carries the theme */ }
  }, [theme]);

  return (
    <div className="relative">
      {!loaded ? <Loading label={S.legacy.loading} className="absolute inset-x-0 top-0" /> : null}
      <iframe ref={frame} src={src} title={title} className="legacy-frame" height={height} onLoad={() => setLoaded(true)} />
      <div className="mt-2 flex justify-end">
        <a className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg" href={`../${target.page}.html?classic`} target="_blank" rel="noopener">
          {S.legacy.openClassic}<ExternalLink className="size-3" aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}
