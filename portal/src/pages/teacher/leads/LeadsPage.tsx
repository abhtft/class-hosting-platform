// The Leads screen (decision 6): numbers on top, then the funnel, the daily trend and the sources, then every lead as a board or a table.
// Filters live in the address (#/admin/leads?view=table&site=alice&status=new&q=…) so a view can be bookmarked; a lead opens at
// #/admin/leads/<id>.
import type { RowSelectionState } from '@tanstack/react-table';
import { Download, MoreHorizontal, Search, Tag, Trash2, Users, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BarList, Funnel } from '@/components/charts/Bars';
import { ChartCard, Kpi } from '@/components/charts/ChartCard';
import { TrendChart } from '@/components/charts/TrendChart';
import { PageHeader } from '@/components/shell/AppShell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/components/ui/dropdown';
import { Input, Select } from '@/components/ui/input';
import { Empty, ErrorState, Skeleton } from '@/components/ui/states';
import { Segmented } from '@/components/ui/segmented';
import { api } from '@/lib/api';
import { useCommands } from '@/lib/commands';
import { collectExport, saveCsv } from '@/lib/exports';
import { ago, day, num, pct } from '@/lib/format';
import { useTeacher } from '@/lib/teacher-data';
import { STATUSES, funnel, loadExactSummary, loadLeads, matches, sourceRows, summary, trend, type LeadsData, type Status } from '@/lib/leads';
import { useResource } from '@/lib/resource';
import { navigate, setQuery, useRoute } from '@/lib/router';
import { S } from '@/lib/strings';
import { toast } from '@/lib/toast';
import { addTag, remove, saveNotes, setStatus } from './actions';
import { ClientsDialog } from './ClientsDialog';
import { ForgetDialog, NoticeDialog, TagDialog } from './dialogs';
import { LeadDrawer } from './LeadDrawer';
import { LeadsBoard } from './LeadsBoard';
import { LeadsTable } from './LeadsTable';

const L = S.leads;

async function exportAll(slug: string, status: string, q: string) {
  try {
    const qs = new URLSearchParams(Object.entries({ slug, status, q }).filter(([, v]) => v)).toString();
    const { csv, rows } = await api<{ csv: string; rows: number }>(`/api/admin/leads/export${qs ? `?${qs}` : ''}`, { role: 'teacher' });
    if (!rows) { toast(L.toast.nothing); return; }
    saveCsv('leads', csv);
    toast(L.toast.exported(rows), { ms: 6000 });
  } catch (e) {
    toast((e as Error).message, { tone: 'danger' });
  }
}

async function exportPages(name: string, params: Record<string, string>, personal: boolean) {
  try {
    const { csv, rows } = await collectExport(name, params, (n, total) => toast(L.toast.collecting(n, total), { ms: 1500 }));
    if (!rows) { toast(L.toast.nothing); return; }
    saveCsv(name, csv);
    toast(personal ? L.toast.exported(rows) : L.toast.sitesExported(rows), { ms: 6000 });
  } catch (e) {
    toast((e as Error).message, { tone: 'danger' });
  }
}

