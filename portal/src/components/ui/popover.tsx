import * as P from '@radix-ui/react-popover';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export const Popover = P.Root;
export const PopoverTrigger = P.Trigger;
export const PopoverContent = ({ className, align = 'end', ...p }: ComponentProps<typeof P.Content>) => (
  <P.Portal>
    <P.Content align={align} sideOffset={6} className={cn('z-50 w-80 rounded-lg border border-border bg-surface p-4 shadow-md text-sm', className)} {...p} />
  </P.Portal>
);
