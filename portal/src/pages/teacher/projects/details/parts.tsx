// Building blocks of a project's details: a feature card with its switch, a meter, a list of facts, and the call that saves a change and
// reloads the projects (the classic panel's act()).
import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api';
import { ask } from '@/lib/ask';
import { num } from '@/lib/format';
import { S } from '@/lib/strings';
import { useTeacher, type Token, type TeacherData } from '@/lib/teacher-data';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

export const MB = 1048576;
export const mb = (bytes: number) => (bytes / MB).toFixed(bytes >= 10 * MB ? 0 : 1);
export const n = (v: unknown) => num(v);
export type Ctx = { t: Token; live: boolean; post: (path: string, body: unknown, message?: string | ((data: Record<string, unknown>) => string)) => Promise<Record<string, unknown> | null>; reload: () => Promise<void> };
export const teacherCall = <T = Record<string, unknown>,>(path: string, method = 'GET', body?: unknown) => api<T>(path, { method, body, role: 'teacher' });

/** Saves through the API, shows the message, reloads the projects; a failure shows as a red toast and returns null. */
export function useCtx(t: Token): Ctx {
  const teacher = useTeacher();
  const reload = () => teacher.reload();
  const post: Ctx['post'] = async (path, body, message) => {
    try {
      const data = await teacherCall(path, 'POST', body);
      if (message) toast(typeof message === 'function' ? message(data) : message, { tone: 'success' });
      // the answer already holds the saved project: show it at once, the full list follows
      const saved = data.token as Token | undefined;
      if (saved?.id) teacher.set((d) => (d ? { ...d, tokens: d.tokens.map((x) => (x.id === saved.id ? { ...x, ...saved } : x)) } : (d as unknown as TeacherData)));
      await reload();
      return data;
    } catch (e) {
      toast((e as Error).message, { tone: 'danger' });
      return null;
    }
  };
  return { t, live: t.status !== 'revoked', post, reload };
}

export function Meter({ label, used, limit, text }: { label: string; used: number; limit: number; text: string }) {
  const percent = limit > 0 ? Math.min(100, (used / limit) * 100) : 100;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-between gap-3 text-xs"><span>{label}</span><span className="text-muted">{text}</span></div>
      <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="meter" aria-label={label} aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}>
        <div className={cn('h-full rounded-full bg-[var(--chart-1)]', percent >= 80 && 'bg-[var(--chart-warn)]', percent >= 100 && 'bg-danger')}
          style={{ width: `${Math.max(percent, used ? 2 : 0)}%` }} /* inline-style-ok: the meter's length is the data */ />
      </div>
    </div>
  );
}

export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="m-0 grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-4 gap-y-1 text-sm">
      {rows.map(([k, v]) => [<dt key={`k-${k}`} className="text-muted">{k}</dt>, <dd key={`v-${k}`} className="m-0 min-w-0 break-words">{v}</dd>])}
    </dl>
  );
}

export const Small = ({ children, className }: { children: ReactNode; className?: string }) => <p className={cn('m-0 text-xs text-muted', className)}>{children}</p>;
export const Buttons = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap gap-2">{children}</div>;
export const Act = ({ children, onClick, danger, disabled }: { children: ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean }) => (
  <Button size="sm" variant="outline" className={cn(danger && 'text-danger')} disabled={disabled} onClick={onClick}>{children}</Button>
);

/** A section of the details with a title, a line under it and its body. */
export function Section({ title, hint, children, aside }: { title: string; hint?: ReactNode; children?: ReactNode; aside?: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><h3 className="m-0 text-sm font-semibold">{title}</h3>{hint ? <p className="m-0 mt-0.5 text-xs text-muted">{hint}</p> : null}</div>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** A feature with its switch: the body shows only while it is on. The switch waits for the server, then the list reloads.
 * `stops` says what ends for the live site: switching off asks first. Switching on needs no question. */
export function Feature({ title, hint, on, disabled, onToggle, stops, children }: { title: string; hint: ReactNode; on: boolean; disabled?: boolean; onToggle?: () => Promise<unknown> | void; stops: string; children?: ReactNode }) {
  const [busy, setBusy] = useState(false);
  return (
    <Section title={title} hint={hint} aside={onToggle ? (
      <Switch aria-label={title} checked={on} disabled={disabled || busy} onCheckedChange={async () => {
        if (on && !(await ask({ title: S.details.stop.title(title), text: stops, confirm: S.details.stop.ok, danger: true }))) return;
        setBusy(true);
        try { await onToggle(); } finally { setBusy(false); }
      }} />
    ) : null}>
      {on && children ? <div className="flex flex-col gap-3">{children}</div> : null}
    </Section>
  );
}

/** Reads something once for this project (people, the Playground setup, the chat status); `key` changes read it again. */
export function useOnce<T>(load: () => Promise<T>, key: unknown[]): { data: T | undefined; failed: boolean; error: string; reload: () => void } {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState('');
  const failed = Boolean(error);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let alive = true;
    load().then((d) => { if (alive) { setData(d); setError(''); } }).catch((e) => { if (alive) setError((e as Error)?.message || 'failed'); });
    return () => { alive = false; };
  }, [...key, round]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, failed, error, reload: () => setRound((r) => r + 1) };
}
