// Feedback from the user's site's visitors (the classic card, native): the list with Mark done or Reopen, a refresh and a CSV download.
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState, Skeleton } from '@/components/ui/states';
import { api } from '@/lib/api';
import { day } from '@/lib/format';
import { useResource } from '@/lib/resource';
import { feedbackCsv, saveCsv, type SiteFeedback, type SiteFeedbackList } from '@/lib/site-feedback';
import { S } from '@/lib/strings';
import { toast } from '@/lib/toast';

const F = S.student.siteFeedback;
const typeLabel = (type?: string) => F.types[type ?? 'other'] ?? F.types.other;
const contextText = (c: SiteFeedback['context']) => (c ? [c.path && F.page(c.path), c.viewport?.replace('x', '×'), c.lang, c.kit && `kit ${c.kit}`].filter(Boolean).join(' · ') : '');

export function SiteFeedbackCard() {
  const res = useResource((signal) => api<SiteFeedbackList>('/api/student/site-feedback', { signal, role: 'student' }), [], { poll: false });
  const [busy, setBusy] = useState('');
  const toggle = async (item: SiteFeedback) => {
    setBusy(item.id);
    try {
      await api(`/api/student/site-feedback/${encodeURIComponent(item.id)}/done`, { method: 'POST', body: { done: !item.done }, role: 'student' });
      await res.reload();
    } catch (e) { toast((e as Error).message, { tone: 'danger' }); } finally { setBusy(''); }
  };
  const d = res.data ? { ...res.data, items: res.data.items ?? [] } : undefined;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{F.title}{d?.open ? ` · ${F.open(d.open)}` : ''}</CardTitle>
        {d ? <CardDescription>{d.enabled === false ? F.off : F.on}</CardDescription> : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {res.error && !d ? <ErrorState error={res.error} onRetry={res.reload} /> : !d ? <Skeleton className="h-20" /> : d.items.length ? (
          <ul className="m-0 list-none divide-y divide-border p-0">
            {d.items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-start gap-3 py-3">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <Badge tone="outline">{typeLabel(item.type)}</Badge>
                    <span className="font-medium">{item.summary}</span>
                    <Badge tone={item.done ? 'neutral' : 'warning'}>{item.done ? F.done : F.openState}</Badge>
                  </div>
                  <span className="text-xs text-muted">{[item.area, day(item.created_at)].filter(Boolean).join(' · ')}</span>
                  {item.details ? <p className="m-0 whitespace-pre-wrap text-sm">{item.details}</p> : null}
                  {item.context ? <span className="text-xs text-muted">{contextText(item.context)}</span> : null}
                </div>
                <Button size="sm" variant={item.done ? 'outline' : 'primary'} disabled={busy === item.id} onClick={() => toggle(item)}>{item.done ? F.reopen : F.markDone}</Button>
              </li>
            ))}
          </ul>
        ) : <p className="m-0 text-sm text-muted">{F.none}</p>}
        <div className="flex flex-wrap gap-2">
          {d?.items.length ? <Button size="sm" variant="outline" onClick={() => saveCsv('my-site-feedback.csv', feedbackCsv(d.items, typeLabel))}>{F.download}</Button> : null}
          <Button size="sm" variant="ghost" onClick={() => res.reload()}>{F.refresh}</Button>
        </div>
      </CardContent>
    </Card>
  );
}
