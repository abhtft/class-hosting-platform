import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export const Kbd = ({ className, ...p }: HTMLAttributes<HTMLElement>) => (
  <kbd className={cn('inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-surface-2 px-1 font-mono text-[11px] text-muted', className)} {...p} />
);
