// A row of buttons that switches what a screen shows (a view, a part of a page). It looks like tabs, but each button says whether it is
// the one shown (aria-pressed) instead of pointing at tab panels that are not there, so screen readers hear the truth.
import { cn } from '@/lib/utils';

export function Segmented<T extends string>({ value, onChange, options, label, className }: {
  value: T; onChange: (value: T) => void; options: { value: T; label: string }[]; label: string; className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn('inline-flex flex-wrap items-center gap-1 rounded-md bg-surface-2 p-1 text-sm', className)}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm px-3 py-1 text-muted aria-pressed:bg-surface aria-pressed:text-fg aria-pressed:shadow-sm">
          {o.label}
        </button>
      ))}
    </div>
  );
}
