// Home (decision 4, S21): what needs the teacher today and how the class is doing. Four numbers, the oldest requests, projects that end
// soon, recent deploys, new leads over two weeks, and a first-run checklist until it is done or hidden.
import { ArrowRight, Check, Circle, Copy } from 'lucide-react';
import { lazy, Suspense, useMemo, useState } from 'react';
import { PageHeader } from '@/components/shell/AppShell';
import { Kpi } from '@/components/charts/ChartCard';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState, Loading, Skeleton } from '@/components/ui/states';
import { ago, inTime, num, nowSeconds } from '@/lib/format';
import { loadLeads, summary, trend } from '@/lib/leads';
import { useResource } from '@/lib/resource';
import { href, navigate } from '@/lib/router';
import { S, VERBS } from '@/lib/strings';
import { inboxFrom, useTeacher, type Token } from '@/lib/teacher-data';
import { toast } from '@/lib/toast';
import { notesText, usePortalUpdates } from '@/lib/updates';
import { cn } from '@/lib/utils';
import { InboxRowView } from '../inbox/InboxRows';

const TrendChart = lazy(() => import('@/components/charts/TrendChart').then((m) => ({ default: m.TrendChart })));
const H = S.home;
const HIDE_KEY = 'portal.home.start.hidden';

export function greetingPart(hour = new Date().getHours()) {
  return hour < 12 ? H.parts.morning : hour < 17 ? H.parts.afternoon : H.parts.evening;
}

/** The home numbers and lists, from the tokens alone (pure, so it is tested without a screen). */
export function homeFacts(tokens: Token[], now = nowSeconds()) {
  const active = tokens.filter((t) => t.status === 'active');
  const expiring = active.filter((t) => t.warn_at && now >= t.warn_at).sort((a, b) => (a.expires_at ?? 0) - (b.expires_at ?? 0));
  const recent = tokens.filter((t) => t.last_deploy_at).sort((a, b) => (b.last_deploy_at ?? 0) - (a.last_deploy_at ?? 0)).slice(0, 5);
  return { total: tokens.length, active: active.length, expiring, recent };
}

export function startSteps(tokens: Token[], leadSitesOn: number) {
  return [
    { key: 'project', done: tokens.length > 0, to: '/admin/projects' },
    { key: 'deploy', done: tokens.some((t) => t.last_deploy_at || (t.deploys ?? 0) > 0), to: '/admin/projects' },
    { key: 'leads', done: leadSitesOn > 0, to: '/admin/leads' },
    { key: 'shortcuts', done: false, to: '' },
  ] as const;
}

function readHidden() {
  try { return localStorage.getItem(HIDE_KEY) === '1'; } catch { return false; }
}

