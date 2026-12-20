import * as M from '@radix-ui/react-dropdown-menu';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export const Menu = M.Root;
export const MenuTrigger = M.Trigger;
export function MenuContent({ className, align = 'end', ...p }: ComponentProps<typeof M.Content>) {
  return (
    <M.Portal>
      <M.Content align={align} sideOffset={6} className={cn('z-50 min-w-44 rounded-md border border-border bg-surface p-1 shadow-md text-sm', className)} {...p} />
    </M.Portal>
  );
}
export function MenuItem({ className, ...p }: ComponentProps<typeof M.Item>) {
  return <M.Item className={cn('flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 outline-none data-[highlighted]:bg-surface-2 data-[disabled]:opacity-50 [&_svg]:size-4', className)} {...p} />;
}
export const MenuLabel = ({ className, ...p }: ComponentProps<typeof M.Label>) => <M.Label className={cn('px-2 py-1 text-xs text-muted', className)} {...p} />;
export const MenuSeparator = ({ className, ...p }: ComponentProps<typeof M.Separator>) => <M.Separator className={cn('my-1 h-px bg-border', className)} {...p} />;
export const MenuRadioGroup = M.RadioGroup;
export function MenuRadioItem({ className, children, ...p }: ComponentProps<typeof M.RadioItem>) {
  return (
    <M.RadioItem className={cn('flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 outline-none data-[highlighted]:bg-surface-2', className)} {...p}>
      <span className="size-2 rounded-full border border-border data-[state=checked]:bg-primary" />
      <M.ItemIndicator className="sr-only">✓</M.ItemIndicator>
      {children}
    </M.RadioItem>
  );
}
