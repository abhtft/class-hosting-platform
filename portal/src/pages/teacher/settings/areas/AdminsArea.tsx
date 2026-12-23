// Settings > Admins (the classic Admins tab, native; the owner only): the owner e-mail, up to five admins, and the activity record.
// Each change is two steps: a confirm that says what an admin can and cannot do, then the owner's password, which the server turns
// into a 5-minute pass for that one change.
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Empty } from '@/components/ui/states';
import { ask } from '@/lib/ask';
import { activityWords } from '@/lib/activity';
import { dateTime, day } from '@/lib/format';
import { S } from '@/lib/strings';
import { useTeacher } from '@/lib/teacher-data';
import { toast } from '@/lib/toast';
import { Act, Small, teacherCall, useOnce } from '../../projects/details/parts';
import { Area } from './common';

const A = S.areas.admins;
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the staff records come from the API as they are

export function AdminsArea() {
  const staff = useTeacher().data?.staff;
  const res = useOnce(async () => {
    const [list, activity] = await Promise.all([teacherCall<Any>('/api/admin/staff'), teacherCall<Any>('/api/admin/staff/activity?limit=50')]);
    return { list, activity };
  }, []);
  const [older, setOlder] = useState<{ entries: Any[]; next?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (staff && !staff.enabled) return <Empty title={A.off} />;
  if (staff?.role === 'admin') return <Empty title={A.ownerOnly} />;

  const change = async (action: string, target: string, path: string, body: Any, o: { title: string; text: string; confirm: string; danger?: boolean; done: string }) => {
    if (!(await ask({ title: o.title, text: o.text, confirm: o.confirm, danger: o.danger }))) return;
    const pw = await ask({ title: A.passTitle, text: A.passText, confirm: A.confirm, fields: [{ name: 'password', label: A.password, type: 'password', required: true }] });
    if (!pw) return;
    setBusy(true);
    try {
      const { pass } = await teacherCall<{ pass: string }>('/api/admin/staff/pass', 'POST', { password: pw.password, action, target });
      await teacherCall(path, 'POST', { ...body, pass });
      toast(o.done, { tone: 'success' });
      setOlder(null);
      res.reload();
    } catch (e) { toast((e as Error).message, { tone: 'danger' }); } finally { setBusy(false); }
  };
  const emailOf = async (title: string, text: string, label: string, value = '') => {
    const a = await ask({ title, text, confirm: A.next, fields: [{ name: 'email', label, type: 'email', required: true, value }] });
    return a?.email.trim().toLowerCase() ?? '';
  };

  return (
    <Area data={res.data} failed={res.error || undefined}>
      {({ list, activity }) => {
        const entries = [...(activity.entries ?? []), ...(older?.entries ?? [])] as Any[];
        const next = older ? older.next : activity.next;
        const add = async () => {
          const email = await emailOf(A.addTitle, A.addText, A.email);
          if (email) await change('add', email, '/api/admin/staff/admins', { email }, { title: A.addConfirm(email), text: `${A.can} ${A.cannot}`, confirm: A.addOk, done: A.addDone(email) });
        };
        const setOwner = async () => {
          const email = await emailOf(A.ownerTitle, A.ownerText, A.ownerEmail, list.owner?.email ?? '');
          if (email) await change('owner', email, '/api/admin/staff/owner', { email, portal_url: location.origin }, { title: A.ownerConfirm(email), text: A.ownerConfirmText, confirm: A.ownerOk, done: A.ownerDone });
        };
        const remove = (email: string) => change('remove', email, '/api/admin/staff/admins/remove', { email }, { title: A.removeConfirm(email), text: A.removeText, confirm: A.removeOk, danger: true, done: A.removeDone(email) });
        const more = async () => {
          try {
            const page = await teacherCall<Any>(`/api/admin/staff/activity?limit=50&before=${encodeURIComponent(next)}`);
            setOlder({ entries: [...(older?.entries ?? []), ...page.entries], next: page.next });
          } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
        };
        return (
          <div className="flex flex-col gap-4">
            <Card className="flex flex-col gap-0 divide-y divide-border">
              <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div><strong>{A.title}</strong><Small>{A.text(list.max_admins)}</Small></div>
                <Button size="sm" variant="primary" disabled={busy || list.admins.length >= list.max_admins} onClick={add}>{A.add}</Button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0"><strong>{list.owner?.email || A.noOwner}</strong> <Badge tone="strong">{A.owner}</Badge>
                  <Small>{list.owner ? A.ownerSet(day(list.owner.set_at)) : A.ownerNone}</Small></div>
                <Act disabled={busy} onClick={setOwner}>{list.owner ? A.change : A.setOwner}</Act>
              </div>
              {(list.admins as Any[]).map((a) => (
                <div key={a.email} className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0"><strong>{a.email}</strong> <Badge tone="outline">{A.admin}</Badge>
                    <Small>{A.added(day(a.added_at), a.last_signin_at ? day(a.last_signin_at) : '')}</Small></div>
                  <Act danger disabled={busy} onClick={() => remove(a.email)}>{A.remove}</Act>
                </div>
              ))}
              {!list.admins.length ? <p className="m-0 p-4 text-sm text-muted">{A.noAdmins}</p> : null}
            </Card>
            {!list.google_ready ? <Small>{A.googleNotReady}</Small> : null}
            <section className="flex flex-col gap-2">
              <h2 className="m-0 text-sm font-semibold">{A.activity}</h2><Small>{A.activityText}</Small>
              {entries.length ? (
                <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
                  {entries.map((e, i) => <li key={i}><span className="text-muted">{dateTime(e.at)}</span> <strong>{e.by === 'owner' ? A.you : e.who}</strong> <span title={e.action}>{activityWords(e.action)}</span>{e.target ? ` (${e.target})` : ''}</li>)}
                </ul>
              ) : <Small>{A.nothing}</Small>}
              {next ? <div><Act onClick={more}>{A.older}</Act></div> : null}
            </section>
          </div>
        );
      }}
    </Area>
  );
}