export function HomePage() {
  const teacher = useTeacher();
  const leads = useResource((signal) => loadLeads({}, signal).catch((e) => { if ((e as Error).name === 'AbortError') throw e; return null; }), []);
  const updates = usePortalUpdates({ askGitHub: true });
  const [hidden, setHidden] = useState(readHidden);
  const tokens = teacher.data?.tokens ?? [];
  const facts = useMemo(() => homeFacts(tokens), [tokens]);
  const inbox = useMemo(() => inboxFrom(teacher.data), [teacher.data]);
  const requests = inbox.filter((r) => r.kind !== 'feedback').length;
  const openFeedback = inbox.length - requests;
  const leadSum = leads.data ? summary(leads.data) : null;
  const points = leads.data ? trend(leads.data.leads, 14) : [];
  const steps = startSteps(tokens, leadSum?.collecting ?? 0);
  const doneCount = steps.filter((s) => s.done).length;
  const showStart = !hidden && teacher.data && !leads.loading && doneCount < steps.length - 1;

  if (teacher.error && !teacher.data) return <ErrorState error={teacher.error} onRetry={teacher.reload} />;
  if (!teacher.data) return <Loading />;

  const hide = () => { try { localStorage.setItem(HIDE_KEY, '1'); } catch { /* private mode */ } setHidden(true); };
  const updateNotes = updates.card && updates.release ? notesText(updates.release.notes) : '';
  const copyCommand = async (cmd: string) => {
    try { await navigator.clipboard.writeText(cmd); toast(S.toast.copied, { ms: 1800 }); }
    catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };

  return (
    <>
      <PageHeader title={H.greeting(greetingPart())} description={H.description} />

      {updates.card ? (
        <Card className={cn('mb-6', updates.card.security && 'border-danger/40 bg-danger/10')} role="status">
          <CardHeader className="flex-row items-start justify-between gap-4">
            <div>
              <CardTitle>{updates.card.security ? S.updates.securityTitle(updates.card.version) : S.updates.releaseTitle(updates.card.version)}</CardTitle>
              <CardDescription>{S.updates.homeBody(updates.card.current)}</CardDescription>
            </div>
            <Button size="sm" variant="ghost" onClick={updates.dismiss}>
              {updates.card.security ? S.updates.hideToday : S.updates.hideNext}
            </Button>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {updateNotes ? (
              <details className="text-sm">
                <summary className="cursor-pointer font-medium">{S.updates.whatChanged}</summary>
                <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded-md border border-border bg-surface-2 p-3 text-xs">{updateNotes}</pre>
              </details>
            ) : null}
            {updates.card.commands.upgrade ? (
              <div className="flex flex-col gap-1.5">
                <div className="text-xs text-muted">{S.updates.onLaptop}</div>
                <div className="flex flex-wrap items-center gap-2">
                  <pre className="m-0 min-w-0 flex-1 overflow-x-auto rounded-md border border-border bg-surface-2 px-3 py-2 text-xs">{updates.card.commands.upgrade}</pre>
                  <Button size="sm" variant="outline" onClick={() => copyCommand(updates.card!.commands.upgrade)}><Copy />{VERBS.copy}</Button>
                </div>
              </div>
            ) : null}
            <div><Button size="sm" variant="ghost" onClick={() => navigate('/admin/settings/version')}>{S.updates.openVersion}</Button></div>
          </CardContent>
        </Card>
      ) : null}

      {showStart ? (
        <Card className="mb-6">
          <CardHeader className="flex-row items-start justify-between gap-4">
            <div>
              <CardTitle>{H.start.title}</CardTitle>
              <CardDescription>{H.start.description} {H.start.done(doneCount, steps.length - 1)}</CardDescription>
            </div>
            <Button size="sm" variant="ghost" onClick={hide}>{H.start.hide}</Button>
          </CardHeader>
          <CardContent>
            <ul className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2" aria-label={H.start.title}>
              {steps.map((s) => (
                <li key={s.key} className="flex items-center gap-2 text-sm" data-done={s.done || undefined}>
                  {s.done ? <Check className="size-4 text-success" aria-hidden /> : <Circle className="size-4 text-muted" aria-hidden />}
                  {s.to && !s.done ? <a className="underline-offset-4 hover:underline" href={href(s.to)}>{H.start.steps[s.key]}</a>
                    : <span className={s.done ? 'text-muted line-through' : ''}>{H.start.steps[s.key]}</span>}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      <section aria-label={H.description} className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi to={href('/admin/projects')} label={H.kpi.projects} value={num(facts.total)} sub={H.kpi.active(facts.active)} />
        <Kpi to={href('/admin/projects', { filter: 'soon' })} label={H.kpi.expiring} value={num(facts.expiring.length)} sub={facts.expiring.length ? H.kpi.expiringSub : H.kpi.none} tone={facts.expiring.length ? 'warn' : undefined} />
        <Kpi to={href('/admin/inbox')} label={H.kpi.waiting} value={num(requests)} sub={openFeedback ? H.kpi.waitingSub(openFeedback) : requests ? undefined : H.kpi.clear} tone={requests ? 'warn' : 'good'} />
        <Kpi to={href('/admin/leads')} label={H.kpi.leads} value={leadSum ? num(leadSum.week) : '–'} sub={H.kpi.leadsSub} />
      </section>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="flex-row items-start justify-between gap-4">
            <div><CardTitle>{H.needsYou.title}</CardTitle><CardDescription>{H.needsYou.description}</CardDescription></div>
            {inbox.length ? <Button size="sm" variant="ghost" onClick={() => navigate('/admin/inbox')}>{H.needsYou.all(inbox.length)}<ArrowRight /></Button> : null}
          </CardHeader>
          {inbox.length ? (
            <ul className="m-0 list-none divide-y divide-border border-t border-border p-0" aria-label={H.needsYou.title}>
              {inbox.slice(0, 5).map((r) => (
                <InboxRowView key={r.key} row={r} link={href('/admin/inbox', { kind: r.kind })} />
              ))}
            </ul>
          ) : <CardContent><p className="m-0 text-sm text-muted">{H.needsYou.empty}</p></CardContent>}
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>{H.expiring.title}</CardTitle><CardDescription>{H.expiring.description}</CardDescription></CardHeader>
          <CardContent>
            {facts.expiring.length ? (
              <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label={H.expiring.title}>
                {facts.expiring.slice(0, 6).map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-3 text-sm">
                    <a className="min-w-0 truncate font-medium underline-offset-4 hover:underline" href={href(`/admin/projects/${t.id}`)}>{t.student_name || t.slug}</a>
                    <span className="shrink-0 text-warning">{H.expiring.ends(inTime(t.expires_at))}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="m-0 text-sm text-muted">{H.expiring.empty}</p>}
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader className="flex-row items-start justify-between gap-4">
            <div><CardTitle>{H.leads.title}</CardTitle><CardDescription>{H.leads.description}</CardDescription></div>
            <Button size="sm" variant="ghost" onClick={() => navigate('/admin/leads')}>{H.leads.open}<ArrowRight /></Button>
          </CardHeader>
          <CardContent>
            {leads.loading && !leads.data ? <Skeleton className="h-36" /> : (
              <Suspense fallback={<Skeleton className="h-36" />}><TrendChart points={points} height={144} /></Suspense>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>{H.recent.title}</CardTitle><CardDescription>{H.recent.description}</CardDescription></CardHeader>
          <CardContent>
            {facts.recent.length ? (
              <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label={H.recent.title}>
                {facts.recent.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-3 text-sm">
                    <a className="min-w-0 truncate font-medium underline-offset-4 hover:underline" href={href(`/admin/projects/${t.id}`)}>{t.student_name || t.slug}</a>
                    <span className="shrink-0 text-muted">{ago(t.last_deploy_at)}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="m-0 text-sm text-muted">{H.recent.empty}</p>}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
