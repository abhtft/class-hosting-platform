// The client leads screen (#/leads): a business's own leads and nothing else of the portal (docs/LEADS.md, "Client access").
// The person signs in with Google (the user session); the platform decides which business they see, from their own address.
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Empty, ErrorState, Loading } from '@/components/ui/states';
import { api, download } from '@/lib/api';
import { ago, num } from '@/lib/format';
import { startGoogle, type GoogleConfig } from '@/lib/google';
import { useResource } from '@/lib/resource';
import { setQuery, useRoute } from '@/lib/router';
import { setSession, useSession } from '@/lib/session';
import { S } from '@/lib/strings';
import { clientQuery, sourceOf, whatsappLink, type ClientLead, type ClientLeads } from '@/lib/client-leads';

const L = S.clientLeads;

function SignIn() {
  const [google, setGoogle] = useState<GoogleConfig | null>(null);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    api<GoogleConfig>('/api/student/google/config')
      .then((c) => { if (alive) { if (c?.enabled) setGoogle(c); setChecked(true); } })
      .catch(() => alive && setChecked(true));
    return () => { alive = false; };
  }, []);
  return (
    <main id="main" className="mx-auto flex min-h-full max-w-sm flex-col justify-center px-4 py-12">
      <Card>
        <CardHeader><CardTitle>{L.signInTitle}</CardTitle><CardDescription>{L.signInText}</CardDescription></CardHeader>
        <CardContent className="flex flex-col gap-2">
          {!checked ? <Loading /> : google
            ? <Button variant="primary" onClick={() => startGoogle(google, 'leads').catch(() => setError(L.googleError))}>{L.signIn}</Button>
            : <p className="m-0 text-sm text-muted">{L.noGoogle}</p>}
          {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
        </CardContent>
      </Card>
    </main>
  );
}

function LeadRow({ lead, onSaved, statuses }: { lead: ClientLead; statuses: string[]; onSaved: (lead: ClientLead) => void }) {
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState(lead.notes || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const route = useRoute();
  const client = route.query.get('client') || undefined;
  const change = async (fields: { status?: string; notes?: string }) => {
    setBusy(true); setError('');
    try {
      const out = await api<{ lead: ClientLead }>(`/api/client/leads/${encodeURIComponent(lead.id)}${clientQuery({ client })}`, { method: 'POST', body: fields, role: 'user' });
      onSaved(out.lead);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const wa = whatsappLink(lead.phone);
  return (
    <li className="rounded-lg border border-border bg-surface p-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className="block truncate font-medium">{lead.name}</span>
          <span className="block text-xs text-muted">{ago(lead.created_at)} · {L.channel[lead.channel] ?? lead.channel} · {lead.slug}{lead.interest ? ` · ${lead.interest}` : ''}</span>
        </button>
        <Select aria-label={L.statusFor(lead.name)} className="w-36" value={lead.status} disabled={busy} onChange={(e) => change({ status: e.target.value })}>
          {statuses.map((s) => <option key={s} value={s}>{L.status[s] ?? s}</option>)}
        </Select>
        {lead.phone ? <a className="text-sm underline" href={`tel:${lead.phone}`}>{L.call}</a> : null}
        {wa ? <a className="text-sm underline" href={wa} target="_blank" rel="noopener noreferrer">{L.whatsapp}</a> : null}
      </div>
      {open ? (
        <div className="mt-3 grid gap-2 text-sm">
          <p className="m-0">{lead.phone || ''}{lead.phone && lead.email ? ' · ' : ''}{lead.email || ''}</p>
          <p className="m-0 text-muted">{L.from}: {sourceOf(lead)}</p>
          {lead.note ? <p className="m-0">{lead.note}</p> : null}
          <label className="flex flex-col gap-1">{L.notes}<Textarea value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} /></label>
          <div><Button size="sm" disabled={busy || notes === (lead.notes || '')} onClick={() => change({ notes })}>{L.save}</Button></div>
        </div>
      ) : null}
      {error ? <p role="alert" className="m-0 mt-2 text-sm text-danger">{error}</p> : null}
    </li>
  );
}

function Leads() {
  const route = useRoute();
  const filters = { client: route.query.get('client') || undefined, site: route.query.get('site') || undefined,
    status: route.query.get('status') || undefined, q: route.query.get('q') || undefined };
  const res = useResource((signal) => api<ClientLeads>(`/api/client/leads${clientQuery(filters)}`, { role: 'user', signal }),
    [filters.client, filters.site, filters.status, filters.q]);
  const [search, setSearch] = useState(filters.q ?? '');
  if (res.error && !res.data) return <main id="main" className="p-6"><ErrorState error={res.error} onRetry={res.reload} /></main>;
  if (!res.data) return <main id="main" className="p-6"><Loading /></main>;
  const d = res.data;
  const replace = (lead: ClientLead) => res.set((prev) => prev ? { ...prev, leads: prev.leads.map((x) => (x.id === lead.id ? { ...x, ...lead } : x)) } : prev!);
  return (
    <main id="main" className="mx-auto max-w-4xl px-4 py-6">
      <header className="mb-5 flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="m-0 text-xl font-semibold">{d.client.name}</h1>
          <p className="m-0 text-sm text-muted">{L.title} · {L.kept(d.retention_days)}</p>
        </div>
        {d.clients.length > 1 ? (
          <Select aria-label={L.business} className="w-48" value={d.client.id} onChange={(e) => setQuery({ client: e.target.value, site: undefined })}>
            {d.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        ) : null}
        {d.client.role === 'owner' ? (
          <Button size="sm" onClick={() => download(`/api/client/leads/export${clientQuery({ client: d.client.id })}`, 'user', `${d.client.id}-leads.csv`)}>{L.export}</Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={() => setSession('user', null)}>{L.signOut}</Button>
      </header>
      <section aria-label={L.title} className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[[L.today, d.today], [L.status.new, d.counts.new], [L.status.contacted, d.counts.contacted], [L.status.won, d.counts.won]].map(([label, value]) => (
          <Card key={String(label)}><CardContent className="p-3"><p className="m-0 text-xs text-muted">{label}</p><p className="m-0 text-2xl font-semibold">{num(value)}</p></CardContent></Card>
        ))}
      </section>
      <form className="mb-4 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); setQuery({ q: search || undefined }); }}>
        <Input aria-label={L.search} placeholder={L.search} className="min-w-48 flex-1" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select aria-label={L.allStatuses} className="w-40" value={filters.status ?? ''} onChange={(e) => setQuery({ status: e.target.value || undefined })}>
          <option value="">{L.allStatuses}</option>
          {d.statuses.map((s) => <option key={s} value={s}>{L.status[s] ?? s}</option>)}
        </Select>
        {d.client.sites.length > 1 ? (
          <Select aria-label={L.allSites} className="w-40" value={filters.site ?? ''} onChange={(e) => setQuery({ site: e.target.value || undefined })}>
            <option value="">{L.allSites}</option>
            {d.client.sites.map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
        ) : null}
      </form>
      {d.leads.length === 0
        ? <Empty title={filters.status || filters.q || filters.site ? L.none : L.empty} />
        : <ul className="m-0 flex list-none flex-col gap-2 p-0">{d.leads.map((lead) => <LeadRow key={lead.id} lead={lead} statuses={d.statuses} onSaved={replace} />)}</ul>}
      {d.cut ? <p className="mt-3 text-sm text-muted">{L.cut(d.leads.length)}</p> : null}
    </main>
  );
}

export function ClientLeadsApp() {
  const session = useSession('user');
  return session ? <Leads /> : <SignIn />;
}
