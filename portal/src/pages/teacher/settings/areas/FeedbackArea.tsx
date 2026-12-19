// Settings > Feedback (the classic Feedback tab, native): the counts, site feedback from every site with filters and a CSV, portal
// messages (answered in the Inbox) and the read-only feedback collected by users' apps with platform storage.
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { day } from '@/lib/format';
import { navigate } from '@/lib/router';
import { FEEDBACK_TYPES, feedbackCsv, filterFeedback, saveCsv, type SiteFeedback, type SiteFeedbackList } from '@/lib/site-feedback';
import { S } from '@/lib/strings';
import { toast } from '@/lib/toast';
import { Act, Buttons, Small, teacherCall, useOnce } from '../../projects/details/parts';
import { Area, Tiles } from './common';

const F = S.areas.feedback;
const SF = S.student.siteFeedback;
const typeLabel = (type?: string) => SF.types[type ?? 'other'] ?? SF.types.other;
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the feedback records come from the API as they are

function SiteFeedbackList({ data, reload }: { data: SiteFeedbackList; reload: () => void }) {
  const [filters, setFilters] = useState({ type: '', slug: '', state: 'open', q: '' });
  const set = (key: keyof typeof filters, value: string) => setFilters((f) => ({ ...f, [key]: value }));
  const items = data.items ?? [];
  const sites = [...new Map(items.map((i) => [i.slug ?? '', i.student_name || i.slug || ''])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const shown = filterFeedback(items, filters);
  const toggle = async (item: SiteFeedback) => {
    try {
      await teacherCall(`/api/admin/site-feedback/${encodeURIComponent(item.id)}/done`, 'POST', { done: !item.done });
      toast(item.done ? F.reopened : F.marked, { tone: 'success' });
      reload();
    } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };
  return (
    <section className="flex flex-col gap-3">
      <div><h2 className="m-0 text-sm font-semibold">{F.siteTitle(data.open)}</h2><Small>{F.siteText}</Small></div>
      <div className="flex flex-wrap items-end gap-2">
        <Select aria-label={F.show} className="w-auto" value={filters.state} onChange={(e) => set('state', e.target.value)}>{F.states.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        <Select aria-label={F.type} className="w-auto" value={filters.type} onChange={(e) => set('type', e.target.value)}>
          <option value="">{F.anyType}</option>{FEEDBACK_TYPES.map((t) => <option key={t} value={t}>{typeLabel(t)}</option>)}</Select>
        <Select aria-label={F.siteFilter} className="w-auto" value={filters.slug} onChange={(e) => set('slug', e.target.value)}>
          <option value="">{F.allSites}</option>{sites.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        <Input type="search" className="w-48" placeholder={F.search} aria-label={F.search} value={filters.q} onChange={(e) => set('q', e.target.value)} />
        <Act disabled={!shown.length} onClick={() => saveCsv(`site-feedback-${new Date().toISOString().slice(0, 10)}.csv`, feedbackCsv(shown, typeLabel))}>{F.download(shown.length)}</Act>
      </div>
      {!items.length ? <Small>{F.noSite}</Small> : !shown.length ? <Small>{F.noMatch}</Small> : (
        <Card><ul className="m-0 list-none divide-y divide-border p-0">
          {shown.map((item) => (
            <li key={item.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2 text-sm"><Badge tone="outline">{typeLabel(item.type)}</Badge><span className="font-medium">{item.summary}</span>
                  <Badge tone={item.done ? 'neutral' : 'warning'}>{item.done ? SF.done : SF.openState}</Badge></div>
                <Small>{[item.student_name ? `${item.student_name} (${item.slug})` : item.slug, item.area, day(item.created_at)].filter(Boolean).join(' · ')}</Small>
                {item.details ? <p className="m-0 whitespace-pre-wrap text-sm">{item.details}</p> : null}
              </div>
              <Buttons>
                {item.token_id ? <Act onClick={() => navigate(`/admin/projects/${item.token_id}`)}>{S.areas.openProject}</Act> : null}
                <Act onClick={() => toggle(item)}>{item.done ? SF.reopen : SF.markDone}</Act>
              </Buttons>
            </li>
          ))}
        </ul></Card>
      )}
    </section>
  );
}

export function FeedbackArea() {
  const res = useOnce(async () => {
    const [portal, site] = await Promise.all([teacherCall<Any>('/api/admin/feedback'), teacherCall<SiteFeedbackList>('/api/admin/site-feedback').catch(() => ({ open: 0, items: [] }))]);
    return { portal, site };
  }, []);
  return (
    <Area data={res.data} failed={res.error || undefined}>
      {({ portal, site }) => {
        const portalItems = (portal.portal ?? []) as Any[];
        const apps = (portal.apps ?? []) as Any[];
        const appTotal = apps.reduce((sum, a) => sum + (a.count || 0), 0);
        return (
          <div className="flex flex-col gap-6">
            <Tiles items={[[F.portal, String(portal.open || 0), F.portalSub(portalItems.length)], [F.site, String(site.open || 0), F.siteSub], [F.apps, String(apps.length), F.appsSub(appTotal)]]} />
            <SiteFeedbackList data={site} reload={res.reload} />
            <section className="flex flex-col gap-2">
              <h2 className="m-0 text-sm font-semibold">{F.portalTitle}</h2>
              <Buttons><Small>{F.portalText}</Small><Act onClick={() => navigate('/admin/inbox', { kind: 'feedback' })}>{F.openInbox}</Act></Buttons>
            </section>
            <section className="flex flex-col gap-2">
              <h2 className="m-0 text-sm font-semibold">{F.appTitle}</h2><Small>{F.appText}</Small>
              {!apps.length ? <Small>{F.noApps}</Small> : apps.map((app) => (
                <Card key={app.token_id} className="flex flex-col gap-2 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div><strong>{app.student_name || app.slug}</strong><Small>{F.appLine(app.slug, app.count)}</Small></div>
                    <Act onClick={() => navigate(`/admin/projects/${app.token_id}`)}>{S.areas.openProject}</Act>
                  </div>
                  {(app.messages as Any[]).map((m, i) => (
                    <div key={i} className="border-t border-border pt-2">
                      <Small>{`${m.created_at ? day(m.created_at) : F.unknown}${m.visitor ? F.visitor(m.visitor) : ''}`}</Small>
                      <p className="m-0 whitespace-pre-wrap text-sm">{m.message}</p>
                    </div>
                  ))}
                </Card>
              ))}
            </section>
          </div>
        );
      }}
    </Area>
  );
}
