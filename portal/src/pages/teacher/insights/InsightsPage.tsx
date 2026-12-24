// Insights (decision 8): an overview with charts, the usage as meters, Storage and Traces (all native since retiring the classic portal).
// Address: #/admin/insights/<overview|usage|storage|traces>.
import { useMemo } from 'react';
import { PageHeader } from '@/components/shell/AppShell';
import { StorageArea } from '../settings/areas/StorageArea';
import { TracesTab } from './TracesTab';
import { BarList } from '@/components/charts/Bars';
import { ChartCard, Kpi } from '@/components/charts/ChartCard';
import { TrendChart } from '@/components/charts/TrendChart';
import { Card, CardContent } from '@/components/ui/card';
import { Segmented } from '@/components/ui/segmented';
import { ErrorState, Loading, Skeleton } from '@/components/ui/states';
import { dayShort, num, pct, usd } from '@/lib/format';
import { capsText, classUsage, deployRecency, loadTraceDays, stateCounts, traceTotals } from '@/lib/insights';
import { useResource } from '@/lib/resource';
import { navigate, useRoute } from '@/lib/router';
import { S } from '@/lib/strings';
import { useTeacher } from '@/lib/teacher-data';
import { cn } from '@/lib/utils';

const I = S.insights;
const TABS = ['overview', 'usage', 'storage', 'traces'] as const;

export function InsightsPage() {
  const route = useRoute();
  const tab = (TABS as readonly string[]).includes(route.parts[2] ?? '') ? route.parts[2] as (typeof TABS)[number] : 'overview';
  return (
    <>
      <PageHeader title={I.title} description={I.description} />
      <Segmented className="mb-4" label={I.title} value={tab} onChange={(v) => navigate(`/admin/insights/${v === 'overview' ? '' : v}`.replace(/\/$/, ''))}
        options={TABS.map((t) => ({ value: t, label: I.tabs[t] }))} />
      {tab === 'overview' ? <Overview /> : tab === 'usage' ? <Usage /> : tab === 'storage' ? <StorageArea /> : <TracesTab />}
    </>
  );
}

function Overview() {
  const teacher = useTeacher();
  const traces = useResource((signal) => loadTraceDays(14, signal), []);
  const tokens = useMemo(() => teacher.data?.tokens ?? [], [teacher.data]);
  const states = useMemo(() => stateCounts(tokens), [tokens]);
  const recency = useMemo(() => deployRecency(tokens), [tokens]);
  if (teacher.error && !teacher.data) return <ErrorState error={teacher.error} onRetry={teacher.reload} />;
  if (!teacher.data) return <Loading />;
  const days = traces.data ?? [];
  const waiting = traces.loading && !traces.data; // still loading: say so, not that traces are off
  const totals = traceTotals(days);
  const sites = recency.reduce((a, r) => a + r.count, 0);
  const active = states.find((s) => s.state === 'active')!.count + states.find((s) => s.state === 'ending')!.count;
  const points = days.map((d) => ({ day: d.day, count: d.answers }));
  return (
    <>
      <section aria-label={I.tabs.overview} className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label={I.kpi.projects} value={num(tokens.length)} sub={I.kpi.active(active)} />
        <Kpi label={I.kpi.deployed} value={num(recency[0].count)} sub={I.kpi.deployedSub(sites)} />
        <Kpi label={I.kpi.answers} value={traces.data ? num(totals.answers) : '–'} sub={traces.data ? I.kpi.answersSub(days.length || 14) : waiting ? S.empty.loading : I.kpi.off} />
        <Kpi label={I.kpi.aiCost} value={traces.data ? usd(totals.costUsd) : '–'} sub={traces.data ? I.kpi.aiCostSub(days.length || 14) : waiting ? S.empty.loading : I.kpi.off} />
      </section>
      <div className="grid gap-6 lg:grid-cols-2">
        <ChartCard interactive title={I.states.title} description={I.states.description} rows={states.map((s) => ({ label: S.projects.states[s.state], value: String(s.count) }))}>
          <BarList bars={states.map((s) => ({ key: s.state, label: S.projects.states[s.state], value: s.count, tone: s.state === 'ending' ? 'warn' : s.state === 'active' ? 'good' : 'muted' }))}
            max={Math.max(1, ...states.map((s) => s.count))}
            onPick={(k) => navigate('/admin/projects', { filter: k === 'ending' ? 'soon' : k === 'active' ? 'active' : 'ended' })} />
        </ChartCard>
        <ChartCard title={I.recency.title} description={I.recency.description} rows={recency.map((r) => ({ label: I.recency.labels[r.key], value: String(r.count) }))}>
          <BarList bars={recency.map((r) => ({ key: r.key, label: I.recency.labels[r.key], value: r.count, tone: r.key === 'never' ? 'muted' : r.key === 'week' ? 'good' : undefined }))} />
        </ChartCard>
        <ChartCard className="lg:col-span-2" title={I.answers.title} description={I.answers.description}
          rows={days.map((d) => ({ label: dayShort(new Date(`${d.day}T00:00:00`)), value: `${d.answers}` }))}
          footer={days.length ? `${I.answers.refused(pct(totals.refused, totals.answers))}. ${I.answers.errors(pct(totals.errors, totals.answers))}.` : undefined}>
          {traces.loading && !traces.data ? <Skeleton className="h-44" /> : days.length ? <TrendChart points={points} /> : <p className="m-0 text-sm text-muted">{I.answers.none}</p>}
        </ChartCard>
      </div>
    </>
  );
}

