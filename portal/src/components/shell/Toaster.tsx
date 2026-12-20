import { X } from 'lucide-react';
import { dismiss, useToasts } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { VERBS } from '@/lib/strings';

/** Toasts sit bottom right; a screen reader hears each one (polite). */
export function Toaster() {
  const toasts = useToasts();
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(24rem,calc(100%-2rem))] flex-col gap-2" aria-live="polite" aria-atomic="false">
      {toasts.map((t) => (
        <div key={t.id} className={cn('pointer-events-auto flex items-center gap-3 rounded-lg border border-border bg-surface p-3 pl-4 text-sm shadow-md', t.tone === 'danger' && 'border-danger')} role={t.tone === 'danger' ? 'alert' : 'status'}>
          <span className="flex-1">{t.message}</span>
          {t.action ? (
            <button type="button" className="rounded-md px-2 py-1 font-semibold underline-offset-4 hover:underline cursor-pointer" onClick={t.action.run}>{t.action.label}</button>
          ) : null}
          <button type="button" className="rounded-md p-1 text-muted hover:text-fg cursor-pointer" aria-label={VERBS.close} onClick={() => dismiss(t.id)}><X className="size-3.5" /></button>
        </div>
      ))}
    </div>
  );
}