function Overview({ data, slug, onStatus }: { data: LeadsData; slug: string; onStatus: (s: string) => void }) {
  // When the list was cut at its cap, ask the server for exact counts (only some platforms have them; null means count the list)
  const exact = useResource((signal) => (data.cut ? loadExactSummary(slug, signal) : Promise.resolve(null)), [slug, data.cut], { poll: false }).data;
  const sum = summary(data);
  const steps = funnel(data.leads, exact?.statuses);
  const points = exact ? exact.days : trend(data.leads);
  const sources = sourceRows(exact?.sources ?? data.sources);
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label={L.kpi.total} value={num(sum.total)} sub={L.kpi.collecting(sum.collecting)} />
        <Kpi label={L.kpi.new} value={num(sum.new)} sub={L.kpi.newSub} tone={sum.new ? 'warn' : undefined} />
        <Kpi label={L.kpi.week} value={num(sum.week)} sub={L.kpi.weekSub(sum.lastWeek)} />
        <Kpi label={L.kpi.winRate} value={pct(sum.wonShown, sum.closed)} sub={L.kpi.winSub(sum.wonShown, sum.closed)} tone={sum.wonShown ? 'good' : undefined} />
      </div>
      <div className="mb-6 grid gap-3 lg:grid-cols-3">
        <ChartCard interactive title={L.funnel.title} description={L.funnel.description}
          rows={steps.map((s) => ({ label: L.statuses[s.status], value: `${s.count} (${Math.round(s.share * 100)}%)` }))}>
          <Funnel onPick={onStatus} steps={steps.map((s) => ({ key: s.status, label: L.statuses[s.status], count: s.count, share: s.share, display: `${Math.round(s.share * 100)}%` }))} />
        </ChartCard>
        <ChartCard title={L.trend.title} description={L.trend.description} rows={points.filter((p) => p.count).map((p) => ({ label: p.day, value: String(p.count) }))}
          footer={data.cut && !exact ? L.trend.partial(data.leads.length) : undefined}>
          <TrendChart points={points} />
        </ChartCard>
        <ChartCard title={L.sources.title} description={L.sources.description} rows={sources.map((s) => ({ label: s.name, value: String(s.count) }))}>
          {sources.length ? <BarList bars={sources.map((s) => ({ key: s.name, label: s.name, value: s.count, display: num(s.count) }))} /> : <p className="m-0 text-sm text-muted">{L.sources.none}</p>}
        </ChartCard>
      </div>
    </>
  );
}

