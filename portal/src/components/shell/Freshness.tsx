import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { refreshAll, useFreshness } from '@/lib/resource';
import { ago } from '@/lib/format';
import { S } from '@/lib/strings';
import { cn } from '@/lib/utils';

/** "Updated 2 minutes ago", always in the header (the freshness stamp). Pressing it refreshes now. */
export function Freshness() {
  const f = useFreshness();
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 15_000); return () => clearInterval(t); }, []);
  const label = f.busy ? S.shell.updating : f.failed ? S.shell.stale : f.at ? S.shell.updated(ago(new Date(f.at))) : '';
  if (!label) return null;
  return (
    <button type="button" onClick={refreshAll} title={label} className={cn('hidden md:inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted hover:bg-surface-2 cursor-pointer', f.failed && 'text-warning')}>
      <RefreshCw className={cn('size-3.5', f.busy && 'animate-spin')} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
