// My projects: a user's Google home, native in the new portal (retiring the classic portal, phase 2). The projects shared with their Google
// account (open one, show or renew its token), requests still waiting, shared team files, the form to ask for a new project and earlier
// answers. The same calls as the classic page (web/google.js).
import { activity } from '@web/cards.js';
import { ExternalLink, FolderOpen } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { PageHeader } from '@/components/shell/AppShell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogClose, DialogContent } from '@/components/ui/dialog';
import { Input, Label, Select } from '@/components/ui/input';
import { ErrorState, Loading } from '@/components/ui/states';
import {
  askForProject, askToJoin, checkPlayground, DAYS, disconnectGithub, loadGithub, loadHome, makePlayground, playgroundPlan, refreshPlayground,
  startGithub, type GitHub, newSiteToken, openSite, requestBody, requestFeatures, siteToken, splitRequests,
  withdrawRequest, type FeatureKey, type Home, type HomeRequest, type HomeSite, type TeamFile,
} from '@/lib/google-home';
import { day } from '@/lib/format';
import { navigate } from '@/lib/router';
import { useResource } from '@/lib/resource';
import { setSession } from '@/lib/session';
import { S, VERBS } from '@/lib/strings';
import { toast } from '@/lib/toast';
import { ReleaseSection } from '@/components/project/ReleaseSection';
import { StateBadge, lifeLine } from '../teacher/projects/parts';
import { StartPanel } from './StartPanel';

const H = S.student.home;
const MASK = 'mdp_' + '•'.repeat(24);
const fail = (e: unknown) => toast((e as Error).message || S.errors.generic, { tone: 'danger' });

