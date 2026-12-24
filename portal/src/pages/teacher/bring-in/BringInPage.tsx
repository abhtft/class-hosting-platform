// Bring it in (docs/COPY_TO_DEV.md): the page Copy to dev opens on the other platform. It shows what is in the package, makes the zz- copy when the
// person presses the button, publishes it, and says what is left to do by hand.
import { ExternalLink } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/shell/AppShell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Empty, Loading } from '@/components/ui/states';
import { bringIn, lookAtCopy, publishCopy, type Brought, type Published, type Seen, type Ticket } from '@/lib/copies';
import { navigate, useRoute } from '@/lib/router';
import { S } from '@/lib/strings';
import { useTeacher } from '@/lib/teacher-data';

const B = S.bringIn;
const listed = (words: string[]) => words.join(', ');

export function BringInPage() {
  const route = useRoute();
  const teacher = useTeacher();
  const [ticket] = useState<Ticket>(() => ({ from: route.query.get('from') ?? '', code: route.query.get('code') ?? '' }));
  const [seen, setSeen] = useState<Seen | null>(null);
  const [step, setStep] = useState<'' | 'bring' | 'publish'>('');
  const [brought, setBrought] = useState<Brought | null>(null);
  const [done, setDone] = useState<Published | null>(null);
  const [error, setError] = useState('');
  const has = Boolean(ticket.from && ticket.code);

  useEffect(() => { if (has) lookAtCopy(ticket).then(setSeen).catch((e: Error) => setError(e.message)); }, [has, ticket]);

  const run = async () => {
    setError('');
    navigate('/admin/bring-in', undefined, { replace: true }); // the code works once: it leaves the address bar and the history
    try {
      setStep('bring');
      const made = await bringIn(ticket);
      setBrought(made);
      setStep('publish');
      setDone(await publishCopy(made.token.id, ticket));
    } catch (e) { setError((e as Error).message); } finally {
      setStep('');
      teacher.reload();
    }
  };

  let body;
  if (!has) body = <Empty title={B.none}>{B.noneText}</Empty>;
  else if (error) body = <div role="alert" className="flex flex-col gap-2"><p className="m-0 text-danger">{error}</p><p className="m-0 text-muted">{brought ? B.halfWay : B.again}</p></div>;
  else if (done) {
    body = (
      <div className="flex flex-col gap-3">
        <p className="m-0 font-medium">{B.done(done.token.slug)}</p>
        {done.missing.length ? <p className="m-0">{B.missing} <code className="text-xs">{listed(done.missing)}</code></p> : null}
        {brought?.notes.length ? <div><span className="font-medium">{B.notes}</span><ul className="m-0 list-disc pl-5">{brought.notes.map((n) => <li key={n}>{n}</li>)}</ul></div> : null}
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="primary"><a href={done.token.url} target="_blank" rel="noopener noreferrer"><ExternalLink />{B.openCopy}</a></Button>
          <Button variant="outline" onClick={() => navigate(`/admin/projects/${done.token.id}`)}>{B.openProject}</Button>
        </div>
      </div>
    );
  } else if (step) body = <Loading label={step === 'bring' ? B.bringing : B.publishing} />;
  else if (!seen) body = <Loading />;
  else {
    const live = seen.keys.filter((k) => k.value);
    const empty = seen.keys.filter((k) => !k.value).map((k) => k.name);
    const rows: [string, string][] = [
      [B.rows.project, seen.slug], [B.rows.copy, seen.name], [B.rows.code, seen.parts.map((p) => S.student.release.partNames[p] ?? p).join(S.student.release.and)],
      [B.rows.features, listed(seen.features.map((f) => B.features[f] ?? f)) || B.nothing],
      [B.rows.live, listed(live.map((k) => k.name)) || B.nothing], [B.rows.empty, listed(empty) || B.nothing], [B.rows.days, B.days(seen.days)]];
    body = (
      <div className="flex flex-col gap-4">
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
          {rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="m-0 break-words font-medium">{v}</dd></div>)}
        </dl>
        <p className="m-0 text-muted">{B.leftOut}</p>
        {live.some((k) => k.outside) ? <p role="alert" className="m-0 text-warning">{B.realData}</p> : null}
        {seen.replaces ? <p role="alert" className="m-0 text-warning">{B.replaces(seen.name, new Date(seen.replaces.at * 1000).toLocaleString('en-IN'))}</p> : null}
        <div><Button variant="primary" onClick={run}>{B.bring}</Button></div>
      </div>
    );
  }
  return (
    <>
      <PageHeader title={B.title} description={B.description} />
      <Card className="max-w-2xl p-5 text-sm">{body}</Card>
    </>
  );
}
