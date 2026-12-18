// One project's popup dialog (#/teacher/projects/<id>): who and where, its state and dates, the common actions, then every switch
// and limit from the classic project panel (embed=drawer) until those move here too.
import { CalendarPlus, ExternalLink, Power, PowerOff, Ban } from 'lucide-react';
import { useState } from 'react';
import { LegacyFrame } from '@/components/shell/LegacyFrame';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Empty, ErrorState, Loading } from '@/components/ui/states';
import { ago, day, num } from '@/lib/format';
import { S, VERBS } from '@/lib/strings';
import { useTeacher } from '@/lib/teacher-data';
import { usePortalUpdates } from '@/lib/updates';
import { setOffline } from './actions';
import { ExtendDialog, RevokeDialog } from './dialogs';
import { Features, StateBadge, lifeLine } from './parts';

const P = S.projects;

export function ProjectPage({ id, onClose }: { id: string; onClose: () => void }) {
  const teacher = useTeacher();
  const { newest } = usePortalUpdates();
  const [extending, setExtending] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const t = teacher.data?.tokens.find((x) => x.id === id);
  const name = t ? (t.student_name || t.slug) : P.title;

  let body;
  let toolbar;
  if (teacher.error && !teacher.data) body = <ErrorState error={teacher.error} onRetry={teacher.reload} />;
  else if (!teacher.data) body = <Loading />;
  else if (!t) body = <Empty title={P.page.notFound} />;
  else {
    const revoked = t.status === 'revoked';
    const facts: [string, string][] = [
      [P.page.facts.created, day(t.created_at)],
      [P.page.facts.ends, `${day(t.expires_at)} (${lifeLine(t)})`],
      [P.page.facts.deploy, t.last_deploy_at ? ago(t.last_deploy_at) : P.neverDeployed],
      [P.page.facts.deploys, num(t.deploys ?? 0)],
    ];
    toolbar = (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2"><StateBadge t={t} /><Features t={t} newest={newest} /></div>
        <div className="flex flex-wrap items-center gap-2">
          {t.url ? <Button asChild size="sm" variant="ghost"><a href={String(t.url)} target="_blank" rel="noopener noreferrer"><ExternalLink />{P.page.visit}</a></Button> : null}
          {!revoked ? <Button size="sm" onClick={() => setExtending(true)}><CalendarPlus />{VERBS.extend}…</Button> : null}
          {!revoked ? (t.archived
            ? <Button size="sm" onClick={() => setOffline(teacher, [t], false)}><Power />{VERBS.bringOnline}</Button>
            : <Button size="sm" onClick={() => setOffline(teacher, [t], true)}><PowerOff />{VERBS.takeOffline}</Button>) : null}
          {!revoked ? <Button size="sm" variant="ghost" onClick={() => setRevoking(true)}><Ban />{VERBS.revoke}…</Button> : null}
        </div>
      </div>
    );
    body = (
      <div className="flex flex-col gap-5">
        <dl className="m-0 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {facts.map(([k, v]) => (
            <div key={k} className="rounded-lg border border-border bg-surface-2/40 p-3">
              <dt className="text-xs text-muted">{k}</dt><dd className="m-0 mt-0.5 text-sm font-medium">{v}</dd>
            </div>
          ))}
        </dl>
        <section className="rounded-lg border border-border bg-surface p-4">
          <h3 className="m-0 text-sm font-semibold">{P.page.details}</h3>
          <p className="m-0 mt-1 mb-3 text-xs text-muted">{P.page.detailsText}</p>
          <LegacyFrame target={{ page: 'teacher', embed: 'drawer', id: t.id }} title={`${P.page.details}: ${name}`} onClose={onClose} minHeight={480} />
        </section>
      </div>
    );
  }

  return (
    <>
      <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
        <DialogContent className="max-w-3xl max-h-[88vh]" title={name} description={t?.slug} headerExtra={toolbar}>
          {body}
        </DialogContent>
      </Dialog>
      {t ? <ExtendDialog projects={extending ? [t] : []} onOpenChange={setExtending} onDone={() => teacher.reload()} /> : null}
      {t ? <RevokeDialog project={revoking ? t : null} onOpenChange={setRevoking} onDone={() => teacher.reload()} /> : null}
    </>
  );
}
