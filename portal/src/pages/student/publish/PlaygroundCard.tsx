// The Playground on the project's own screen (web/playground.js renderPlaygroundCard, native): its state and the editor links. Connecting
// GitHub and making the repo need the Google sign-in, so they live on the project in My projects.
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { projectPagePlan, type Playground } from '@/lib/start-here';
import type { StudentToken } from '@/lib/student';
import { S } from '@/lib/strings';

const P = S.student.playground;

export function PlaygroundCard({ t }: { t: StudentToken }) {
  const plan = projectPagePlan(t.playground as Playground | undefined);
  if (plan.kind === 'none') return null;
  let body;
  if (plan.kind === 'note') body = <p className="m-0 text-sm">{plan.note === 'failed' ? P.notes.failed(plan.error ?? '') : P.notes[plan.note]}</p>;
  else {
    const editors = (Object.keys(P.editors) as (keyof typeof P.editors)[]).filter((k) => plan.editors[k]);
    body = (
      <>
        <p className="m-0 text-sm">{P.repo(plan.repo)}</p>
        <div className="flex flex-wrap gap-2">
          {editors.map((k, i) => <Button key={k} asChild size="sm" variant={i === 0 ? 'primary' : 'outline'}><a href={plan.editors[k]} target="_blank" rel="noopener">{P.editors[k]}</a></Button>)}
          {plan.url ? <Button asChild size="sm" variant="outline"><a href={plan.url} target="_blank" rel="noopener">{P.open}</a></Button> : null}
          {plan.url ? <Button asChild size="sm" variant="outline"><a href={`${plan.url}/actions`} target="_blank" rel="noopener">{P.runs}</a></Button> : null}
        </div>
        <p className="m-0 text-xs text-muted">{P.privateNote}</p>
      </>
    );
  }
  return (
    <Card>
      <CardHeader><CardTitle>{P.title}</CardTitle><CardDescription>{P.hint}</CardDescription></CardHeader>
      <CardContent className="flex flex-col gap-3">{body}</CardContent>
    </Card>
  );
}
