// Horizontal bars drawn with plain HTML: crisp at any size, readable in both themes, no chart library needed for a ranked list.
import { cn } from '@/lib/utils';

export type Bar = { key: string; label: string; value: number; display?: string; sub?: string; tone?: 'good' | 'warn' | 'muted' };

export function BarList({ bars, max, onPick }: { bars: Bar[]; max?: number; onPick?: (key: string) => void }) {
  const top = max ?? Math.max(1, ...bars.map((b) => b.value));
  return (
    <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
      {bars.map((b) => {
        const Row = onPick ? 'button' : 'div';
        return (
          <li key={b.key}>
            <Row
              {...(onPick ? { type: 'button' as const, onClick: () => onPick(b.key) } : {})}
              className={cn('grid w-full grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-left text-sm', onPick && 'cursor-pointer rounded-md hover:bg-surface-2')}
            >
              <span className="truncate">{b.label}</span>
              <span className="h-2.5 overflow-hidden rounded-full bg-surface-2">
                <span
                  className={cn('block h-full rounded-full bg-[var(--chart-1)]', b.tone === 'good' && 'bg-[var(--chart-good)]', b.tone === 'warn' && 'bg-[var(--chart-warn)]', b.tone === 'muted' && 'bg-[var(--chart-3)]')}
                  style={{ width: `${b.value ? Math.max(2, (b.value / top) * 100) : 0}%` }} // inline-style-ok: the bar's length is the data
                />
              </span>
              <span className="tabular-nums text-muted">{b.display ?? b.value}{b.sub ? <span className="ml-1 text-xs">{b.sub}</span> : null}</span>
            </Row>
          </li>
        );
      })}
    </ul>
  );
}

/** A funnel: centred bars that narrow step by step, each with its count and its share of the first step. */
export function Funnel({ steps, onPick }: { steps: { key: string; label: string; count: number; share: number; display: string }[]; onPick?: (key: string) => void }) {
  const Step = onPick ? 'button' : 'div'; // nothing to press where there is no list to open
  return (
    <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
      {steps.map((s, i) => (
        <li key={s.key} className="grid grid-cols-[6.5rem_1fr_4.5rem] items-center gap-3 text-sm">
          <span className="truncate text-muted">{s.label}</span>
          <Step {...(onPick ? { type: 'button' as const, 'aria-label': `${s.label}: ${s.count} (${s.display})`, onClick: () => onPick(s.key) } : {})}
            className={cn('flex h-8 justify-center rounded-md', onPick && 'cursor-pointer hover:bg-surface-2')}>
            <span
              className={cn('flex h-full items-center justify-center rounded-md text-xs font-semibold tabular-nums text-[var(--ui-bg)]', i === steps.length - 1 ? 'bg-[var(--chart-good)]' : 'bg-[var(--chart-1)]')}
              style={{ width: `${s.count ? Math.max(8, s.share * 100) : 0}%` }} // inline-style-ok: the bar's width is the data
            >
              {s.count || ''}
            </span>
          </Step>
          <span className="text-right tabular-nums text-muted">{s.display}</span>
        </li>
      ))}
    </ol>
  );
}