function Sites({ data, onSite }: { data: LeadsData; onSite: (slug: string) => void }) {
  const T = L.sites;
  if (!data.sites.length) return null;
  return (
    <Card className="mt-6">
      <CardHeader><CardTitle>{T.title}</CardTitle><CardDescription>{T.description}</CardDescription></CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead className="text-left text-xs text-muted">
            <tr>{[T.site, T.card, T.total, T.new, T.week, T.won, T.last].map((h) => <th key={h} scope="col" className="px-2 py-1.5 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody>
            {data.sites.map((s) => (
              <tr key={s.slug} className="border-t border-border">
                <td className="px-2 py-1.5"><button type="button" className="cursor-pointer font-medium hover:underline" onClick={() => onSite(s.slug)}>{s.slug}</button></td>
                <td className="px-2 py-1.5">{s.enabled ? T.on : <span className="text-muted">{T.off}</span>}</td>
                <td className="px-2 py-1.5 tabular-nums">{num(s.total)}</td>
                <td className="px-2 py-1.5 tabular-nums">{num(s.new)}</td>
                <td className="px-2 py-1.5 tabular-nums">{num(s.week)}</td>
                <td className="px-2 py-1.5 tabular-nums">{num(s.won)}</td>
                <td className="px-2 py-1.5 text-muted">{s.last_at ? ago(s.last_at) : T.never}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

export function LeadsPage() {
  const route = useRoute();
  const view = route.query.get('view') === 'table' ? 'table' : 'board';
  const slug = route.query.get('site') ?? '';
  const status = route.query.get('status') ?? '';
  const q = route.query.get('q') ?? '';
  const openId = route.parts[2];
  const clientsOpen = route.query.get('clients') === '1';
  const platformOwner = useTeacher().data?.staff.role === 'owner';
  const res = useResource((signal) => loadLeads({ slug, status: view === 'table' ? status : '' }, signal), [slug, status, view]);
  const [search, setSearch] = useState(q);
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [dialog, setDialog] = useState<'' | 'forget' | 'notice' | 'tag'>('');
  useEffect(() => setSearch(q), [q]);
  useEffect(() => { const t = setTimeout(() => { if (search !== q) setQuery({ q: search || undefined }); }, 250); return () => clearTimeout(t); }, [search, q]);
  useEffect(() => setSelection({}), [slug, status, view]);

  const data = res.data;
  const shown = useMemo(() => (data?.leads ?? []).filter((l) => matches(l, q) && (view === 'board' || !status || l.status === status)), [data, q, status, view]);
  const selected = Object.keys(selection).filter((id) => selection[id] && shown.some((l) => l.id === id));
  const query = Object.fromEntries(route.query.entries());
  const open = useCallback((id: string) => navigate(`/admin/leads/${id}`, query), [query]);
  const close = () => navigate('/admin/leads', query);
  const lead = openId ? data?.leads.find((l) => l.id === openId) : undefined;

  useCommands('leads', [
    { id: 'leads:board', group: 'actions', label: `${L.title}: ${L.views.board}`, run: () => navigate('/admin/leads', { ...query, view: undefined }) },
    { id: 'leads:table', group: 'actions', label: `${L.title}: ${L.views.table}`, run: () => navigate('/admin/leads', { ...query, view: 'table' }) },
    { id: 'leads:clients', group: 'actions', label: `${L.title}: ${L.clients.title}`, run: () => setQuery({ clients: '1' }) },
    { id: 'leads:export', group: 'actions', label: `${L.title}: ${L.actions.export}`, run: () => exportAll(slug, status, q) },
  ], [slug, status, q, route.query.toString()]);

  const actions = data?.available ? (
    <>
      <Button size="sm" variant="outline" onClick={() => setQuery({ clients: '1' })}><Users />{L.clients.button}</Button>
      <Button size="sm" onClick={() => exportAll(slug, view === 'table' ? status : '', q)}><Download />{L.actions.export}</Button>
      <Menu>
        <MenuTrigger asChild><Button size="sm" variant="ghost" aria-label={L.actions.more}><MoreHorizontal /></Button></MenuTrigger>
        <MenuContent>
          <MenuItem onSelect={() => exportPages('leads-short', { slug, status, q }, true)}>{L.actions.short}</MenuItem>
          <MenuItem onSelect={() => exportPages('leads-sites', {}, false)}>{L.actions.perSite}</MenuItem>
          <MenuSeparator />
          <MenuItem onSelect={() => setDialog('notice')}>{L.actions.notice}</MenuItem>
          <MenuItem className="text-danger" onSelect={() => setDialog('forget')}>{L.actions.forget}</MenuItem>
        </MenuContent>
      </Menu>
    </>
  ) : null;

  let body;
  if (res.error && !data) body = <ErrorState error={res.error} onRetry={res.reload} />;
  else if (!data) body = (
    <div className="grid gap-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24" />)}</div>
      <div className="grid gap-3 lg:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-56" />)}</div>
      <Skeleton className="h-72" />
    </div>
  );
  else if (!data.available) body = <Card><Empty icon={<Users />} title={L.unavailable.title}>{L.unavailable.text}</Empty></Card>;
  else {
    const who = data.class?.institute ? L.notice.siteAnd(data.class.institute) : L.notice.theSite;
    const filtered = !!(slug || q || (view === 'table' && status));
    body = (
      <>
        <Overview data={data} slug={slug} onStatus={(s) => setQuery({ view: 'table', status: s })} />

        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Segmented label={L.views.label} value={view} onChange={(v) => setQuery({ view: v === 'table' ? 'table' : undefined })}
            options={[{ value: 'board', label: L.views.board }, { value: 'table', label: L.views.table }]} />
          <Select aria-label={L.filters.site} className="w-auto" value={slug} onChange={(e) => setQuery({ site: e.target.value || undefined })}>
            <option value="">{L.filters.allSites}</option>
            {data.sites.map((s) => <option key={s.slug} value={s.slug}>{`${s.slug} (${s.total})`}</option>)}
          </Select>
          {view === 'table' ? (
            <Select aria-label={L.filters.status} className="w-auto" value={status} onChange={(e) => setQuery({ status: e.target.value || undefined })}>
              <option value="">{L.filters.anyStatus}</option>
              {STATUSES.map((s) => <option key={s} value={s}>{L.statuses[s]}</option>)}
            </Select>
          ) : null}
          <div className="relative min-w-48 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <Input type="search" className="pl-8" placeholder={L.filters.search} aria-label={L.filters.search} value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          {filtered ? <Button size="sm" variant="ghost" onClick={() => setQuery({ site: undefined, status: undefined, q: undefined })}><X />{L.filters.clear}</Button> : null}
        </div>

        {view === 'table' && selected.length ? (
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-soft px-3 py-2 text-sm" role="region" aria-label={L.bulk.selected(selected.length)}>
            <span className="font-medium">{L.bulk.selected(selected.length)}</span>
            <Menu>
              <MenuTrigger asChild><Button size="sm">{L.bulk.setStatus}</Button></MenuTrigger>
              <MenuContent align="start">
                <MenuLabel>{L.bulk.setStatus}</MenuLabel>
                {STATUSES.map((s) => <MenuItem key={s} onSelect={() => { setStatus(res, selected, s); setSelection({}); }}>{L.statuses[s]}</MenuItem>)}
              </MenuContent>
            </Menu>
            <Button size="sm" onClick={() => setDialog('tag')}><Tag />{L.bulk.addTag}</Button>
            {platformOwner ? <Button size="sm" variant="ghost" className="text-danger" onClick={() => remove(res, selected, () => setSelection({}))}><Trash2 />{L.bulk.delete}</Button> : null}
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSelection({})}>{L.bulk.clear}</Button>
          </div>
        ) : null}

        {!data.leads.length && !filtered ? (
          <Card><Empty icon={<Users />} title={L.empty.title}>{L.empty.text}</Empty></Card>
        ) : !shown.length ? (
          <Card><Empty title={L.empty.filtered} action={<Button size="sm" onClick={() => setQuery({ site: undefined, status: undefined, q: undefined })}>{L.filters.clear}</Button>} /></Card>
        ) : view === 'board' ? (
          <LeadsBoard leads={shown} onOpen={open} onMove={(id, s: Status) => setStatus(res, [id], s)} />
        ) : (
          <LeadsTable leads={shown} selection={selection} onSelection={setSelection} onOpen={open} />
        )}
        {data.cut ? <p className="m-0 mt-2 text-xs text-muted">{L.cut(data.leads.length, data.total)}</p> : null}

        <Sites data={data} onSite={(s) => setQuery({ site: s })} />

        <p className="m-0 mt-4 text-xs text-muted">{L.notice.summary(who, !!data.class?.marketing, data.retention_days)}</p>

        {(data.removed ?? []).length ? (
          <Card className="mt-4">
            <CardHeader><CardTitle>{L.removed.title}</CardTitle></CardHeader>
            <CardContent>
              <ul className="m-0 list-none p-0 text-sm">
                {data.removed!.slice(0, 20).map((r) => <li key={`${r.slug}-${r.at}`} className="py-1"><span className="text-muted">{day(r.at)} · {r.slug}</span> · {L.removed.row(r.count)}</li>)}
              </ul>
            </CardContent>
          </Card>
        ) : null}

        <LeadDrawer
          lead={lead} open={!!openId} onClose={close}
          onStatus={(s) => lead && setStatus(res, [lead.id], s)}
          onDelete={platformOwner ? () => lead && remove(res, [lead.id], close) : undefined}
          onSave={(tags, notes) => (lead ? saveNotes(res, lead.id, tags, notes) : Promise.resolve())}
        />
        <TagDialog open={dialog === 'tag'} onOpenChange={(v) => setDialog(v ? 'tag' : '')} count={selected.length} onTag={(t) => { addTag(res, selected, t); setSelection({}); }} />
        <ForgetDialog open={dialog === 'forget'} onOpenChange={(v) => setDialog(v ? 'forget' : '')} onDone={res.reload} />
        <NoticeDialog open={dialog === 'notice'} onOpenChange={(v) => setDialog(v ? 'notice' : '')} current={data.class} onDone={res.reload} />
        <ClientsDialog open={clientsOpen} onOpenChange={(v) => setQuery({ clients: v ? '1' : undefined })} sites={data.sites} />
      </>
    );
  }

  return (
    <>
      <PageHeader title={L.title} description={L.description} actions={actions} />
      {body}
    </>
  );
}