function TokenRow({ site }: { site: HomeSite }) {
  const [secret, setSecret] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const load = async (): Promise<string> => {
    if (secret) return secret;
    const t = await siteToken(site.id); // fetched only when asked for, and kept hidden until then
    setSecret(t);
    return t;
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(await load());
      toast(H.token.copied, { ms: 1800 });
    } catch (e) {
      if (secret) setShown(true); // some browsers refuse to copy after a wait: show it, so it can be selected by hand
      else fail(e);
    }
  };
  const renew = async () => {
    setConfirm(false);
    try {
      setSecret(await newSiteToken(site.id));
      setShown(true);
      toast(H.token.renewed, { tone: 'success' });
    } catch (e) { fail(e); }
  };
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3">
      <span className="text-xs text-muted">{H.token.label}</span>
      <code className="break-all rounded-md bg-surface-2 px-2 py-1 text-xs" aria-live="polite">{shown && secret ? secret : MASK}</code>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={async () => { if (shown) return setShown(false); try { await load(); setShown(true); } catch (e) { fail(e); } }}>
          {shown ? H.token.hide : H.token.show}
        </Button>
        <Button size="sm" variant="outline" onClick={copy}>{H.token.copy}</Button>
        <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>{H.token.renew}</Button>
      </div>
      <p className="m-0 text-xs text-muted">{H.token.hint}</p>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent title={H.token.renewTitle} description={H.token.renewText}>
          <div className="flex justify-end gap-2">
            <DialogClose asChild><Button variant="ghost">{VERBS.cancel}</Button></DialogClose>
            <Button variant="danger" onClick={renew}>{H.token.renew}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PlaygroundRow({ site, github, reload }: { site: HomeSite; github: GitHub; reload: () => Promise<void> }) {
  const G = H.playground;
  const [busy, setBusy] = useState(false);
  const plan = playgroundPlan(site.playground, github);
  if (plan.kind === 'none') return null;
  const run = (work: () => Promise<unknown>) => async () => {
    setBusy(true);
    try { await work(); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const make = run(async () => {
    const p = await makePlayground(site.id);
    if (p.state === 'failed') toast(p.error || G.failed, { tone: 'danger' });
    await reload();
  });
  let body;
  if (plan.kind === 'off') return <p className="m-0 border-t border-border pt-3 text-xs text-muted">{G.off}</p>;
  if (plan.kind === 'note') body = <p className="m-0 text-xs text-muted">{G.notes[plan.text]}</p>;
  else if (plan.kind === 'connect') {
    body = (<><p className="m-0 text-sm">{G.connectText}</p>
      <div><Button size="sm" variant="primary" disabled={busy} onClick={run(async () => location.assign(await startGithub()))}>{G.connect}</Button></div></>);
  } else if (plan.kind === 'creating') {
    body = (<><p className="m-0 text-sm">{G.creating}</p><div><Button size="sm" variant="outline" onClick={run(reload)}>{G.refresh}</Button></div></>);
  } else if (plan.kind === 'make' || plan.kind === 'join') {
    body = (<>{plan.error ? <p className="m-0 text-xs text-warning">{plan.error}</p> : null}
      <div><Button size="sm" variant="primary" disabled={busy} onClick={make}>{plan.kind === 'join' ? G.join : plan.retry ? G.retry : G.make}</Button></div></>);
  } else if (plan.kind === 'accept') {
    body = (<><p className="m-0 text-sm">{G.acceptText}</p>
      <div className="flex flex-wrap gap-2"><Button asChild size="sm" variant="primary"><a href={plan.url} target="_blank" rel="noopener">{G.accept}</a></Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={run(async () => { await refreshPlayground(site.id); await reload(); })}>{G.accepted}</Button></div></>);
  } else if (plan.kind === 'open') {
    const editors = (Object.keys(G.editors) as (keyof typeof G.editors)[]).filter((k) => plan.editors[k]);
    body = (<>
      <div className="flex flex-wrap gap-2">
        {editors.map((k, i) => <Button key={k} asChild size="sm" variant={i === 0 ? 'primary' : 'outline'}><a href={plan.editors[k]} target="_blank" rel="noopener">{G.editors[k]}</a></Button>)}
        <Button asChild size="sm" variant="outline"><a href={plan.url} target="_blank" rel="noopener">{G.repo}</a></Button>
      </div>
      <p className="m-0 text-xs text-muted">{G.help(plan.repo, plan.login)}</p>
      {plan.editors.claude ? <p className="m-0 text-xs text-muted">{G.claudeHelp(plan.repo, plan.repo.split('/')[0])}</p> : null}
      <p className="m-0 text-xs text-muted">{G.mergeHelp}</p>
      <div><Button size="sm" variant="outline" disabled={busy} onClick={run(async () => { const p = await checkPlayground(site.id); toast(p.message || G.checked); await reload(); })}>{G.check}</Button></div>
    </>);
  }
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3">
      <p className="m-0 text-xs text-muted">{G.head}</p>
      {body}
      {github.login ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span>{G.account(github.login)}</span>
          <Button size="sm" variant="ghost" disabled={busy} onClick={run(async () => { await disconnectGithub(); toast(G.disconnected); await reload(); })}>{G.other}</Button>
        </div>
      ) : null}
    </div>
  );
}

