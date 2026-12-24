// A card that holds one chart: title, one line on what it shows, the chart, and the same numbers as a table for screen readers.
import type { ReactNode } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export type ChartRow = { label: string; value: string };

export function ChartCard({ title, description, rows, footer, className, interactive, children }: {
  title: string; description?: string; rows: ChartRow[]; footer?: ReactNode; className?: string;
  /** The chart is made of labelled buttons (a bar opens a filtered list): screen readers use them, so it is not hidden and needs no table. */
  interactive?: boolean; children: ReactNode;
}) {
  return (
    <Card className={cn('flex flex-col', className)}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent className="flex-1">
        {interactive ? children : (
          <>
            <div aria-hidden="true">{children}</div>
            <table className="sr-only">
              <caption>{title}</caption>
              <tbody>{rows.map((r) => <tr key={r.label}><th scope="row">{r.label}</th><td>{r.value}</td></tr>)}</tbody>
            </table>
          </>
        )}
        {footer ? <p className="m-0 mt-3 text-xs text-muted">{footer}</p> : null}
      </CardContent>
    </Card>
  );
}

/** One number with its label and a short line under it (the KPI tiles on top of a screen). */
export function Kpi({ label, value, sub, tone, to }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'good' | 'warn'; /** the list behind the number */ to?: string }) {
  const tile = (
    <Card className={cn('p-4', to && 'h-full transition-colors hover:border-fg/30 hover:bg-surface-2/40')}>
      <div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div>
      <div className={cn('mt-1 text-2xl font-semibold tabular-nums', tone === 'good' && 'text-success', tone === 'warn' && 'text-warning')}>{value}</div>
      {sub ? <div className="mt-0.5 text-xs text-muted">{sub}</div> : null}
    </Card>
  );
  return to ? <a href={to} className="block rounded-lg text-fg no-underline">{tile}</a> : tile;
}
