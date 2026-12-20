// Insights > Traces (the classic Traces tab, native): one row per AI answer, filtered by user and day (in the address: ?slug=&day=);
// open a row for its steps; the last days at a glance; and an archive download that the browser joins and compresses itself.
import { Fragment, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { ask } from '@/lib/ask';
import { num } from '@/lib/format';
import { setQuery, useRoute } from '@/lib/router';
import { S } from '@/lib/strings';
import { useTeacher } from '@/lib/teacher-data';
import { toast } from '@/lib/toast';
import { Act, Buttons, Small, teacherCall, useOnce } from '../projects/details/parts';
import { Area } from '../settings/areas/common';

const T = S.areas.traces;
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the trace records come from the API as they are
const when = (ms: number) => new Date(ms).toLocaleString('en-IN');
const micro = (n?: number) => (n ? `$${(n / 1e6).toFixed(n < 1e4 ? 4 : 3)}` : '$0');
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const pctOf = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : '–');

function Detail({ slug, id, onDeleted }: { slug: string; id: string; onDeleted: () => void }) {
  const res = useOnce(() => teacherCall<Any>(`/api/admin/traces/${encodeURIComponent(slug)}/${encodeURIComponent(id)}`), [slug, id]);
  const remove = async () => {
    if (!(await ask({ title: T.deleteTitle, text: T.deleteText, confirm: T.deleteOk, danger: true }))) return;
    try { await teacherCall(`/api/admin/traces/${encodeURIComponent(slug)}/${encodeURIComponent(id)}`, 'DELETE'); toast(T.deleted, { tone: 'success' }); onDeleted(); } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };
  return (
    <div className="flex flex-col gap-3 bg-surface-2/50 px-4 py-3">
      <Area data={res.data} failed={res.error || undefined}>
        {({ trace, spans }) => (
          <>
            <Small>{`${trace.trace_id} · ${T.stored(S.details.traces.levels[trace.level] ?? trace.level)}`}</Small>
            {(spans as Any[]).map((s, i) => (
              <section key={i} className="flex flex-col gap-1 border-l-2 border-border pl-3">
                <div className="flex flex-wrap items-center gap-2 text-sm"><strong>{s.name}</strong>
                  <Badge tone={s.status === 'error' ? 'danger' : s.status === 'skipped' ? 'warning' : 'success'}>{s.status}</Badge>
                  <span className="text-xs text-muted">{`${s.source} · ${T.ms(s.dur_ms)} · ${new Date(s.ts).toLocaleTimeString('en-IN')}`}</span></div>
                {Object.entries((s.attrs ?? {}) as Record<string, unknown>).filter(([, v]) => v != null).map(([k, v]) => (
                  <div key={k} className="grid grid-cols-[10rem_1fr] gap-2 text-xs"><span className="text-muted">{k}</span>
                    <span className="whitespace-pre-wrap break-words">{typeof v === 'object' ? JSON.stringify(v, null, 1) : String(v)}</span></div>
                ))}
              </section>
            ))}
            <Buttons>
              <Act onClick={async () => { await navigator.clipboard.writeText(JSON.stringify(res.data, null, 2)); toast(T.copied, { ms: 1800 }); }}>{T.copy}</Act>
              <Act danger onClick={remove}>{T.delete}</Act>
            </Buttons>
          </>
        )}
      </Area>
    </div>
  );
}

