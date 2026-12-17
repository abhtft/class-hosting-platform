import * as S from '@radix-ui/react-switch';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export const Switch = ({ className, ...p }: ComponentProps<typeof S.Root>) => (
  <S.Root className={cn('relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-border bg-surface-2 transition-colors data-[state=checked]:bg-primary disabled:opacity-50', className)} {...p}>
    <S.Thumb className="block size-4 translate-x-0.5 rounded-full bg-surface shadow-sm transition-transform data-[state=checked]:translate-x-4" />
  </S.Root>
);
