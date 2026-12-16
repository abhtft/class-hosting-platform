import * as C from '@radix-ui/react-checkbox';
import { Check, Minus } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export const Checkbox = ({ className, ...p }: ComponentProps<typeof C.Root>) => (
  <C.Root className={cn('flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border border-muted bg-surface data-[state=checked]:bg-primary data-[state=checked]:border-primary data-[state=indeterminate]:bg-primary text-primary-fg', className)} {...p}>
    <C.Indicator>{p.checked === 'indeterminate' ? <Minus className="size-3" /> : <Check className="size-3" />}</C.Indicator>
  </C.Root>
);