export function TracesTab() {
  const route = useRoute();
  const teacher = useTeacher();
  const slug = route.query.get('slug') ?? '';
  const dayFilter = route.query.get('day') ?? '';
  const [extra, setExtra] = useState<Any[]>([]);
  const [open, setOpen] = useState<{ slug: string; id: string } | null>(null);
  const res = useOnce(async () => {
    const q = new URLSearchParams();
    if (slug) q.set('slug', slug);
    if (dayFilter) q.set('day', dayFilter);
    const [list, status, daily] = await Promise.all([teacherCall<Any>(`/api/admin/traces?${q}`), teacherCall<Any>('/api/admin/traces/status').catch(() => null),
      teacherCall<Any>('/api/admin/traces/summary?days=14').catch(() => null)]);
    setExtra([]);
    setOpen(null);
    return list.available === false ? { unavailable: true } : { list, status, daily };
  }, [slug, dayFilter]);
  const users = (teacher.data?.tokens ?? []).filter((t) => (t.traces as Any)?.available);
  const older = async () => {
    const all = [...(res.data?.list?.traces ?? []), ...extra];
    const q = new URLSearchParams();
    if (slug) q.set('slug', slug);
    if (dayFilter) q.set('day', dayFilter);
    q.set('before', String(all.at(-1)?.started ?? ''));
    try { const out = await teacherCall<Any>(`/api/admin/traces?${q}`); setExtra((e) => [...e, ...(out.traces ?? [])]); } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };
  const archive = async () => {
    const today = new Date();
    const r = await ask({ title: T.archiveTitle, text: T.archiveText, confirm: T.download, fields: [
      { name: 'slug', label: T.user, options: [['', T.allUsers], ...users.map((t) => [t.slug, `${t.student_name} (${t.slug})`] as [string, string])], value: slug },
      { name: 'shelf', label: T.shelf, value: '' },
      { name: 'from', label: T.from, type: 'date', value: isoDay(new Date(today.getTime() - 90 * 86400000)), required: true },
      { name: 'to', label: T.to, type: 'date', value: isoDay(today), required: true }] });
    if (!r) return;
    const lines: string[] = [];
    let cursor: unknown = null;
    try {
      do {
        const q = new URLSearchParams({ from: r.from, to: r.to });
        if (r.slug) q.set('slug', r.slug);
        if (r.shelf.trim()) q.set('shelf', r.shelf.trim());
        if (cursor) q.set('cursor', JSON.stringify(cursor));
        const page = await teacherCall<Any>(`/api/admin/traces/export?${q}`);
        for (const rec of page.records ?? []) lines.push(JSON.stringify(rec));
        cursor = page.next;
        toast(T.collected(lines.length), { ms: 1500 });
      } while (cursor);
    } catch (e) { toast((e as Error).message, { tone: 'danger' }); return; }
    if (!lines.length) { toast(T.empty); return; }
    const raw = new Blob([`${lines.join('\n')}\n`]);
    const zipped = typeof CompressionStream === 'function';
    const blob = zipped ? await new Response(raw.stream().pipeThrough(new CompressionStream('gzip'))).blob() : raw;
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: `traces-${r.from}-to-${r.to}${r.slug ? `-${r.slug}` : ''}.jsonl${zipped ? '.gz' : ''}` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(T.downloaded(lines.length), { tone: 'success' });
  };
  return (
    <Area data={res.data} failed={res.error || undefined} off={res.data?.unavailable ? T.off : false}>
      {({ list, status, daily }) => {
        const traces = [...(list?.traces ?? []), ...extra] as Any[];
        const days = (daily?.days ?? []) as Any[];
        return (
          <div className="flex flex-col gap-4">
            {status?.remind ? <p className="m-0 rounded-md border border-warning/40 px-3 py-2 text-sm text-warning" role="status">{T.banner(status.oldest.day, status.days_left)}</p> : null}
            {days.length ? (
              <details className="rounded-lg border border-border bg-surface p-4">
                <summary className="cursor-pointer text-sm">{T.daily(days.length)}</summary>
                <div className="mt-2 overflow-x-auto"><table className="w-full border-collapse text-xs">
                  <thead><tr>{T.dailyHead.map((h) => <th key={h} className="border-b border-border px-2 py-1 text-left font-medium text-muted">{h}</th>)}</tr></thead>
                  <tbody>{days.map((d) => (
                    <tr key={d.day}>{[d.day, num(d.answers), pctOf(d.refused, d.answers), pctOf(d.errors, d.answers), num(d.tokens || 0), micro(d.cost_micro)].map((v, i) => <td key={i} className="border-b border-border px-2 py-1 tabular-nums">{v}</td>)}</tr>
                  ))}</tbody>
                </table></div>
                <Small className="mt-2">{T.dailyNote}</Small>
              </details>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Select aria-label={T.user} className="w-auto" value={slug} onChange={(e) => setQuery({ slug: e.target.value || undefined, day: dayFilter || undefined })}>
                <option value="">{T.allUsers}</option>{users.map((t) => <option key={t.id} value={t.slug}>{`${t.student_name} (${t.slug})`}</option>)}</Select>
              <Input type="date" aria-label={T.day} className="w-auto" value={dayFilter} onChange={(e) => setQuery({ slug: slug || undefined, day: e.target.value || undefined })} />
              <Act onClick={res.reload}>{T.refresh}</Act>
              <Act onClick={archive}>{T.archive}</Act>
            </div>
            <Small>{T.note}</Small>
            {!traces.length ? <Small>{T.none}</Small> : (
              <Card className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead><tr>{T.head.map((h, i) => <th key={i} className="border-b border-border px-3 py-2 text-left text-xs font-medium text-muted">{h}</th>)}</tr></thead>
                  <tbody>
                    {traces.map((t) => {
                      const opened = open?.id === t.trace_id;
                      return (
                        <Fragment key={t.trace_id}>
                          <tr className="cursor-pointer hover:bg-surface-2" tabIndex={0} aria-expanded={opened}
                            onClick={() => setOpen(opened ? null : { slug: t.slug, id: t.trace_id })} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(opened ? null : { slug: t.slug, id: t.trace_id }); }}>
                            <td className="border-b border-border px-3 py-2 text-xs">{when(t.started)}</td>
                            <td className="border-b border-border px-3 py-2" title={t.trace_id}>{`${t.slug} · ${String(t.trace_id).slice(3, 9)}`}</td>
                            <td className="border-b border-border px-3 py-2 text-xs text-muted">{T.steps(t.spans)}</td>
                            <td className="border-b border-border px-3 py-2 text-xs text-muted tabular-nums">{num(t.tokens || 0)}</td>
                            <td className="border-b border-border px-3 py-2 text-xs text-muted tabular-nums">{micro(t.cost_micro)}</td>
                            <td className="border-b border-border px-3 py-2">{t.errors ? <Badge tone="danger">{T.error}</Badge> : <span className="text-xs text-muted">{t.level}</span>}</td>
                          </tr>
                          {opened ? <tr><td colSpan={6} className="p-0"><Detail slug={t.slug} id={t.trace_id} onDeleted={res.reload} /></td></tr> : null}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </Card>
            )}
            {traces.length >= 50 ? <div><Act onClick={older}>{T.older}</Act></div> : null}
          </div>
        );
      }}
    </Area>
  );
}
