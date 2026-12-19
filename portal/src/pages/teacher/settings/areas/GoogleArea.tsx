// Settings > Google sign-in (the classic Google tab, native): who may sign in, the users who did, and the requests (answered in the Inbox).
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { featuresText } from '@/lib/access';
import { ask } from '@/lib/ask';
import { day } from '@/lib/format';
import { navigate } from '@/lib/router';
import { S, VERBS } from '@/lib/strings';
import { toast } from '@/lib/toast';
import { Act, Buttons, Small, teacherCall, useOnce } from '../../projects/details/parts';
import { Area } from './common';

const G = S.areas.google;
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the identity records come from the API as they are
const list = (text: string) => String(text || '').split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);

export function GoogleArea() {
  const res = useOnce(async () => {
    const [rules, users, inbox] = await Promise.all([teacherCall<Any>('/api/admin/identity'), teacherCall<Any>('/api/admin/identity/users'), teacherCall<Any>('/api/admin/access-requests')]);
    return { rules, users: (users.users ?? []) as Any[], requests: (inbox.requests ?? []) as Any[] };
  }, []);
  const act = async (path: string, body: unknown, message: string) => {
    try { await teacherCall(path, 'POST', body); toast(message, { tone: 'success' }); res.reload(); } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };
  return (
    <Area data={res.data} failed={res.error || undefined}>
      {({ rules, users, requests }) => {
        const r = rules.rules;
        const waiting = requests.filter((x) => x.state === 'pending');
        const done = requests.filter((x) => x.state !== 'pending');
        const editRules = async () => {
          const a = await ask({ title: G.rulesTitle, text: G.rulesText, confirm: VERBS.save, fields: [
            { name: 'mode', label: G.mode, options: G.modes, value: r.mode },
            { name: 'portal_url', label: G.portalUrl, value: r.portal_url || location.origin, placeholder: G.portalPlaceholder, maxLength: 200 },
            { name: 'domains', label: G.domainsField(rules.limits.domains), value: r.domains.join(', '), maxLength: 500 },
            { name: 'emails', label: G.emails(rules.limits.emails), value: r.emails.join(', '), maxLength: 20000 }] });
          if (a) await act('/api/admin/identity', { mode: a.mode, portal_url: a.mode === 'token-only' ? undefined : a.portal_url.trim(), domains: list(a.domains), emails: list(a.emails) }, G.saved);
        };
        const userAct = async (u: Any, what: 'enable' | 'disable' | 'erase') => {
          if (what === 'erase') {
            const a = await ask({ title: G.eraseTitle(u.email), text: G.eraseText, confirm: G.eraseOk, danger: true, fields: [{ name: 'confirm', label: G.eraseField(u.sub), required: true, maxLength: 128 }] });
            if (a) await act(`/api/admin/identity/users/${encodeURIComponent(u.sub)}/erase`, { confirm: a.confirm.trim() }, G.erased);
            return;
          }
          await act(`/api/admin/identity/users/${encodeURIComponent(u.sub)}/${what}`, {}, what === 'disable' ? G.turnedOff : G.turnedOn);
        };
        const what = (q: Any) => (q.kind === 'new_site' ? G.newSite(q.requested.days, q.requested.slug ?? '', featuresText(q.requested.features, S.inbox.panel.project.features)) : G.join(q.requested.project, q.requested.slug));
        return (
          <div className="flex flex-col gap-4">
            <Small>{G.intro}</Small>
            <Card className="flex flex-wrap items-start justify-between gap-3 p-4">
              <div className="min-w-0"><strong className="text-sm">{G.now}</strong>
                <p className="m-0 text-sm">{G.modes.find(([m]) => m === r.mode)?.[1]}</p>
                {r.domains.length ? <Small>{G.domains(r.domains.join(', '))}</Small> : null}
                {r.emails.length ? <Small>{G.listed(r.emails.length)}</Small> : null}</div>
              <Button size="sm" variant="primary" onClick={editRules}>{G.who}</Button>
            </Card>
            <section className="flex flex-col gap-2">
              <h2 className="m-0 text-sm font-semibold">{G.waiting(waiting.length)}</h2>
              {waiting.length ? <Buttons><Small>{G.answerInInbox}</Small><Act onClick={() => navigate('/admin/inbox', { kind: 'project' })}>{G.openInbox}</Act></Buttons> : <Small>{G.nothingWaiting}</Small>}
            </section>
            <section className="flex flex-col gap-2">
              <h2 className="m-0 text-sm font-semibold">{G.users(users.length)}</h2>
              {users.length ? (
                <Card><ul className="m-0 list-none divide-y divide-border p-0">
                  {users.map((u) => (
                    <li key={u.sub} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                      <div className="min-w-0"><span className="font-medium">{u.name || u.email}</span> <span className="text-sm text-muted">{u.email}</span>
                        <Small>{G.userState(u.status === 'disabled', Boolean(u.approved), u.last_seen ? day(u.last_seen) : '')}</Small></div>
                      <Buttons>
                        <Act onClick={() => userAct(u, u.status === 'disabled' ? 'enable' : 'disable')}>{u.status === 'disabled' ? G.turnOn : G.turnOff}</Act>
                        <Act danger onClick={() => userAct(u, 'erase')}>{G.erase}</Act>
                      </Buttons>
                    </li>
                  ))}
                </ul></Card>
              ) : <Small>{G.nobody}</Small>}
            </section>
            {done.length ? (
              <section className="flex flex-col gap-2">
                <h2 className="m-0 text-sm font-semibold">{G.answered}</h2>
                <Card><ul className="m-0 list-none divide-y divide-border p-0">
                  {done.slice(0, 30).map((q) => (
                    <li key={q.id} className="flex flex-col gap-0.5 px-4 py-2.5 text-sm">
                      <span><strong>{q.requester?.name || q.requester?.email}</strong> <span className="text-muted">{q.requester?.email}</span> <Badge tone="outline">{q.state}</Badge></span>
                      <span>{what(q)}</span>
                      {q.note ? <span className="text-muted">“{q.note}”</span> : null}
                      <Small>{`${day(q.created_at)}${q.teacher_note ? G.yourNote(q.teacher_note) : ''}`}</Small>
                    </li>
                  ))}
                </ul></Card>
              </section>
            ) : null}
          </div>
        );
      }}
    </Area>
  );
}
