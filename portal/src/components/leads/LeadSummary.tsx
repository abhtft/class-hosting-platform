// The four numbers and three graphs every lead screen shows: the owner's and admins' Leads, a client's Home and a user's Leads. One set
// of parts, so they look and read the same. No calls to the server here: the client app shares this file.
import { useState } from 'react';
import { BarList, Funnel } from '@/components/charts/Bars';
import { ChartCard, Kpi } from '@/components/charts/ChartCard';
import { TrendChart } from '@/components/charts/TrendChart';
import { Segmented } from '@/components/ui/segmented';
import { num, pct } from '@/lib/format';
import { funnel, type Status, type Taps } from '@/lib/lead-model';
import { CHANNEL, LEAD_WORDS, TAP, TAP_WORDS } from '@/lib/lead-words';

export function LeadKpis({ total, totalSub, fresh, week, weekBefore, won, closed }: {
  total: number; totalSub: string; fresh: number; week: number; weekBefore: number; won: number; closed: number;
}) {
  return (
    <>
      <section aria-label="Summary" className="mb-4 grid grid-cols-4 gap-2 lg:hidden">
        {[['Leads', num(total)], ['New', num(fresh)], ['This week', num(week)], ['Win rate', pct(won, closed)]].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-border bg-surface px-2 py-1.5">
            <div className="text-lg font-semibold tabular-nums">{value}</div>
            <div className="truncate text-[11px] text-muted">{label}</div>
          </div>
        ))}
      </section>
      <section aria-label="Summary" className="mb-4 hidden grid-cols-4 gap-3 lg:grid">
        <Kpi label="Leads" value={num(total)} sub={totalSub} />
        <Kpi label="New" value={num(fresh)} sub="not contacted yet" tone={fresh ? 'warn' : undefined} />
        <Kpi label="This week" value={num(week)} sub={`${weekBefore} the week before`} />
        <Kpi label="Win rate" value={pct(won, closed)} sub={`${won} won of ${closed} closed`} tone={won ? 'good' : undefined} />
      </section>
    </>
  );
}

type Count = { key: string; label: string; value: number };
export const channelCounts = (counts: Record<string, number>): Count[] =>
  Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([key, value]) => ({ key, label: CHANNEL[key] || key, value }));

/** Funnel, new leads per day and where they come from. `links` (the campaign or site that brought them) adds a second view of the
 *  third graph; `onStatus` makes the funnel's steps open those leads. */
export function LeadGraphs({ counts, points, channels, links, onStatus, note }: {
  counts: Partial<Record<Status, number>>; points: { day: string; count: number }[]; channels: Record<string, number>;
  links?: Count[]; onStatus?: (status: Status) => void; note?: string;
}) {
  const [by, setBy] = useState<'channel' | 'link'>('channel');
  const steps = funnel([], counts);
  const sources = by === 'link' && links ? links : channelCounts(channels);
  const bars = sources.length ? <BarList bars={sources.map((s) => ({ ...s, display: num(s.value) }))} /> : <p className="m-0 text-sm text-muted">{LEAD_WORDS.none}</p>;
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <ChartCard interactive={!!onStatus} title="Funnel" description={`How far leads have moved${onStatus ? '; tap a step to see them' : ''}. Lost and spam are left out.`}
        rows={steps.map((s) => ({ label: LEAD_WORDS.statuses[s.status], value: `${s.count} (${Math.round(s.share * 100)}%)` }))}>
        <Funnel onPick={onStatus ? (k) => onStatus(k as Status) : undefined}
          steps={steps.map((s) => ({ key: s.status, label: LEAD_WORDS.statuses[s.status], count: s.count, share: s.share, display: `${Math.round(s.share * 100)}%` }))} />
      </ChartCard>
      <ChartCard title="New leads per day" description="The last 30 days." footer={note} rows={points.filter((p) => p.count).map((p) => ({ label: p.day, value: String(p.count) }))}>
        <TrendChart points={points} />
      </ChartCard>
      <ChartCard interactive={!!links} title="Where leads come from" description={by === 'link' ? 'By the link or site that brought them.' : 'By where the person first got in touch.'}
        rows={sources.map((s) => ({ label: s.label, value: String(s.value) }))}>
        {links ? (
          <div className="mb-3">
            <Segmented label="Count by" value={by} onChange={(v) => setBy(v === 'link' ? 'link' : 'channel')} options={[{ value: 'channel', label: 'Channel' }, { value: 'link', label: 'Link' }]} />
          </div>
        ) : null}
        {bars}
      </ChartCard>
    </div>
  );
}

const TapList = ({ title, rows }: { title: string; rows: Taps['pages'] }) => (rows.length ? (
  <div className="min-w-40 flex-1">
    <div className="text-xs font-medium text-muted">{title}</div>
    <ul className="m-0 mt-1 list-none p-0 text-sm">
      {rows.slice(0, 5).map((r) => <li key={r.name} className="flex justify-between gap-3"><span className="min-w-0 truncate">{r.name}</span><span className="tabular-nums">{num(r.count)}</span></li>)}
    </ul>
  </div>
) : null);

/** How often visitors tapped Call, WhatsApp or E-mail, beside the leads. Nothing while a server from before the taps answers. */
export function LeadTaps({ taps }: { taps?: Taps }) {
  if (!taps) return null;
  return (
    <section aria-label={TAP_WORDS.title} className="mb-4 rounded-lg border border-border bg-surface px-3 py-2.5">
      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
        <h2 className="m-0 text-sm font-semibold">{TAP_WORDS.title}</h2>
        {Object.entries(TAP).map(([kind, label]) => (
          <span key={kind} className="text-sm"><b className="tabular-nums">{num(taps.kinds[kind] ?? 0)}</b> <span className="text-muted">{label}</span></span>
        ))}
      </div>
      <p className="m-0 mt-1 text-xs text-muted">{TAP_WORDS.text(taps.days)}</p>
      {taps.pages.length || taps.campaigns.length ? (
        <div className="mt-2 flex flex-wrap gap-4">
          <TapList title={TAP_WORDS.pages} rows={taps.pages} />
          <TapList title={TAP_WORDS.campaigns} rows={taps.campaigns} />
        </div>
      ) : null}
    </section>
  );
}
