// The graphs, the same parts as the owner's Leads screen: funnel, new leads per day and sources over every lead, then what a chosen period shows.
import { useEffect, useState } from 'react';
import { BarList, Funnel, type Bar } from '@/components/charts/Bars';
import { ChartCard } from '@/components/charts/ChartCard';
import { TrendChart } from '@/components/charts/TrendChart';
import { Select } from '@/components/ui/input';
import { num } from '@/lib/format';
import { funnel, trend, type Status } from '@/lib/lead-model';
import { LEAD_WORDS } from '@/lib/lead-words';
import { call } from './api';
import { CHANNEL, type InsightsData, type ListData } from './data';
import { WORDS } from './words';

export function Insights({ data, site, siteName, version, onStatus }: {
  data: ListData; site: string; siteName: (slug: string) => string; version: number; onStatus: (status: string) => void;
}) {
  const [days, setDays] = useState(30);
  const [out, setOut] = useState<InsightsData | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    const query = new URLSearchParams({ client: data.client.id, days: String(days), ...(site ? { site } : {}) });
    setError('');
    call<InsightsData>(`/api/client/insights?${query}`).then((d) => { if (live) setOut(d); }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [data.client.id, site, days, version]);

  const steps = funnel([], data.counts as Partial<Record<Status, number>>);
  const points = trend(data.overview.created.map((created_at) => ({ created_at })));
  const sources = Object.entries(data.channels).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ key: k, label: CHANNEL[k] || k, value: n, display: num(n) }));
  const groups = (list: InsightsData['by_source'], name: (k: string) => string): Bar[] =>
    list.map((g) => ({ key: g.key, label: name(g.key), value: g.leads, display: num(g.leads), sub: `${g.hot} hot · ${g.won} won` }));
  const card = (title: string, description: string, bars: Bar[]) => (
    <ChartCard title={title} description={description} rows={bars.map((b) => ({ label: b.label, value: `${b.value} ${b.sub ?? ''}` }))}>
      {bars.length ? <BarList bars={bars} /> : <p className="m-0 text-sm text-muted">Nothing yet.</p>}
    </ChartCard>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 lg:grid-cols-3">
        <ChartCard interactive title="Funnel" description="How far leads have moved; tap a step to see them. Lost and spam are left out."
          rows={steps.map((s) => ({ label: LEAD_WORDS.statuses[s.status], value: `${s.count} (${Math.round(s.share * 100)}%)` }))}>
          <Funnel onPick={onStatus} steps={steps.map((s) => ({ key: s.status, label: LEAD_WORDS.statuses[s.status], count: s.count, share: s.share, display: `${Math.round(s.share * 100)}%` }))} />
        </ChartCard>
        <ChartCard title="New leads per day" description="The last 30 days." rows={points.filter((p) => p.count).map((p) => ({ label: p.day, value: String(p.count) }))}>
          <TrendChart points={points} />
        </ChartCard>
        <ChartCard title="Where leads come from" description="Every lead, by where the person first came from." rows={sources.map((s) => ({ label: s.label, value: String(s.value) }))}>
          {sources.length ? <BarList bars={sources} /> : <p className="m-0 text-sm text-muted">{WORDS.noLeads}</p>}
        </ChartCard>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-base font-semibold">{out ? `${num(out.leads)} leads · ${num(out.hot)} hot · ${num(out.won)} won · ${num(out.waiting)} not contacted` : 'Loading…'}</h2>
        <Select aria-label="Period" className="w-auto" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {(out?.periods ?? [7, 30, 180]).map((p) => <option key={p} value={p}>{`Last ${p} days`}</option>)}
        </Select>
      </div>
      {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
      {out ? (
        <div className="grid gap-3 lg:grid-cols-3">
          {card('Sources in this period', 'People, with how many are hot or won.', groups(out.by_source, (k) => CHANNEL[k] || k))}
          {card('Interests', 'What people asked about.', groups(out.by_interest, (k) => k || 'Not known'))}
          {out.by_site.length > 1 ? card('Projects', 'People per project.', groups(out.by_site, siteName)) : null}
          {card('Bot could not answer', out.unanswered.people ? `${out.unanswered.messages} message${out.unanswered.messages === 1 ? '' : 's'} from ${out.unanswered.people} ${out.unanswered.people === 1 ? 'person' : 'people'}, by interest.` : 'People the bot had no answer for.',
            out.unanswered.interests.map((g) => ({ key: g.key, label: g.key, value: g.people, display: num(g.people), tone: 'warn' as const })))}
        </div>
      ) : null}
    </div>
  );
}
