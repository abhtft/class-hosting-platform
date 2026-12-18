// One project's page (#/teacher/projects/<id>): who and where, its state and dates, the common actions, then every switch and limit
// from the classic project panel (embed=drawer) until those move here too.
import { ArrowLeft, CalendarPlus, ExternalLink, Power, PowerOff, Ban } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/shell/AppShell';
import { LegacyFrame } from '@/components/shell/LegacyFrame';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorState, Loading } from '@/components/ui/states';
import { ago, day, num } from '@/lib/format';
import { navigate } from '@/lib/router';
import { S, VERBS } from '@/lib/strings';
import { useTeacher } from '@/lib/teacher-data';
import { usePortalUpdates } from '@/lib/updates';
import { setOffline } from './actions';
import { ExtendDialog, RevokeDialog } from './dialogs';
import { Features, StateBadge, lifeLine } from './parts';

const P = S.projects;

export function ProjectPage({ id }: { id: string }) {
  const teacher = useTeacher();
  const { newest } = usePortalUpdates();
  const [extending, setExtending] = useState(false);
  const [revoking, setRevoking] = useState(false);
  if (teacher.error && !teacher.data) return <ErrorState error={teacher.error} onRetry={teacher.reload} />;
  if (!teacher.data) return <Loading />;
  const t = teacher.data.tokens.find((x) => x.id === id);
  const back = <Button variant="ghost" size="sm" onClick={() => navigate('/teacher/projects')}><ArrowLeft />{P.page.back}</Button>;
  if (!t) return <><div className="mb-4">{back}</div><Empty title={P.page.notFound} /></>;
  const name = t.student_name || t.slug;
  const revoked = t.status === 'revoked';
  const facts: [string, string][] = [
    [P.page.facts.created, day(t.created_at)],
    [P.page.facts.ends, `${day(t.expires_at)} (${lifeLine(t)})`],
    [P.page.facts.deploy, t.last_deploy_at ? ago(t.last_deploy_at) : P.neverDeployed],
    [P.page.facts.deploys, num(t.deploys ?? 0)],
  ];
  return (
    <>
      <div className="mb-2">{back}</div>
      <PageHeader title={name} description={t.slug} actions={
        <>
          {t.url ? <Button asChild variant="ghost"><a href={String(t.url)} target="_blank" rel="noopener noreferrer"><ExternalLink />{P.page.visit}</a></Button> : null}
          {!revoked ? <Button onClick={() => setExtending(true)}><CalendarPlus />{VERBS.extend}…</Button> : null}
          {!revoked ? (t.archived
            ? <Button onClick={() => setOffline(teacher, [t], false)}><Power />{VERBS.bringOnline}</Button>
            : <Button onClick={() => setOffline(teacher, [t], true)}><PowerOff />{VERBS.takeOffline}</Button>) : null}
          {!revoked ? <Button variant="ghost" onClick={() => setRevoking(true)}><Ban />{VERBS.revoke}…</Button> : null}
        </>
      } />
      <div className="mb-6 flex flex-wrap items-center gap-2"><StateBadge t={t} /><Features t={t} newest={newest} /></div>
      <dl className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {facts.map(([k, v]) => (
          <div key={k} className="rounded-lg border border-border bg-surface p-3">
            <dt className="text-xs text-muted">{k}</dt><dd className="m-0 mt-0.5 text-sm font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      <Card>
        <CardHeader><CardTitle>{P.page.details}</CardTitle><CardDescription>{P.page.detailsText}</CardDescription></CardHeader>
        <CardContent><LegacyFrame target={{ page: 'teacher', embed: 'drawer', id: t.id }} title={`${P.page.details}: ${name}`} minHeight={600} /></CardContent>
      </Card>
      <ExtendDialog projects={extending ? [t] : []} onOpenChange={setExtending} onDone={() => teacher.reload()} />
      <RevokeDialog project={revoking ? t : null} onOpenChange={setRevoking} onDone={() => teacher.reload()} />
    </>
  );
}
