// One project's popup dialog (#/admin/projects/<id>): who and where, its state and the common actions, then four parts: Overview (dates,
// store tag, backend errors, public address, build levels), Access (token, user view, people), Features (every switch and limit) and Versions
// (Make live and Bring back, only while previews are on).
import { CalendarPlus, ExternalLink, Power, PowerOff, Ban } from 'lucide-react';
import { useState } from 'react';
import { CopiedFrom, CopyToDevButton, type CopyView } from '@/components/project/CopyToDev';
import { ReleaseSection } from '@/components/project/ReleaseSection';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Empty, ErrorState, Loading } from '@/components/ui/states';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ago, day } from '@/lib/format';
import { S, VERBS } from '@/lib/strings';
import { useTeacher, type Token } from '@/lib/teacher-data';
import { kitStatus, usePortalUpdates } from '@/lib/updates';
import { setOffline } from './actions';
import { ExtendDialog, RevokeDialog } from './dialogs';
import { Features, StateBadge, lifeLine } from './parts';
import { FeatureList } from './details/features';
import { useRoute } from '@/lib/router';
import { useCtx } from './details/parts';
import { BuildLevelsSection, PeopleSection, PublicNameSection, TokenSection } from './details/sections';
import { ErrorsSection } from './details/errors';
import { StoreSection } from './details/store';

const P = S.projects;
const T = S.details.tabs;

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
      [P.page.facts.offline, day(t.offline_at as number)],
      [P.page.facts.deploy, t.last_deploy_at ? ago(t.last_deploy_at) : P.neverDeployed],
      [P.page.facts.kit, kitStatus(t.kit, newest).text],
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
    body = <Details t={t} facts={facts} owner={teacher.data.staff.role !== 'admin'} />;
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

/** The project in four parts; a component of its own so its hooks run only for a project that exists. */
function Details({ t, facts, owner }: { t: Token; facts: [string, string][]; owner: boolean }) {
  const ctx = useCtx(t);
  const release = t.release as { available?: boolean } | null | undefined;
  const wanted = useRoute().query.get('tab'); // a link may open one part, such as the Leads screen's link to Features
  return (
    <Tabs defaultValue={wanted === 'features' ? 'features' : 'overview'}>
      <TabsList aria-label={T.label} className="flex-wrap">
        <TabsTrigger value="overview">{T.overview}</TabsTrigger>
        <TabsTrigger value="access">{T.access}</TabsTrigger>
        <TabsTrigger value="features">{T.features}</TabsTrigger>
        {release?.available ? <TabsTrigger value="versions">{T.versions}</TabsTrigger> : null}
      </TabsList>
      <TabsContent value="overview" className="flex flex-col gap-4">
        <dl className="m-0 grid grid-cols-2 gap-3 lg:grid-cols-3">
          {facts.map(([k, v]) => (
            <div key={k} className="rounded-lg border border-border bg-surface-2/40 p-3">
              <dt className="text-xs text-muted">{k}</dt><dd className="m-0 mt-0.5 text-sm font-medium">{v}</dd>
            </div>
          ))}
        </dl>
        <CopiedFrom copy={t.copy as CopyView} />
        <StoreSection ctx={ctx} />
        {owner ? <ErrorsSection ctx={ctx} /> : null}
        <PublicNameSection ctx={ctx} />
        <BuildLevelsSection ctx={ctx} />
      </TabsContent>
      <TabsContent value="access" className="flex flex-col gap-4">
        <TokenSection ctx={ctx} />
        <PeopleSection ctx={ctx} />
      </TabsContent>
      <TabsContent value="features"><FeatureList ctx={ctx} /></TabsContent>
      {release?.available ? (
        <TabsContent value="versions"><ReleaseSection release={t.release as never} base={`/api/admin/tokens/${t.id}`} role="teacher" who="admin" onChanged={() => ctx.reload()} /></TabsContent>
      ) : null}
    </Tabs>
  );
}
