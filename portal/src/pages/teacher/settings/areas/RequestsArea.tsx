// Settings > Requests (the classic Requests tab, native): how many requests wait (answered in the Inbox), then the granted AWS extras:
// the platform's month against its cap, each app's extras with Pause, Resume and Revoke, caps, and the history.
import { Card } from '@/components/ui/card';
import { ask } from '@/lib/ask';
import { dateTime, usd } from '@/lib/format';
import { navigate } from '@/lib/router';
import { S, VERBS } from '@/lib/strings';
import { countsFrom, useTeacher } from '@/lib/teacher-data';
import { toast } from '@/lib/toast';
import { Act, Buttons, Small, teacherCall, useOnce } from '../../projects/details/parts';
import { Area, byLabel, pct } from './common';

const R = S.areas.requests;
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the extras records come from the API as they are

export function RequestsArea() {
  const teacher = useTeacher();
  const waiting = countsFrom(teacher.data).requests;
  const res = useOnce(() => teacherCall<Any>('/api/admin/extras').catch((): Any => ({ available: false })), []);
  const act = async (path: string, body: unknown, message: string) => {
    try { await teacherCall(path, 'POST', body); toast(message, { tone: 'success' }); res.reload(); await teacher.reload(); } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };
  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <span className="text-sm">{R.waiting(waiting)}</span>
        {waiting ? <Act onClick={() => navigate('/admin/inbox')}>{R.openInbox}</Act> : null}
      </Card>
      <Area data={res.data} failed={res.error || undefined} off={res.data && !res.data.available ? R.extrasOff : false}>
        {(data) => {
          const c = data.class;
          const projects = (teacher.data?.tokens ?? []).filter((t) => t.status !== 'revoked').map((t) => [t.id, `${t.slug}${t.student_name ? ` (${t.student_name})` : ''}`] as [string, string]);
          const addExtra = async () => {
            if (!projects.length) return;
            const caps = [...R.caps, ...(data.email_sender ? [['email', R.emailCap] as [string, string]] : [])];
            const r = await ask({ title: R.addTitle, text: R.addText, confirm: R.addOk, fields: [
              { name: 'project', label: R.project, options: projects, value: projects[0][0] }, { name: 'capability', label: R.extra, options: caps, value: 'table' },
              { name: 'goal', label: R.goal, maxLength: 600 }] });
            if (r) await act(`/api/admin/tokens/${r.project}/resource-requests`, { items: [{ capability: r.capability }], justification: { goal: r.goal } }, R.planned);
          };
          const sender = async () => {
            const r = await ask({ title: R.senderTitle, text: R.senderText, confirm: VERBS.save, fields: [{ name: 'address', label: R.sender, value: data.email_sender ?? '' }] });
            if (r) await act('/api/admin/extras/email-sender', { address: r.address }, r.address ? R.senderSaved : R.senderOff);
          };
          const classCap = async () => {
            const r = await ask({ title: R.classCapTitle, text: R.classCapText, confirm: VERBS.save, fields: [{ name: 'usd', label: R.dollars, type: 'number', min: 1, max: 1000, step: '1', value: c.cap_is_default ? '' : c.cap_usd }] });
            if (r) await act('/api/admin/extras/class-cap', { usd: r.usd }, R.classCapSaved);
          };
          return (
            <section className="flex flex-col gap-3">
              <Card className="flex flex-col gap-3 p-4">
                <div><strong>{R.extrasTitle}</strong><Small>{R.month(c.month, usd(c.spend_usd), usd(c.cap_usd), pct(c.spend_usd, c.cap_usd))}</Small></div>
                <Buttons>
                  <Act onClick={addExtra}>{R.addExtra}</Act>
                  <Act onClick={sender}>{data.email_sender ? R.email : R.setupEmail}</Act>
                  <Act onClick={classCap}>{R.platformCap}</Act>
                </Buttons>
              </Card>
              {(data.apps as Any[]).map((a) => {
                const base = `/api/admin/tokens/${a.token_id}`;
                const s = a.spend;
                const setCap = async () => {
                  const r = await ask({ title: R.capTitle(a.slug), text: R.capText, confirm: VERBS.save, fields: [{ name: 'usd', label: R.dollars, type: 'number', min: 0.5, max: 100, step: '0.5', value: s.cap_is_default ? '' : s.cap_usd }] });
                  if (r) await act(`${base}/extras-cap`, { usd: r.usd }, R.capSaved);
                };
                const moveBack = async () => {
                  if (await ask({ title: R.moveTitle(a.slug), text: R.moveText, confirm: R.moveOk, danger: true })) await act(`${base}/move-to-user`, {}, R.moved);
                };
                const revoke = async (g: Any) => {
                  if (await ask({ title: R.revokeTitle(g.title, a.slug), text: R.revokeText(g.capability === 'queue', ['table', 'bucket'].includes(g.capability)), confirm: R.revokeOk, danger: true })) {
                    await act(`${base}/extras/${g.capability}/revoke`, {}, R.revoked(g.title));
                  }
                };
                return (
                  <Card key={a.token_id} className="flex flex-col gap-2 p-4">
                    <div><strong>{R.app(a.student_name || a.slug, a.category)}</strong><Small>{R.stack(a.slug, a.stack, Boolean(a.pending), Boolean(a.removing))}</Small></div>
                    <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                      {(a.grants as Any[]).map((g) => (
                        <li key={g.capability} className="flex flex-wrap items-center gap-2 text-sm">
                          <span>{`${g.title}${Object.keys(g.params ?? {}).length ? ` (${Object.entries(g.params).map(([k, v]) => `${k} ${v}`).join(', ')})` : ''}`}</span>
                          <span className={g.paused ? 'text-danger' : 'text-muted'}>{g.paused ? g.paused_text : R.on}</span>
                          {g.paused ? <Act onClick={() => act(`${base}/extras/${g.capability}/resume`, {}, R.resumed(g.title))}>{R.resume}</Act>
                            : <Act onClick={() => act(`${base}/extras/${g.capability}/pause`, {}, R.paused(g.title))}>{R.pause}</Act>}
                          <Act danger onClick={() => revoke(g)}>{R.revoke}</Act>
                        </li>
                      ))}
                    </ul>
                    <Small>{`${R.spend(usd(s.usd), usd(s.cap_usd), Boolean(s.cap_is_default), pct(s.usd, s.cap_usd))}${s.measured_at ? R.measured(dateTime(s.measured_at)) : ''}`}</Small>
                    <Buttons><Act onClick={setCap}>{R.setCap}</Act><Act danger onClick={moveBack}>{R.moveBack}</Act></Buttons>
                  </Card>
                );
              })}
              {(data.audit ?? []).length ? (
                <details className="rounded-lg border border-border bg-surface p-4">
                  <summary className="cursor-pointer text-sm">{R.history}</summary>
                  <ul className="m-0 mt-2 flex list-disc flex-col gap-0.5 pl-5 text-xs">
                    {(data.audit as Any[]).slice(0, 15).map((e, i) => <li key={i}>{`${dateTime(e.at)} · ${e.slug || R.platform} · ${e.event}${e.capability ? ` ${e.capability}` : ''}${e.reason ? ` (${e.reason})` : ''} · ${R.by(byLabel(e.by))}`}</li>)}
                  </ul>
                </details>
              ) : null}
            </section>
          );
        }}
      </Area>
    </div>
  );
}