function Meter({ percent, text }: { percent: number; text: string }) {
  return (
    <div className="flex min-w-40 flex-col gap-1">
      <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="meter" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={text}>
        <div className={cn('h-full rounded-full bg-[var(--chart-1)]', percent >= 80 && 'bg-[var(--chart-warn)]')}
          style={{ width: `${percent ? Math.max(2, percent) : 0}%` }} /* inline-style-ok: the meter's length is the data */ />
      </div>
      <span className="text-xs text-muted">{text}</span>
    </div>
  );
}

function Usage() {
  const teacher = useTeacher();
  const U = I.usage;
  const { rows, totals } = useMemo(() => classUsage(teacher.data?.tokens ?? []), [teacher.data]);
  if (teacher.error && !teacher.data) return <ErrorState error={teacher.error} onRetry={teacher.reload} />;
  if (!teacher.data) return <Loading />;
  return (
    <>
      <section aria-label={I.tabs.usage} className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label={U.kpi.backend} value={num(totals.backendOn)} sub={U.kpi.of(totals.students)} />
        <Kpi label={U.kpi.runs} value={num(totals.runsUsed)} sub={U.kpi.allowed(num(totals.runsAllowed))} />
        <Kpi label={U.kpi.ai} value={usd(totals.aiSpent)} sub={U.kpi.caps(totals.aiOn, capsText(totals.aiCaps, usd))} />
        <Kpi label={U.kpi.attention} value={num(totals.attention)} sub={totals.attention ? U.kpi.near : U.kpi.nobody} tone={totals.attention ? 'warn' : 'good'} />
      </section>
      <p className="mb-4 text-sm text-muted">{U.note}</p>
      {!rows.length ? <Card><CardContent className="pt-5 text-sm text-muted">{U.empty}</CardContent></Card> : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-surface-2/70 text-left text-xs text-muted">
              <tr><th scope="col" className="px-3 py-2 font-medium">{U.columns.student}</th><th scope="col" className="px-3 py-2 font-medium">{U.columns.runs}</th><th scope="col" className="px-3 py-2 font-medium">{U.columns.ai}</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-border" data-flag={r.worst >= 80 || undefined}>
                  <td className="px-3 py-2"><a className="font-medium text-fg underline-offset-4 hover:underline" href={`#/admin/projects/${r.id}`}>{r.name}</a>{r.slug && r.slug !== r.name ? <span className="block text-xs text-muted">{r.slug}</span> : null}</td>
                  <td className="px-3 py-2">{r.runs ? <Meter percent={r.runs.percent} text={`${num(r.runs.used)} / ${num(r.runs.limit)} ${U.per[r.runs.period] ?? ''}`} /> : <span className="text-muted">{U.off}</span>}</td>
                  <td className="px-3 py-2">{r.ai ? <Meter percent={r.ai.percent} text={`${usd(r.ai.spent)} / ${usd(r.ai.cap)} ${U.per[r.ai.period] ?? ''}`} /> : <span className="text-muted">{U.off}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
