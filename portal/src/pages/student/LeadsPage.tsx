// Leads and feedback: the user's own site's numbers, graphs and leads in the same parts as the owner's and a client's screens, read only
// (masked contacts unless an admin chose otherwise), then the visitor feedback card.
import { Inbox } from 'lucide-react';
import { LeadGraphs, LeadKpis, LeadTaps } from '@/components/leads/LeadSummary';
import { PageHeader } from '@/components/shell/AppShell';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorState, Loading } from '@/components/ui/states';
import { ago } from '@/lib/format';
import { trend, type Lead, type Status } from '@/lib/lead-model';
import { CHANNEL, LEVEL } from '@/lib/lead-words';
import { useResource } from '@/lib/resource';
import { loadStudentLeads, type StudentToken } from '@/lib/student';
import { S } from '@/lib/strings';
import { useWide } from '@/lib/use-wide';
import { LeadsTable } from '@/pages/teacher/leads/LeadsTable';
import { SiteFeedbackCard } from './SiteFeedbackCard';

const L = S.student.leads;
const sourceLabel = (l: Lead) => CHANNEL[l.channel ?? 'form'] || l.channel || '';

function Leads() {
  const res = useResource((signal) => loadStudentLeads(signal), []);
  const big = useWide();
  if (res.error && !res.data) return <ErrorState error={res.error} onRetry={res.reload} />;
  if (!res.data) return <Loading />;
  const d = res.data;
  if (!d.enabled) return <Empty icon={<Inbox />} title={L.off}>{L.offText}</Empty>;
  const links = Object.entries(d.sources).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ key: k, label: k, value: n }));
  const st = d.statuses ?? {};
  const overview = d.overview ?? { total: d.total, week: 0, week_before: 0, created: [] }; // a server not yet updated
  return (
    <>
      <LeadKpis total={overview.total} totalSub={L.followUp} fresh={st.new ?? 0} week={overview.week} weekBefore={overview.week_before}
        won={st.won ?? 0} closed={(st.won ?? 0) + (st.lost ?? 0)} />
      <LeadTaps taps={d.taps} />
      <div className="mb-6">
        <LeadGraphs counts={st as Partial<Record<Status, number>>} points={trend(overview.created.map((created_at) => ({ created_at })))} channels={d.channels ?? {}} links={links} />
      </div>
      <Card>
        <CardHeader><CardTitle>{L.list}</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3">
          {!d.leads.length ? <p className="m-0 text-sm text-muted">{L.none}</p> : big ? (
            <LeadsTable hideSite leads={d.leads} sourceLabel={sourceLabel} />
          ) : (
            <ul className="m-0 list-none divide-y divide-border p-0" aria-label={L.list}>
              {d.leads.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                  <span className="font-medium">{l.name || '—'}</span>
                  <span className="text-muted">{[l.phone, l.email].filter(Boolean).join(' · ')}</span>
                  <span className="text-muted">{[(l.interests ?? []).join(', ') || L.noChoice, sourceLabel(l)].join(' · ')}</span>
                  <Badge tone={l.level === 'hot' ? 'warning' : l.level === 'interested' ? 'success' : 'outline'}>{LEVEL[l.level ?? ''] ?? ''}</Badge>
                  <Badge tone="outline">{S.leads.statuses[l.status] ?? l.status}</Badge>
                  <span className="ml-auto text-xs text-muted">{ago(l.created_at)}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="m-0 text-xs text-muted">{d.unmasked ? L.unmasked : L.masked}</p>
        </CardContent>
      </Card>
    </>
  );
}

export function StudentLeadsPage({ t }: { t: StudentToken }) {
  const leadsOn = Boolean(t.leads?.available && t.leads.enabled);
  const feedbackOn = Boolean(t.site_feedback?.available); // switched off still shows the messages sent before
  return (
    <>
      <PageHeader title={S.studentNav.leads} description={L.description} />
      {leadsOn ? <Leads /> : <Empty icon={<Inbox />} title={L.off}>{L.offText}</Empty>}
      {feedbackOn ? (
        <section className="mt-6" aria-label={L.feedback}>
          <SiteFeedbackCard />
        </section>
      ) : null}
    </>
  );
}