function SiteCard({ site, github, reload }: { site: HomeSite; github: GitHub; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const revoked = site.status === 'revoked';
  const open = async () => {
    setBusy(true);
    try {
      setSession('student', await openSite(site.id));
      navigate('/workspace');
    } catch (e) { fail(e); setBusy(false); }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">{site.student_name || site.slug}<StateBadge t={site} /></CardTitle>
        <CardDescription>
          <a href={site.url} target="_blank" rel="noopener" className="inline-flex items-center gap-1 text-fg">
            {site.url.replace('https://', '').replace(/\/$/, '')}<ExternalLink className="size-3" aria-hidden="true" />
          </a>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="m-0 text-sm text-muted">{lifeLine(site)}{site.people && site.people > 1 ? ` · ${H.people(site.people)}` : ''}</p>
        {revoked ? <p className="m-0 text-sm text-danger">{H.revoked}</p> : (
          <>
            <StartPanel site={site} />
            <div><Button variant="primary" onClick={open} disabled={busy}><FolderOpen />{H.open}</Button></div>
            <ReleaseSection release={site.release} base={`/api/student/google/sites/${site.id}`} role="user" who="user" onChanged={reload} />
            <TokenRow site={site} />
            <PlaygroundRow site={site} github={github} reload={reload} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

function WaitingCard({ r, reload }: { r: HomeRequest; reload: () => Promise<void> }) {
  const withdraw = async () => {
    try { await withdrawRequest(r.id); toast(H.waiting.withdrawn); await reload(); } catch (e) { fail(e); }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {r.kind === 'new_site' ? (r.requested.slug || H.waiting.newSite) : H.waiting.join(r.requested.project ?? '')}
          <Badge tone="warning">{H.states[r.state] ?? r.state}</Badge>
        </CardTitle>
        <CardDescription>{[r.kind === 'new_site' ? H.waiting.days(r.requested.days ?? 0) : null, H.waiting.asked(day(r.created_at))].filter(Boolean).join(' · ')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {r.state === 'pending' && r.error ? <p className="m-0 text-sm text-muted">{H.waiting.settingUp}</p> : null}
        {r.state === 'pending' ? <div><Button size="sm" variant="outline" onClick={withdraw}>{H.waiting.withdraw}</Button></div> : null}
      </CardContent>
    </Card>
  );
}

function TeamFiles({ files, sites, reload }: { files: TeamFile[]; sites: HomeSite[]; reload: () => Promise<void> }) {
  const [site, setSite] = useState(sites[0]?.id ?? '');
  const ask = async (f: TeamFile) => {
    try { await askToJoin(f.id, site); toast(H.team.sent); await reload(); } catch (e) { fail(e); }
  };
  const tone = { member: 'success', pending: 'warning', none: 'outline' } as const;
  return (
    <Card>
      <CardHeader><CardTitle>{H.team.title}</CardTitle><CardDescription>{H.team.text}</CardDescription></CardHeader>
      <CardContent className="flex flex-col gap-3">
        {sites.length > 1 ? (
          <Label className="max-w-xs">{H.team.which}
            <Select value={site} onChange={(e) => setSite(e.target.value)}>{sites.map((s) => <option key={s.id} value={s.id}>{s.slug}</option>)}</Select>
          </Label>
        ) : null}
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {files.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-2">
              <strong className="text-sm">{f.title}</strong>
              <Badge tone={tone[f.state] ?? 'outline'}>{H.team[f.state] ?? f.state}</Badge>
              {f.state === 'none' && !f.frozen && sites.length ? <Button size="sm" variant="outline" onClick={() => ask(f)}>{H.team.join}</Button> : null}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function AskForm({ home, github, reload }: { home: Home; github: boolean; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const full = home.sites.length >= home.limits.sites;
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const form = e.currentTarget;
    setBusy(true);
    try {
      await askForProject(requestBody({
        days: Number(f.get('days')), slug: String(f.get('slug') ?? ''), note: String(f.get('note') ?? ''),
        features: requestFeatures(github).filter((k) => f.get(`f-${k}`)) as FeatureKey[],
        runs: String(f.get('runs') ?? ''), usd: String(f.get('usd') ?? ''), mb: String(f.get('mb') ?? ''),
      }));
      toast(H.ask.sent, { tone: 'success' });
      form.reset();
      await reload();
    } catch (err) { fail(err); } finally { setBusy(false); }
  };
  return (
    <Card>
      <CardHeader><CardTitle>{H.ask.title}</CardTitle>{full ? <CardDescription>{H.ask.full(home.limits.sites)}</CardDescription> : null}</CardHeader>
      {full ? null : (
        <CardContent>
          <form className="flex flex-col gap-4" onSubmit={submit}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Label>{H.ask.days}<Select name="days" defaultValue="30">{DAYS.map((d) => <option key={d} value={d}>{H.waiting.days(d)}</option>)}</Select></Label>
              <Label>{H.ask.slug}<Input name="slug" maxLength={30} placeholder={H.ask.slugHint} autoComplete="off" /></Label>
            </div>
            <fieldset className="m-0 flex flex-col gap-2 rounded-md border border-border p-3">
              <legend className="px-1 text-sm text-muted">{H.ask.features}</legend>
              {requestFeatures(github).map((k) => (
                <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" name={`f-${k}`} className="size-4 accent-[var(--ui-accent)]" />{H.ask.feature[k]}</label>
              ))}
              <div className="grid gap-3 sm:grid-cols-3">
                <Label>{H.ask.runs}<Input name="runs" type="number" min={1} /></Label>
                <Label>{H.ask.usd}<Input name="usd" type="number" min={0.01} step={0.01} /></Label>
                <Label>{H.ask.mb}<Input name="mb" type="number" min={1} /></Label>
              </div>
            </fieldset>
            <Label>{H.ask.note}<Input name="note" maxLength={500} autoComplete="off" /></Label>
            <div><Button variant="primary" type="submit" disabled={busy}>{H.ask.send}</Button></div>
          </form>
        </CardContent>
      )}
    </Card>
  );
}

function Earlier({ list }: { list: HomeRequest[] }) {
  return (
    <Card>
      <CardHeader><CardTitle>{H.earlier.title}</CardTitle></CardHeader>
      <CardContent>
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {list.map((r) => (
            <li key={r.id} className="flex flex-col gap-0.5 border-t border-border pt-2 text-sm first:border-0 first:pt-0">
              <span><strong>{r.kind === 'new_site' ? H.earlier.newSite(r.requested.days ?? 0) : H.waiting.join(r.requested.project ?? '')}</strong>{' '}
                <span className="text-muted">{H.states[r.state] ?? r.state} · {day(r.created_at)}</span></span>
              {r.state === 'approved' && r.granted && r.kind === 'new_site' && r.granted.days !== r.requested.days ? <span>{H.earlier.granted(r.granted.days ?? 0)}</span> : null}
              {r.teacher_note ? <span>{H.earlier.note(r.teacher_note)}</span> : null}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

export function MyProjects() {
  const res = useResource(loadHome);
  const [github, setGithub] = useState<GitHub>({});
  const loadGh = () => loadGithub().then(setGithub);
  useEffect(() => { loadGh(); }, []);
  const reload = async () => { await Promise.all([res.reload(), loadGh()]); };
  const home = res.data;
  if (res.error && !home) return <ErrorState error={res.error} onRetry={res.reload} />;
  if (!home) return <Loading />;
  const member = home.level === 'member';
  const sites = member ? [...home.sites].sort((a, b) => activity(b) - activity(a)) : [];
  const { waiting, earlier } = splitRequests(home.requests);
  return (
    <>
      <PageHeader title={S.student.myProjects} description={H.description(home.user.name ? `${home.user.name} (${home.user.email})` : home.user.email)} />
      <div className="flex flex-col gap-4">
        {member ? null : <p className="m-0 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">{H.notLetIn}</p>}
        {!sites.length && !waiting.length ? <p className="m-0 text-sm text-muted">{H.empty(home.user.email)}</p> : null}
        {sites.length || waiting.length ? (
          <div className="grid gap-4 md:grid-cols-2">
            {sites.map((s) => <SiteCard key={s.id} site={s} github={github} reload={reload} />)}
            {waiting.map((r) => <WaitingCard key={r.id} r={r} reload={res.reload} />)}
          </div>
        ) : null}
        {member && home.projects.length ? <TeamFiles files={home.projects} sites={home.sites} reload={res.reload} /> : null}
        <AskForm home={home} github={Boolean(github.available)} reload={res.reload} />
        {earlier.length ? <Earlier list={earlier} /> : null}
      </div>
    </>
  );
}
