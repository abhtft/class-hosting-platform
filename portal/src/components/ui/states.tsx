// Loading, empty and error states. An empty state teaches what goes here and how to get the first one (decision S21).
import { AlertCircle, Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { S, VERBS } from '@/lib/strings';
import { Button } from './button';

export function Loading({ label = S.empty.loading, className }: { label?: string; className?: string }) {
  return <div className={cn('flex items-center gap-2 p-6 text-sm text-muted', className)} role="status"><Loader2 className="size-4 animate-spin" />{label}</div>;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-surface-2', className)} aria-hidden="true" />;
}

export function Empty({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      {icon ? <div className="mb-1 rounded-full bg-surface-2 p-3 text-muted [&_svg]:size-5">{icon}</div> : null}
      <h3 className="m-0 text-sm font-semibold">{title}</h3>
      {children ? <div className="max-w-sm text-sm text-muted">{children}</div> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  return (
    <div className="flex items-start gap-3 rounded-md border border-border bg-surface-2 p-4 text-sm" role="alert">
      <AlertCircle className="mt-0.5 size-4 shrink-0 text-danger" />
      <div className="flex-1">{error.message || S.errors.generic}</div>
      {onRetry ? <Button size="sm" onClick={onRetry}>{VERBS.retry}</Button> : null}
    </div>
  );
}
