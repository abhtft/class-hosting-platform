// Coverage: one row per site that matters, so a site whose call, WhatsApp or e-mail links lead nowhere in the Leads tab is seen at once.
import { TriangleAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState } from '@/components/ui/states';
import { ago, num } from '@/lib/format';
import { TAP } from '@/lib/lead-words';
import { loadCoverage, type CoverageSite } from '@/lib/leads';
import { useResource } from '@/lib/resource';
import { navigate } from '@/lib/router';
import { S } from '@/lib/strings';

const C = S.leads.coverage;
const counts = (found: Record<string, number>) => Object.entries(TAP).filter(([k]) => found[k]).map(([k, label]) => `${label} ${num(found[k])}`).join(' · ');

function Row({ s }: { s: CoverageSite }) {
  const cell = 'px-2 py-1.5 align-top';
  return (
    <tr className="border-t border-border">
      <td className={cell}>
        <button type="button" className="cursor-pointer font-medium hover:underline" onClick={() => navigate(`/admin/projects/${s.id}`, { tab: 'features' })}>{s.slug}</button>
        <div className="text-xs text-muted">{C.tag[s.tag] ?? s.tag}</div>
      </td>
      <td className={cell}>{s.warn ? <Badge tone="warning">{C.warn}</Badge> : s.enabled ? C.on : <span className="text-muted">{C.off}</span>}</td>
      <td className={cell}>{s.links ? counts(s.links) || <span className="text-muted">{C.noLinks}</span> : <span className="text-muted">{C.notCounted}</span>}</td>
      <td className={cell}>{counts(s.taps) || <span className="text-muted">0</span>}</td>
      <td className={`${cell} tabular-nums`}>{num(s.leads)}</td>
      <td className={`${cell} text-muted`}>{s.last_lead ? ago(s.last_lead) : C.never}</td>
      <td className={`${cell} text-muted`}>{s.chat_at ? C.chatOn(ago(s.chat_at)) : C.chatNone}</td>
    </tr>
  );
}

export function CoverageCard() {
  const res = useResource((signal) => loadCoverage(signal), [], { poll: false });
  if (res.error && !res.data) return <Card className="mt-6"><ErrorState error={res.error} onRetry={res.reload} /></Card>;
  const d = res.data;
  if (!d?.available || !d.sites.length) return null;
  return (
    <Card className="mt-6">
      <CardHeader><CardTitle>{C.title}</CardTitle><CardDescription>{C.description} {C.window(d.days ?? 30)}</CardDescription></CardHeader>
      <CardContent>
        {d.warnings ? <p role="status" className="m-0 mb-3 flex items-start gap-2 text-sm font-medium"><TriangleAlert className="mt-0.5 size-4 shrink-0" />{C.warning(d.warnings)}</p> : null}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead className="text-left text-xs text-muted">
              <tr>{[C.site, C.card, C.links, C.taps, C.leads, C.last, C.chat].map((h) => <th key={h} scope="col" className="px-2 py-1.5 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody>{d.sites.map((s) => <Row key={s.slug} s={s} />)}</tbody>
          </table>
        </div>
        <p className="m-0 mt-3 text-xs text-muted">{C.countNote}</p>
      </CardContent>
    </Card>
  );
}
