import { cva, type VariantProps } from 'class-variance-authority';
import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

const badgeVariants = cva('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', {
  variants: {
    tone: {
      neutral: 'bg-surface-2 text-fg border border-border',
      strong: 'bg-primary text-primary-fg',
      success: 'bg-[color-mix(in_srgb,var(--ui-success)_15%,transparent)] text-success',
      warning: 'bg-[color-mix(in_srgb,var(--ui-warning)_18%,transparent)] text-warning',
      danger: 'bg-[color-mix(in_srgb,var(--ui-danger)_15%,transparent)] text-danger',
      outline: 'border border-border text-muted',
    },
  },
  defaultVariants: { tone: 'neutral' },
});

export type BadgeProps = HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>;
export const Badge = ({ className, tone, ...p }: BadgeProps) => <span className={cn(badgeVariants({ tone }), className)} {...p} />;
