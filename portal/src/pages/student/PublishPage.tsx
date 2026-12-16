// Publish: where the site stands in its steps (upload, check the preview, make it live), then the classic upload and GitHub cards
// below, which do the work exactly as before.
import { Check, ExternalLink } from 'lucide-react';
import { PageHeader } from '@/components/shell/AppShell';
import { LegacyFrame } from '@/components/shell/LegacyFrame';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { publishSteps, type StudentToken } from '@/lib/student';
import { S } from '@/lib/strings';
import { cn } from '@/lib/utils';

const P = S.student.publish;
const TONE = { done: 'success', current: 'strong', todo: 'outline', waiting: 'warning' } as const;

export function PublishPage({ t }: { t: StudentToken }) {
  const steps = publishSteps(t);
  const r = t.release;
  return (
    <>
      <PageHeader title={S.studentNav.publish} description={P.description}
        actions={r?.available && r.preview_url ? <Button asChild variant="outline" size="sm"><a href={r.preview_url} target="_blank" rel="noopener"><ExternalLink />{P.openPreview}</a></Button> : undefined} />
      <ol className="m-0 mb-6 grid list-none gap-3 p-0 sm:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]" aria-label={S.studentNav.publish}>
        {steps.map((s, i) => {
          const [title, text] = P.steps[s.key];
          return (
            <li key={s.key} data-step={s.key} data-state={s.state} aria-current={s.state === 'current' ? 'step' : undefined}
              className={cn('flex gap-3 rounded-lg border border-border bg-surface p-4', s.state === 'current' && 'border-fg/40 shadow-sm')}>
              <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-full border border-border text-sm font-semibold', s.state === 'done' && 'border-transparent bg-fg text-bg')} aria-hidden>
                {s.state === 'done' ? <Check className="size-4" /> : i + 1}
              </span>
              <span className="flex min-w-0 flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2 font-medium">{title}<Badge tone={TONE[s.state]}>{P.state[s.state]}</Badge></span>
                <span className="text-sm text-muted">{text}</span>
              </span>
            </li>
          );
        })}
      </ol>
      {r?.declined ? <p className="mb-4 rounded-md border border-border bg-surface-2/60 px-3 py-2 text-sm" role="status">{P.declined(r.declined.note ?? '')}</p> : null}
      <h2 className="m-0 mb-2 text-sm font-semibold">{P.tools}</h2>
      <LegacyFrame target={{ page: 'student', embed: 'github,deploy,guide' }} title={P.tools} />
    </>
  );
}
