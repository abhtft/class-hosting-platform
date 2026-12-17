import * as T from '@radix-ui/react-tabs';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export const Tabs = T.Root;
export const TabsList = ({ className, ...p }: ComponentProps<typeof T.List>) => <T.List className={cn('inline-flex items-center gap-1 rounded-md bg-surface-2 p-1 text-sm', className)} {...p} />;
export const TabsTrigger = ({ className, ...p }: ComponentProps<typeof T.Trigger>) => (
  <T.Trigger className={cn('inline-flex items-center gap-1.5 rounded-sm px-3 py-1 text-muted cursor-pointer data-[state=active]:bg-surface data-[state=active]:text-fg data-[state=active]:shadow-sm', className)} {...p} />
);
export const TabsContent = ({ className, ...p }: ComponentProps<typeof T.Content>) => <T.Content className={cn('mt-4 focus:outline-none', className)} {...p} />;
