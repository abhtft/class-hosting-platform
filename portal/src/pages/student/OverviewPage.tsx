// Overview: the site's address, how much of its time is used, the classic notices, Ask for more time and the next steps.
import { Check, Circle, Copy, ExternalLink } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Kpi } from '@/components/charts/ChartCard';
import { PageHeader } from '@/components/shell/AppShell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogClose, DialogContent } from '@/components/ui/dialog';
import { Label, Textarea } from '@/components/ui/input';
import { ago, day } from '@/lib/format';
import { featuresOf } from '@/lib/projects';
import { href } from '@/lib/router';
import { daysLeft, lifePercent, nextSteps, noticesOf, requestMoreTime, useStudent, type Notice, type StudentToken } from '@/lib/student';
import { S, VERBS } from '@/lib/strings';
import { toast } from '@/lib/toast';
import { kitPullRequests, kitStatus, notesText, readKitNotes, savedStudentRepoBase, usePortalUpdates } from '@/lib/updates';
import { cn } from '@/lib/utils';
import { StateBadge, lifeLine } from '../teacher/projects/parts';

const O = S.student.overview;
const NOTICE_TONE: Record<Notice['tone'], string> = {
  info: 'border-border bg-surface-2/60', warning: 'border-warning/40 bg-warning/10', danger: 'border-danger/40 bg-danger/10', success: 'border-success/40 bg-success/10',
};

function noticeText(n: Notice) {
  switch (n.key) {
    case 'pending': return O.notices.pending(day(n.at));
    case 'offline': return O.notices.offline;
    case 'expired': return O.notices.expired(n.days ?? 0);
    case 'ending': return O.notices.ending(n.days ?? 0);
    case 'denied': return O.notices.denied(n.reason ?? '');
    default: return O.notices.approved(day(n.at));
  }
}

async function copyLink(url: string) {
  try {
    await navigator.clipboard.writeText(url);
    toast(O.copied, { ms: 1800 });
  } catch (e) {
    toast((e as Error).message, { tone: 'danger' });
  }
}

function AskDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (v: boolean) => void; onDone: (t: StudentToken) => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      onDone(await requestMoreTime(note.trim()));
      toast(O.ask.sent, { tone: 'success' });
      setNote('');
      onOpenChange(false);
    } catch (e) {
      toast((e as Error).message, { tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={O.ask.title} description={O.ask.description}>
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <Label>{O.ask.note}<Textarea maxLength={300} value={note} placeholder={O.ask.placeholder} onChange={(e) => setNote(e.target.value)} /></Label>
          <div className="flex justify-end gap-2">
            <DialogClose asChild><Button type="button" variant="ghost">{VERBS.cancel}</Button></DialogClose>
            <Button type="submit" variant="primary" disabled={busy}>{O.ask.send}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function OverviewPage({ t }: { t: StudentToken }) {
  const res = useStudent();
  const [asking, setAsking] = useState(false);
  const { newest } = usePortalUpdates();
  const [kitNotes, setKitNotes] = useState('');
  const kitState = kitStatus(t.kit, newest);
  useEffect(() => {
    let alive = true;
    if (kitState.state === 'behind' && newest) {
      readKitNotes(newest).then((text) => { if (alive) setKitNotes(notesText(text)); });
    } else setKitNotes('');
    return () => { alive = false; };
  }, [kitState.state, newest]);
  const repoPrs = kitState.state === 'behind' ? kitPullRequests(savedStudentRepoBase()) : '';
  const percent = lifePercent(t);
  const notices = noticesOf(t);
  const steps = nextSteps(t);
  const features = featuresOf(t);
  const address = t.url.replace('https://', '').replace(/\/$/, '');
  return (
    <>
      <PageHeader title={t.student_name || t.slug} description={O.description} />
      <div className="flex flex-col gap-6">
        <Card>
          <CardContent className="flex flex-col gap-4 pt-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs text-muted">{O.address}</div>
                <a href={t.url} target="_blank" rel="noopener" className="block truncate text-xl font-semibold text-fg underline-offset-4 hover:underline">{address}</a>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => copyLink(t.url)}><Copy />{O.copy}</Button>
                <Button asChild variant="secondary" size="sm"><a href={t.url} target="_blank" rel="noopener"><ExternalLink />{O.visit}</a></Button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
              <StateBadge t={t} />
              <span>{t.last_deploy_at ? O.lastUpload(ago(t.last_deploy_at)) : O.nothingYet}</span>
            </div>
            <div className="flex flex-col gap-1.5">
              <div className="flex justify-between text-xs text-muted"><span>{O.time}</span><span>{lifeLine(t)}</span></div>
              <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="meter" aria-label={O.time} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
                <div className={cn('h-full rounded-full bg-[var(--chart-1)]', percent >= 85 && 'bg-[var(--chart-warn)]')}
                  style={{ width: `${Math.max(2, percent)}%` }} /* inline-style-ok: the bar's length is the data */ />
              </div>
            </div>
            {notices.length ? (
              <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label={S.student.overview.time}>
                {notices.map((n) => <li key={n.key} data-notice={n.key} className={cn('rounded-md border px-3 py-2 text-sm', NOTICE_TONE[n.tone])}>{noticeText(n)}</li>)}
              </ul>
            ) : null}
            {t.can_request_regen ? <div><Button variant="primary" onClick={() => setAsking(true)}>{O.moreTime}</Button></div> : null}
          </CardContent>
        </Card>
        <section aria-label={O.kpi.days} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Kpi label={O.kpi.days} value={String(daysLeft(t))} sub={O.kpi.daysSub(day(t.expires_at))} tone={t.can_request_regen ? 'warn' : undefined} />
          <Kpi label={O.kpi.upload} value={t.last_deploy_at ? ago(t.last_deploy_at) : O.kpi.never} />
          <Kpi label={O.kpi.switchedOn} value={String(features.length)} sub={features.length ? features.map((f) => S.projects.features[f]).join(', ') : O.kpi.none} />
        </section>
        <Card>
          <CardHeader><CardTitle>{O.next.title}</CardTitle></CardHeader>
          <CardContent>
            <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label={O.next.title}>
              {steps.map((s) => (
                <li key={s.key} data-done={s.done || undefined}>
                  <a href={href(s.path)} className="flex items-center gap-3 rounded-md px-2 py-2 text-sm text-fg no-underline hover:bg-surface-2">
                    {s.done ? <Check className="size-4 text-success" aria-hidden /> : <Circle className="size-4 text-muted" aria-hidden />}
                    <span className={cn(s.done && 'text-muted line-through')}>{O.next[s.key]}</span>
                  </a>
                </li>
              ))}
            </ul>
            {steps.every((s) => s.done) ? <p className="m-0 mt-2 text-sm text-muted">{O.next.allDone}</p> : null}
          </CardContent>
        </Card>
        {kitState.state !== 'unknown' && t.kit?.version ? (
          <Card>
            <CardHeader><CardTitle>{S.updates.studentKitTitle}</CardTitle></CardHeader>
            <CardContent className="flex flex-col gap-3 text-sm">
              {kitState.state === 'behind' ? (
                <>
                  <p className="m-0">{S.updates.studentKitBehind(t.kit.version, newest)}</p>
                  {kitNotes ? (
                    <details>
                      <summary className="cursor-pointer font-medium">{S.updates.whatChanged}</summary>
                      <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded-md border border-border bg-surface-2 p-3 text-xs">{kitNotes}</pre>
                    </details>
                  ) : null}
                  <div className="flex flex-col gap-1.5">
                    <div className="text-xs text-muted">{S.updates.studentKitCommandLabel}</div>
                    <div className="flex flex-wrap items-center gap-2">
                      <pre className="m-0 min-w-0 flex-1 overflow-x-auto rounded-md border border-border bg-surface-2 px-3 py-2 text-xs">{S.updates.studentKitCommand}</pre>
                      <Button size="sm" variant="outline" onClick={() => copyLink(S.updates.studentKitCommand)}><Copy />{VERBS.copy}</Button>
                    </div>
                    <div className="text-xs text-muted">{S.updates.studentKitHint}</div>
                  </div>
                  {repoPrs ? <a href={repoPrs} target="_blank" rel="noopener noreferrer" className="text-sm underline underline-offset-4">{S.updates.studentKitPrLink}</a> : null}
                </>
              ) : (
                <p className="m-0 text-muted">
                  {kitState.state === 'development'
                    ? S.updates.studentKitDev(t.kit.version, newest)
                    : kitState.state === 'current'
                      ? S.updates.studentKitCurrent(t.kit.version)
                      : S.updates.studentKitOther(t.kit.version)}
                </p>
              )}
            </CardContent>
          </Card>
        ) : null}
      </div>
      <AskDialog open={asking} onOpenChange={setAsking} onDone={(next) => res.set(next)} />
    </>
  );
}
