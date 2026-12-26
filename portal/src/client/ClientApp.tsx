// The client app: a business's own leads and nothing else (docs/LEADS.md, "The client app"). It looks like the portal's Leads screen and
// shares its charts, board and table; its data comes only from /api/client/*, which the server limits to the signed-in person's business.
import { Bot as BotIcon, Download, Globe, House, LogOut, Plus, RefreshCw, Search, SlidersHorizontal, Users } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { LeadGraphs, LeadKpis, LeadTaps } from '@/components/leads/LeadSummary';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { LEAD_WORDS } from '@/lib/lead-words';
import { trend, type Lead, type Status } from '@/lib/lead-model';
import { useWide } from '@/lib/use-wide';
import { LeadsBoard } from '@/pages/teacher/leads/LeadsBoard';
import { LeadsTable } from '@/pages/teacher/leads/LeadsTable';
import { call, isRefusal, leave, restoreOnce, startGoogle, whenRefused, whenSignedOut } from './api';
import { BotChat, type Bot } from './BotChat';
import { NavBar, type NavItem } from './Nav';
import { LinkCards, Websites } from './Extras';
import { CHANNEL, LEVEL, LEVELS, sourceName, type ClientLead, type ListData } from './data';
import { AddLead, Team } from './dialogs';
import { Insights } from './Insights';
import { LeadDialog, LeadRow } from './parts';
import { WORDS } from './words';

const POLL_MS = 60_000;
const FIRST = 6; // follow-ups shown on Home before "Show all", so the graphs stay in reach

