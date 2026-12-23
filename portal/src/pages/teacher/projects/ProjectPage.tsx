// One project's popup dialog (#/admin/projects/<id>): who and where, its state and dates, the common actions, then its token, public
// address, Make live, build levels, people and every feature switch and limit (native since retiring the classic portal, phase 4).
import { CalendarPlus, ExternalLink, Power, PowerOff, Ban } from 'lucide-react';
import { useState } from 'react';
import { CopiedFrom, CopyToDevButton, type CopyView } from '@/components/project/CopyToDev';
import { ReleaseSection } from '@/components/project/ReleaseSection';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Empty, ErrorState, Loading } from '@/components/ui/states';
import { ago, day, num } from '@/lib/format';
import { S, VERBS } from '@/lib/strings';
import { useTeacher, type Token } from '@/lib/teacher-data';
import { usePortalUpdates } from '@/lib/updates';
import { setOffline } from './actions';
import { ExtendDialog, RevokeDialog } from './dialogs';
import { Features, StateBadge, lifeLine } from './parts';
import { FeatureList } from './details/features';
import { useCtx } from './details/parts';
import { BuildLevelsSection, PeopleSection, PublicNameSection, TokenSection } from './details/sections';
import { StoreSection } from './details/store';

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
          {!revoked && (t.copy as CopyView)?.can_send ? <CopyToDevButton id={t.id} slug={t.slug} /> : null}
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
        <CopiedFrom copy={t.copy as CopyView} />
        <Details t={t} newest={newest} />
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

/** Everything under the facts; a component of its own so its hooks run only for a project that exists. */
function Details({ t, newest }: { t: Token; newest: string }) {
  const ctx = useCtx(t);
  return (
    <section className="flex flex-col gap-4" aria-label={P.page.details}>
      <TokenSection ctx={ctx} newest={newest} />
      <PublicNameSection ctx={ctx} />
      <StoreSection ctx={ctx} />
      <ReleaseSection release={t.release as never} base={`/api/admin/tokens/${t.id}`} role="teacher" who="admin" onChanged={() => ctx.reload()} />
      <BuildLevelsSection ctx={ctx} />
      <PeopleSection ctx={ctx} />
      <FeatureList ctx={ctx} />
    </section>
  );
}

