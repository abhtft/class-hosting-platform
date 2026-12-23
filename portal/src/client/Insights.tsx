// What a chosen period shows: which sources, interests and projects brought people, and what the bot could not answer. The graphs over every
// lead are on Home.
import { useEffect, useState } from 'react';
import { BarList, type Bar } from '@/components/charts/Bars';
import { ChartCard } from '@/components/charts/ChartCard';
import { Select } from '@/components/ui/input';
import { num } from '@/lib/format';
import { call } from './api';
import { CHANNEL, type InsightsData, type ListData } from './data';

export function Insights({ data, site, siteName, version }: {
  data: ListData; site: string; siteName: (slug: string) => string; version: number;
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

  const groups = (list: InsightsData['by_source'], name: (k: string) => string): Bar[] =>
    list.map((g) => ({ key: g.key, label: name(g.key), value: g.leads, display: num(g.leads), sub: `${g.hot} hot · ${g.won} won` }));
  const card = (title: string, description: string, bars: Bar[]) => (
    <ChartCard title={title} description={description} rows={bars.map((b) => ({ label: b.label, value: `${b.value} ${b.sub ?? ''}` }))}>
      {bars.length ? <BarList bars={bars} /> : <p className="m-0 text-sm text-muted">Nothing yet.</p>}
    </ChartCard>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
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
