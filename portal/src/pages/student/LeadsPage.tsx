// Leads and feedback: the student's own lead numbers (masked contacts unless the teacher chose otherwise) with a 14-day chart, then
// the classic visitor feedback card.
import { Inbox } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { ChartCard, Kpi } from '@/components/charts/ChartCard';
import { BarList } from '@/components/charts/Bars';
import { PageHeader } from '@/components/shell/AppShell';
import { LegacyFrame } from '@/components/shell/LegacyFrame';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorState, Loading, Skeleton } from '@/components/ui/states';
import { ago, dayShort, num } from '@/lib/format';
import { useResource } from '@/lib/resource';
import { leadPoints, loadStudentLeads, type StudentToken } from '@/lib/student';
import { S } from '@/lib/strings';

const TrendChart = lazy(() => import('@/components/charts/TrendChart').then((m) => ({ default: m.TrendChart })));
const L = S.student.leads;

function Leads() {
  const res = useResource((signal) => loadStudentLeads(signal), []);
  if (res.error && !res.data) return <ErrorState error={res.error} onRetry={res.reload} />;
  if (!res.data) return <Loading />;
  const d = res.data;
  if (!d.enabled) return <Empty icon={<Inbox />} title={L.off}>{L.offText}</Empty>;
  const sources = Object.entries(d.sources).sort((a, b) => b[1] - a[1]);
  const st = d.statuses ?? {};
  return (
    <>
      <section aria-label={L.kpi.total} className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label={L.kpi.total} value={num(d.total)} sub={L.followUp} />
        <Kpi label={L.kpi.new} value={num(st.new)} />
        <Kpi label={L.kpi.contacted} value={num(st.contacted)} />
        <Kpi label={L.kpi.won} value={num(st.won)} tone={st.won ? 'good' : undefined} />
      </section>
      <div className="mb-6 grid gap-6 lg:grid-cols-3">
        <ChartCard className="lg:col-span-2" title={L.chart} description={L.chartText} rows={leadPoints(d.last14).map((p) => ({ label: dayShort(new Date(`${p.day}T12:00:00`)), value: String(p.count) }))}>
          <Suspense fallback={<Skeleton className="h-36" />}><TrendChart points={leadPoints(d.last14)} height={144} /></Suspense>
        </ChartCard>
        <ChartCard title={L.sources} description={L.sourcesHint} rows={sources.map(([k, n]) => ({ label: k, value: String(n) }))}>
          {sources.length ? <BarList bars={sources.map(([k, n]) => ({ key: k, label: k, value: n }))} /> : <p className="m-0 text-sm text-muted">{L.none}</p>}
        </ChartCard>
      </div>
      <Card>
        <CardHeader><CardTitle>{L.list}</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3">
          {d.leads.length ? (
            <ul className="m-0 list-none divide-y divide-border p-0" aria-label={L.list}>
              {d.leads.map((l, i) => (
                <li key={`${l.created_at}-${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                  <span className="font-medium">{l.name || '—'}</span>
                  <span className="text-muted">{[l.phone, l.email].filter(Boolean).join(' · ')}</span>
                  <span className="text-muted">{(l.interests ?? []).join(', ') || L.noChoice}</span>
                  <Badge tone="outline">{S.leads.statuses[l.status] ?? l.status}</Badge>
                  <span className="ml-auto text-xs text-muted">{ago(l.created_at)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="m-0 text-sm text-muted">{L.none}</p>}
          <p className="m-0 text-xs text-muted">{d.unmasked ? L.unmasked : L.masked}</p>
        </CardContent>
      </Card>
    </>
  );
}

export function StudentLeadsPage({ t }: { t: StudentToken }) {
  const leadsOn = Boolean(t.leads?.available && t.leads.enabled);
  const feedbackOn = Boolean(t.site_feedback?.available && t.site_feedback.enabled);
  return (
    <>
      <PageHeader title={S.studentNav.leads} description={L.description} />
      {leadsOn ? <Leads /> : <Empty icon={<Inbox />} title={L.off}>{L.offText}</Empty>}
      {feedbackOn ? (
        <section className="mt-6" aria-label={L.feedback}>
          <h2 className="m-0 mb-2 text-sm font-semibold">{L.feedback}</h2>
          <LegacyFrame target={{ page: 'student', embed: 'site-feedback' }} title={L.feedback} minHeight={160} />
        </section>
      ) : null}
    </>
  );
}
