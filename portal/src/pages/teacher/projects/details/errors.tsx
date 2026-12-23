// The backend's recent errors on a project's Overview, so the owner hears of a fault before the client does. Owner only, like User view: a log line
// can hold what a visitor typed. The server masks the values of the project's own keys (lambda/backends.py logs).
import { S } from '@/lib/strings';
import { Act, Buttons, Section, Small, teacherCall, useOnce, type Ctx } from './parts';

const E = S.details.errors;
const MINUTES = 1440;
const SHOWN = 8;
type Logs = { lines: { t: number; message: string }[]; truncated?: boolean };

export function ErrorsSection({ ctx }: { ctx: Ctx }) {
  const b = ctx.t.backend as { enabled?: boolean; state?: string } | null | undefined;
  const ready = Boolean(b?.enabled) && b?.state === 'ready';
  return ready ? <Errors id={ctx.t.id} /> : null;
}

function Errors({ id }: { id: string }) {
  const logs = useOnce(() => teacherCall<Logs>(`/api/admin/tokens/${id}/backend/logs?errors=1&minutes=${MINUTES}`), [id]);
  const lines = logs.data?.lines ?? [];
  return (
    <Section title={E.title} hint={E.hint} aside={<Buttons><Act onClick={logs.reload}>{E.reload}</Act></Buttons>}>
      {logs.failed ? <Small>{E.failed}</Small> : !logs.data ? <Small>{E.checking}</Small> : !lines.length ? <Small>{E.none}</Small> : (
        <>
          <Small className="text-danger">{E.count(lines.length, Boolean(logs.data.truncated))}</Small>
          <pre className="m-0 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-surface-2 p-3 text-xs" tabIndex={0} aria-label={E.title}>
            {lines.slice(-SHOWN).map((l) => `${new Date(l.t * 1000).toLocaleString('en-IN')}  ${l.message}`).join('\n')}
          </pre>
        </>
      )}
    </Section>
  );
}
