import * as D from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { VERBS } from '@/lib/strings';

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;

export function DialogContent({ className, children, title, description, headerExtra, side, ...p }: ComponentProps<typeof D.Content> & { title: ReactNode; description?: ReactNode; headerExtra?: ReactNode; side?: 'right' }) {
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[1px]" />
      <D.Content
        className={cn(
          'fixed z-50 bg-surface text-fg border border-border shadow-md focus:outline-none flex flex-col',
          side === 'right'
            ? 'inset-y-0 right-0 w-full max-w-2xl rounded-l-lg'
            : 'left-1/2 top-1/2 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-lg max-h-[85vh]',
          className,
        )}
        {...p}
      >
        <div className="flex items-start justify-between gap-4 p-5 pb-3">
          <div className="flex flex-col gap-1">
            <D.Title className="text-base font-semibold m-0">{title}</D.Title>
            {description ? <D.Description className="text-sm text-muted m-0">{description}</D.Description> : <D.Description className="sr-only">{title}</D.Description>}
          </div>
          <D.Close className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-fg cursor-pointer" aria-label={VERBS.close}><X className="size-4" /></D.Close>
        </div>
        {headerExtra ? <div className="border-b border-border px-5 pb-3">{headerExtra}</div> : null}
        <div className="overflow-y-auto px-5 pb-5 pt-3 flex-1">{children}</div>
      </D.Content>
    </D.Portal>
  );
}