export function ClientApp() {
  const [state, setState] = useState<'checking' | 'out' | 'in'>('checking');
  const [error, setError] = useState('');
  useEffect(() => {
    whenSignedOut(() => setState('out'));
    restoreOnce().then((ok) => setState(ok ? 'in' : 'out')).catch((e: Error) => { setError(e.message); setState('out'); });
  }, []);
  if (state === 'checking') return null;
  if (state === 'in') return <Home />;
  return (
    <main className="mx-auto max-w-md p-4 pt-16">
      <Card className="flex flex-col gap-3 p-6">
        <h1 className="m-0 text-xl font-semibold">{WORDS.signInTitle}</h1>
        <p className="m-0 text-sm text-muted">{WORDS.signInHelp}</p>
        <Button variant="primary" onClick={() => startGoogle().catch((e: Error) => setError(e.message))}>Sign in with Google</Button>
        {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
      </Card>
    </main>
  );
}

type Who = { email: string; bots: Bot[]; leads: boolean; website: boolean };

/** What this person has: their business's leads, bots to try, or both. A person who only tries a bot sees only the chat. */
function Home() {
  const [who, setWho] = useState<Who | null>(null);
  const [error, setError] = useState('');
  const [section, setSection] = useState<Section>('home');
  const load = useCallback(() => {
    setError('');
    call<Partial<Who>>('/api/client/bots')
      .then((d) => setWho({ email: d.email ?? '', bots: d.bots ?? [], leads: d.leads === true, website: d.website === true }))
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  if (!who) {
    return (
      <p className="p-6 text-sm text-muted" role="status">{error || 'Loading…'}
        {error ? <><Button size="sm" className="ml-3" onClick={load}>Try again</Button><Button size="sm" variant="ghost" className="ml-2" onClick={leave}>Sign out</Button></> : null}
      </p>
    );
  }
  if (who.bots.length && !who.leads) return <BotChat email={who.email} bots={who.bots} />; // only a bot: the chat and nothing else
  const items: NavItem<Section>[] = [
    { key: 'home', label: WORDS.nav.home, icon: <House /> },
    { key: 'leads', label: WORDS.nav.leads, icon: <Users /> },
    ...(who.bots.length ? [{ key: 'bot' as const, label: WORDS.nav.bot, icon: <BotIcon /> }] : []),
    ...(who.website ? [{ key: 'website' as const, label: WORDS.nav.website, icon: <Globe /> }] : []),
  ];
  const nav = <NavBar items={items} current={section} onPick={setSection} />;
  if (section === 'bot') return <BotChat email={who.email} bots={who.bots} footer={nav} />;
  return <Dashboard section={section} onSection={setSection} nav={nav} />;
}

type Section = 'home' | 'leads' | 'bot' | 'website';
type Filters = { site: string; level: string; via: string; interest: string; status: string };
const NONE: Filters = { site: '', level: '', via: '', interest: '', status: '' };
type Tab = 'home' | 'all' | 'insights'; // 'home' is its own section; 'all' and 'insights' are the two screens of Leads

function Dashboard({ section, onSection, nav }: { section: 'home' | 'leads' | 'website'; onSection: (next: Section) => void; nav: ReactNode }) {
  const [client, setClient] = useState('');
  const [screen, setScreen] = useState<'all' | 'insights'>('all');
  const tab: Tab = section === 'home' ? 'home' : screen;
  const [view, setView] = useState<'board' | 'table'>('board');
  const [filters, setFilters] = useState<Filters>(NONE);
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [data, setData] = useState<ListData | null>(null);
  const [ended, setEnded] = useState('');
  const [message, setMessage] = useState('');
  const [openId, setOpenId] = useState('');
  const [dialog, setDialog] = useState<'' | 'add' | 'team'>('');
  const [version, setVersion] = useState(0);
  const asked = useRef(0);
  const loaded = useRef(0); // how many leads are on screen, so a refresh keeps the pages already asked for
  const [updated, setUpdated] = useState<Date | null>(null);
  const [every, setEvery] = useState(false);
  const kept = useRef<ClientLead | undefined>(undefined);
  const big = useWide();

  useEffect(() => { const t = setTimeout(() => setQ(search.trim()), 300); return () => clearTimeout(t); }, [search]);

  const query = useCallback((offset = 0) => {
    // Insights uses only the chosen project; the list filters apply to the two lists
    const used = tab === 'insights' ? { site: filters.site } : { ...filters, q };
    return new URLSearchParams(Object.entries({ client, ...used, view: tab === 'home' ? 'today' : '', offset: offset ? String(offset) : '' }).filter(([, v]) => v) as [string, string][]).toString();
  }, [client, filters, q, tab]);

  const load = useCallback(async (offset = 0) => {
    const mine = ++asked.current;
    try {
      let next = await call<ListData>(`/api/client/leads?${query(offset)}`);
      // a refresh asks again for every page that is on screen
      while (!offset && next.cut && next.leads.length < loaded.current) {
        const more = await call<ListData>(`/api/client/leads?${query(next.leads.length)}`);
        if (!more.leads.length) break;
        next = { ...more, leads: [...next.leads, ...more.leads] };
      }
      if (mine !== asked.current) return; // an older answer than the one on screen
      setData((old) => (offset && old ? { ...next, leads: [...old.leads, ...next.leads] } : next));
      setUpdated(new Date());
    } catch (e) {
      if (mine !== asked.current) return;
      if (isRefusal(e)) {
        // removed from the business: nothing that was on screen stays
        kept.current = undefined;
        setData(null); setOpenId(''); setDialog(''); setEnded((e as Error).message);
      } else setMessage((e as Error).message);
    }
  }, [query]);
  useEffect(() => { whenRefused(() => { load(); }); return () => whenRefused(() => {}); }, [load]);
  useEffect(() => { loaded.current = 0; load(); }, [load]);
  useEffect(() => { loaded.current = data?.leads.length ?? 0; }, [data]);
  // The same freshness as the portal: every minute while the tab is visible, and on coming back to it
  useEffect(() => {
    const again = () => { if (!document.hidden) load(); };
    const timer = setInterval(again, POLL_MS);
    document.addEventListener('visibilitychange', again);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', again); };
  }, [load]);

  const change = useCallback(async (id: string, fields: Record<string, unknown>) => {
    try {
      const { lead: saved } = await call<{ lead: ClientLead }>(`/api/client/leads/${encodeURIComponent(id)}?client=${encodeURIComponent(data?.client.id ?? '')}`, fields);
      setMessage('Saved.');
      // the open panel and the list show the saved values at once, before the list is read again
      const now = (l: ClientLead) => (l.id === id ? { ...l, ...saved, todo: l.todo } : l);
      if (kept.current?.id === id) kept.current = now(kept.current);
      setData((old) => (old ? { ...old, leads: old.leads.map(now) } : old));
      await load();
      setVersion((v) => v + 1);
      return true;
    } catch (e) {
      setMessage((e as Error).message);
      return false;
    }
  }, [data?.client.id, load]);

  const siteName = useCallback((slug: string) => data?.client.site_info.find((s) => s.slug === slug)?.name ?? slug, [data]);
  const siteLabel = useCallback((l: Lead) => siteName(l.slug), [siteName]);
  const sourceLabel = useCallback((l: Lead) => sourceName(l as ClientLead), []);

  if (ended) {
    return (
      <div className="mx-auto max-w-md p-4 pt-16">
        <Card className="flex flex-col gap-3 p-6" role="alert">
          <h1 className="m-0 text-xl font-semibold">{WORDS.accessEnded}</h1>
          <p className="m-0 text-sm text-muted">{ended}</p>
          <Button onClick={leave}>Sign out</Button>
        </Card>
      </div>
    );
  }
  if (!data) return <p className="p-6 text-sm text-muted" role="status">{message || 'Loading…'}{message ? <Button size="sm" className="ml-3" onClick={leave}>Sign out</Button> : null}</p>;

  const { counts, overview, todo } = data;
  const closed = (counts.won ?? 0) + (counts.lost ?? 0);
  const interests = [...new Set(data.client.site_info.flatMap((s) => s.interests))];
  const active = Object.values(filters).filter(Boolean).length;
  const set = (key: keyof Filters) => (e: { target: { value: string } }) => setFilters((f) => ({ ...f, [key]: e.target.value }));
  // The open lead stays open when a change or a refresh takes it off the list on screen
  const found = data.leads.find((l) => l.id === openId);
  if (found) kept.current = found;
  const lead = openId ? found ?? (kept.current?.id === openId ? kept.current : undefined) : undefined;

  async function exportCsv() {
    try {
      const d = await call<{ csv: string; rows: number }>(`/api/client/leads/export?${query()}`);
      const url = URL.createObjectURL(new Blob(['\uFEFF', d.csv], { type: 'text/csv;charset=utf-8' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: `${data!.client.id}-leads.csv` });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage(`${d.rows} leads exported. The file holds names and phone numbers: keep it safe.`);
    } catch (e) {
      setMessage((e as Error).message);
    }
  }

  const select = (key: keyof Filters, label: string, all: string, options: [string, string][]) => (
    <Select aria-label={label} value={filters[key]} onChange={set(key)}>
      <option value="">{all}</option>
      {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
    </Select>
  );
  const rows = (
    <ul className="m-0 grid list-none gap-2 p-0 lg:grid-cols-2 xl:grid-cols-3">
      {(tab === 'home' && !every ? data.leads.slice(0, FIRST) : data.leads).map((l) => <LeadRow key={l.id} lead={l} site={siteName(l.slug)} onOpen={() => setOpenId(l.id)} />)}
    </ul>
  );
  const empty = <Card className="p-6 text-center text-sm text-muted">{tab === 'home' ? 'Nothing waiting. See Leads for the rest.' : active || q ? 'No leads match.' : 'No leads yet.'}</Card>;

  return (
    <div className="mx-auto max-w-7xl px-3 pb-24 sm:px-6">
      <header className="flex flex-wrap items-center gap-2 py-3">
        <h1 className="m-0 min-w-0 flex-1 truncate text-lg font-semibold">{data.client.name || 'Your leads'}</h1>
        {updated ? <span className="text-xs text-muted">Updated {updated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span> : null}
        {data.clients.length > 1 ? (
          <Select aria-label="Business" className="w-auto" value={data.client.id}
            onChange={(e) => { setClient(e.target.value); setFilters(NONE); setSearch(''); setData(null); }}>
            {data.clients.map((c) => <option key={c.id} value={c.id}>{c.name || c.id}</option>)}
          </Select>
        ) : null}
        {data.client.role === 'owner' ? <Button size="sm" variant="outline" onClick={() => setDialog('team')}><Users />Team</Button> : null}
        <Button size="sm" variant="ghost" aria-label="Sign out" onClick={leave}><LogOut /></Button>
      </header>

      {section === 'website' ? <Websites key={data.client.id} client={data.client.id} sites={data.client.site_info} /> : (<>
      <LeadKpis total={overview.total} totalSub={`${data.client.sites.length} project${data.client.sites.length === 1 ? '' : 's'}`}
        fresh={counts.new ?? 0} week={overview.week} weekBefore={overview.week_before} won={counts.won ?? 0} closed={closed} />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        {tab !== 'home' ? (
          <Segmented label="Screen" value={screen} onChange={(v) => { setScreen(v === 'insights' ? 'insights' : 'all'); setMessage(''); }}
            options={[{ value: 'all', label: WORDS.allLeads }, { value: 'insights', label: 'Insights' }]} />
        ) : null}
        <span className="flex-1" />
        <Button size="sm" variant="primary" onClick={() => setDialog('add')}><Plus />Add lead</Button>
        {tab !== 'insights' ? (
          <Button size="sm" variant="outline" aria-expanded={showFilters} onClick={() => setShowFilters((v) => !v)}><SlidersHorizontal />{active ? `Filter (${active})` : 'Filter'}</Button>
        ) : null}
        <Button size="sm" variant="ghost" aria-label="Refresh" onClick={() => { load(); setVersion((v) => v + 1); }}><RefreshCw /></Button>
      </div>

      {tab === 'insights' && data.client.sites.length > 1 ? (
        <div className="mb-3">{select('site', 'Project', 'Every project', data.client.site_info.map((s) => [s.slug, s.name]))}</div>
      ) : null}
      {showFilters && tab !== 'insights' ? (
        <div className="mb-3 grid gap-2 rounded-lg border border-border bg-surface p-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="relative sm:col-span-3 lg:col-span-6">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <Input type="search" className="pl-8" maxLength={80} placeholder="Search name or number" aria-label="Search name or number" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          {select('level', 'Level', 'Every level', LEVELS.map((v) => [v, `${LEVEL[v]} (${data.levels[v] ?? 0})`]))}
          {select('via', 'Source', 'Every source', Object.keys(data.channels).map((v) => [v, CHANNEL[v] || v]))}
          {interests.length ? select('interest', 'Interest', 'Every interest', interests.map((v) => [v, v])) : null}
          {select('status', 'Status', 'Every status', data.statuses.map((v) => [v, `${LEAD_WORDS.statuses[v] ?? v} (${counts[v] ?? 0})`]))}
          {data.client.sites.length > 1 ? select('site', 'Project', 'Every project', data.client.site_info.map((s) => [s.slug, s.name])) : null}
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => { setFilters(NONE); setSearch(''); }}>Clear</Button>
            {data.client.role === 'owner' ? <Button size="sm" variant="outline" onClick={exportCsv}><Download />CSV</Button> : null}
          </div>
        </div>
      ) : null}
      <p role="status" className="m-0 mb-2 text-sm text-muted empty:hidden">{message}</p>

      {tab === 'home' ? (
        <div className="flex flex-col gap-3">
          <LinkCards links={data.client.links ?? []} />
          <section aria-labelledby="follow-up" className="flex flex-col gap-2">
            <h2 id="follow-up" className="m-0 text-base font-semibold">{WORDS.followUp}</h2>
            <p className="m-0 text-sm">{todo.missed ? <><b>{todo.missed}</b> missed {todo.missed === 1 ? 'call' : 'calls'} · </> : null}<b>{todo.hot}</b> hot to call · <b>{todo.reply}</b> need a reply · <b>{todo.overdue}</b> waiting over 2 days · <b>{todo.new}</b> other new</p>
            {data.leads.length ? rows : empty}
            {!every && data.leads.length > FIRST ? <Button size="sm" variant="outline" className="self-center" onClick={() => setEvery(true)}>Show all {data.total}</Button> : null}
          </section>
          <LeadTaps taps={data.taps} />
          <LeadGraphs counts={counts} points={trend(overview.created.map((created_at) => ({ created_at })))} channels={data.channels}
            onStatus={(status) => { setFilters((f) => ({ ...f, status })); setShowFilters(true); setScreen('all'); onSection('leads'); }} />
        </div>
      ) : null}
      {tab === 'all' ? (
        <>
          {big ? (
            <div className="mb-3">
              <Segmented label={LEAD_WORDS.views.label} value={view} onChange={(v) => setView(v === 'table' ? 'table' : 'board')}
                options={[{ value: 'board', label: LEAD_WORDS.views.board }, { value: 'table', label: LEAD_WORDS.views.table }]} />
            </div>
          ) : null}
          {!data.leads.length ? empty : !big ? rows : view === 'board' ? (
            <LeadsBoard leads={data.leads} onOpen={setOpenId} onMove={(id, status: Status) => { change(id, { status }); }} siteLabel={siteLabel} sourceLabel={sourceLabel} />
          ) : (
            <LeadsTable siteHeader="Project" leads={data.leads} onOpen={setOpenId} siteLabel={siteLabel} sourceLabel={sourceLabel} />
          )}
        </>
      ) : null}
      {tab === 'insights' ? <Insights data={data} site={filters.site} siteName={siteName} version={version} /> : null}

      {tab === 'all' || (tab === 'home' && every) ? (
        <div className="mt-3 flex flex-col items-center gap-2 text-xs text-muted">
          {data.cut ? <Button size="sm" variant="outline" onClick={() => load(data.leads.length)}>Show more</Button> : null}
          <p className="m-0">Showing {data.leads.length} of {data.total}. Leads are kept {data.retention_days} days after the last message.</p>
        </div>
      ) : null}

      </>)}

      <div className="fixed inset-x-0 bottom-0 z-10">{nav}</div>

      <LeadDialog lead={lead} site={lead ? siteName(lead.slug) : ''} statuses={data.statuses} message={message} onChange={change} onClose={() => { setOpenId(''); setMessage(''); }} />
      <AddLead open={dialog === 'add'} client={data.client} onClose={() => setDialog('')} onAdded={(text) => { setMessage(text); load(); setVersion((v) => v + 1); }} />
      <Team open={dialog === 'team'} client={data.client} onClose={() => setDialog('')} />
    </div>
  );
}
