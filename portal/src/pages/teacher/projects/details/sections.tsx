// The top of a project's details: its token, public address, build levels and people (the classic panel's first sections).
import { Eye } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ask } from '@/lib/ask';
import { dateTime, day } from '@/lib/format';
import { studentPortalUrl } from '@/lib/projects';
import { navigate } from '@/lib/router';
import { S, VERBS } from '@/lib/strings';
import { useTeacher } from '@/lib/teacher-data';
import { toast } from '@/lib/toast';
import { openUserView } from '@/lib/user-view';
import { Act, Buttons, Facts, Section, Small, teacherCall, useOnce, type Ctx } from './parts';

const D = S.details;
const DOTS = '••••••••••••••••••';
const REMASK_MS = 30000;
const copy = async (text: string, message: string) => { await navigator.clipboard.writeText(text); toast(message, { ms: 1800 }); };

function noTokenReason(t: Ctx['t']) {
  if (t.kind === 'personal') return D.token.personal;
  if (!t.token_stored) return D.token.notStored;
  if (!t.token_viewable) return D.token.revoked;
  return null;
}

function TokenRow({ ctx }: { ctx: Ctx }) {
  const { t, live, post } = ctx;
  const [shown, setShown] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const owner = useTeacher().data?.staff.role !== 'admin';
  const reason = noTokenReason(t) ?? (owner ? null : D.token.ownerOnly);
  // the old token ends with the press, so it asks first; a project of Google sign-ins has no shared token to renew
  const renew = async () => {
    if (await ask({ title: D.token.renewTitle(t.slug), text: D.token.renewText, confirm: D.token.renewOk, danger: true })) {
      setShown(null);
      await post(`/api/admin/tokens/${t.id}/token/new`, {}, D.token.renewed);
    }
  };
  const renewButton = owner && live && t.kind !== 'personal' ? <Button size="sm" variant="ghost" onClick={renew}>{D.token.renew}</Button> : null;
  if (reason) return <span className="flex flex-wrap items-center gap-2 text-sm text-muted">{t.kind === 'personal' ? reason : `…${String(t.hint ?? '')} · ${reason}`}{renewButton}</span>;
  const fetchToken = async () => (await teacherCall<{ token: string }>(`/api/admin/tokens/${t.id}/token`, 'POST')).token;
  const failed = (e: unknown) => toast((e as Error).message || D.token.failed, { tone: 'danger' });
  const name = t.student_name || t.slug;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <code className="break-all text-xs" aria-live="polite">{shown ?? `mds_${DOTS}${String(t.hint ?? '')}`}</code>
        <Button size="sm" variant="ghost" aria-label={`${shown ? D.token.hide : D.token.show}: ${name}`} onClick={async () => {
          if (shown) { setShown(null); window.clearTimeout(timer.current); return; }
          try { setShown(await fetchToken()); timer.current = window.setTimeout(() => setShown(null), REMASK_MS); } catch (e) { failed(e); }
        }}>{shown ? D.token.hide : D.token.show}</Button>
        <Button size="sm" variant="ghost" aria-label={`${D.token.copy}: ${name}`} onClick={async () => { try { await copy(await fetchToken(), D.token.copied); } catch (e) { failed(e); } }}>{D.token.copy}</Button>
        <Button size="sm" variant="ghost" onClick={async () => {
          try { await copy(D.token.userMessage(await fetchToken(), studentPortalUrl(), String(t.url ?? ''), day(t.expires_at)), D.token.messageCopied); } catch (e) { failed(e); }
        }}>{D.token.message}</Button>
        {renewButton}
      </div>
      {t.token_shown_at ? <Small>{D.token.lastShown(day(t.token_shown_at as number))}</Small> : null}
    </div>
  );
}

export function TokenSection({ ctx }: { ctx: Ctx }) {
  const { t, live } = ctx;
  return (
    <Section title={D.token.title} aside={live ? <Button size="sm" variant="outline" title={D.userView.title} onClick={() => openUserView(t)}><Eye />{D.userView.button}</Button> : null}>
      <Facts rows={[
        [D.token.label, <TokenRow key="t" ctx={ctx} />],
      ]} />
      {!live ? <Small>{D.revokedNote}</Small> : null}
    </Section>
  );
}

const plain = (url: unknown) => String(url ?? '').replace('https://', '').replace(/\/$/, '');

export function PublicNameSection({ ctx }: { ctx: Ctx }) {
  const { t, live, post } = ctx;
  const P = D.publicName;
  const alias = t.alias as string | undefined;
  const save = (name: string, message: string) => post(`/api/admin/tokens/${t.id}/public-name`, { name }, message);
  const choose = async () => {
    const r = await ask({ title: alias ? P.askChange(t.slug) : P.askSet(t.slug), text: P.askText, confirm: alias ? P.confirmChange : P.confirmSet,
      fields: [{ name: 'name', label: P.field, value: alias ?? '', required: true, maxLength: 30, placeholder: P.placeholder }] });
    if (r) await save(r.name.trim().toLowerCase(), P.saved(t.slug));
  };
  const remove = async () => {
    if (await ask({ title: P.removeTitle(alias ?? ''), text: P.removeText(plain(t.url), plain(t.original_url)), confirm: P.removeOk, danger: true })) await save('', P.removed);
  };
  const link = (url: unknown) => <a href={String(url)} target="_blank" rel="noopener" className="text-fg">{plain(url)}</a>;
  return (
    <Section title={P.title} hint={alias ? P.withAlias : P.without}>
      <Facts rows={[[alias ? P.public : P.address, link(t.url)], ...(alias ? [[P.real, link(t.original_url)] as [string, ReactNode]] : [])]} />
      {live ? (
        <Buttons>
          <Act onClick={choose}>{alias ? P.change : P.set}</Act>
          {alias ? <Act onClick={() => copy(String(t.url), P.copied)}>{P.copy}</Act> : null}
          {alias ? <Act danger onClick={remove}>{P.remove}</Act> : null}
        </Buttons>
      ) : null}
    </Section>
  );
}

type Levels = { levels?: string[]; floor: string; ceiling: string; own: { floor?: string; ceiling?: string }; class: { floor: string; ceiling: string };
  report?: { level: string; editor?: string; minutes: number; questions: number; verified?: boolean; gate_errors?: number; at: number } | null };

export function BuildLevelsSection({ ctx }: { ctx: Ctx }) {
  const { t, live, post } = ctx;
  const b = t.build_levels as Levels | undefined;
  if (!b) return null;
  const L = D.levels;
  const name = (id?: string) => (id ? L.names[id] ?? id : '');
  const levels = b.levels ?? Object.keys(L.names);
  const options = (blank?: string): [string, string][] => [...(blank ? [['', blank] as [string, string]] : []), ...levels.map((id) => [id, name(id)] as [string, string])];
  const editProject = async () => {
    const r = await ask({ title: L.projectTitle(t.slug), text: L.projectText(name(b.class.floor), name(b.class.ceiling)), confirm: VERBS.save,
      fields: [{ name: 'floor', label: L.lowest, options: options(L.same), value: b.own.floor ?? '' }, { name: 'ceiling', label: L.highest, options: options(L.same), value: b.own.ceiling ?? '' }] });
    if (r) await post(`/api/admin/tokens/${t.id}/build-levels`, { floor: r.floor, ceiling: r.ceiling }, L.saved);
  };
  const editPlatform = async () => {
    const r = await ask({ title: L.platformTitle, text: L.platformText, confirm: L.savePlatform,
      fields: [{ name: 'floor', label: L.lowest, options: options(), value: b.class.floor }, { name: 'ceiling', label: L.highest, options: options(), value: b.class.ceiling }] });
    if (r) await post('/api/admin/build-levels', { floor: r.floor, ceiling: r.ceiling }, L.platformSaved);
  };
  const rep = b.report;
  return (
    <Section title={L.title} hint={L.text}>
      <Facts rows={[[L.may, L.range(name(b.floor), name(b.ceiling), Boolean(b.own.floor || b.own.ceiling))], [L.last, rep ? L.report(rep, name(rep.level), dateTime(rep.at)) : L.none]]} />
      {live ? <Buttons><Act onClick={editProject}>{L.editProject}</Act><Act onClick={editPlatform}>{L.editPlatform}</Act></Buttons> : null}
    </Section>
  );
}

type Person = { sub: string; name?: string; email?: string; status?: string; since?: number };
type People = { members: Person[]; invites: string[]; limit: number; signin?: string; result?: Parameters<typeof D.people.added>[0] };

export function PeopleSection({ ctx }: { ctx: Ctx }) {
  const { t, live } = ctx;
  const P = D.people;
  const people = useOnce(() => teacherCall<People>(`/api/admin/tokens/${t.id}/people`), [t.id]);
  const [data, setRaw] = useState<People | null>(null);
  const setData = (d: People) => setRaw({ ...d, members: d.members ?? [], invites: d.invites ?? [], limit: d.limit ?? 0 });
  useEffect(() => { if (people.data) setData(people.data); }, [people.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownData = data ?? (people.failed ? { members: [], invites: [], limit: 0 } : null);
  const title = t.student_name || t.slug;
  const add = async () => {
    const r = await ask({ title: P.addTitle(title), text: P.addText, confirm: P.addOk, fields: [{ name: 'emails', label: P.emails, placeholder: P.emailsPlaceholder, required: true }] });
    if (!r) return;
    try {
      const out = await teacherCall<People>(`/api/admin/tokens/${t.id}/people`, 'POST', { emails: r.emails });
      setData(out);
      if (out.result) toast(P.added(out.result));
    } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };
  const remove = async (who: Record<string, string>, label: string) => {
    if (!(await ask({ title: P.removeTitle(label), text: P.removeText, confirm: P.remove, danger: true }))) return;
    try { setData(await teacherCall<People>(`/api/admin/tokens/${t.id}/people/remove`, 'POST', who)); toast(P.removed); } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };
  const count = shownData ? shownData.members.length + shownData.invites.length : 0;
  return (
    <Section title={P.title} hint={P.text}>
      {!shownData ? <Small>{S.empty.loading}</Small> : (
        <>
          {shownData.signin === 'token-only' ? (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-warning/40 px-3 py-2 text-sm text-warning" role="status">
              {P.googleOff}<Button size="sm" variant="outline" onClick={() => navigate('/admin/settings/google')}>{P.googleSettings}</Button>
            </div>
          ) : null}
          <Small>{count ? P.count(shownData.members.length, shownData.invites.length, shownData.limit) : P.nobody}</Small>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {shownData.members.map((p) => (
              <li key={p.sub} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="min-w-0"><strong>{p.name || p.email || p.sub}</strong> <span className="text-muted">{p.email}</span>
                  {p.status === 'disabled' ? <Badge tone="danger" className="ml-1.5">{P.off}</Badge> : null}
                  {p.since ? <span className="text-xs text-muted">{P.since(day(p.since))}</span> : null}</span>
                <Act danger onClick={() => remove({ sub: p.sub }, p.name || p.email || P.thisPerson)}>{P.remove}</Act>
              </li>
            ))}
            {shownData.invites.map((email) => (
              <li key={email} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="min-w-0"><strong>{email}</strong> <Badge tone="warning">{P.invited}</Badge></span>
                <Act onClick={() => remove({ email }, email)}>{P.withdraw}</Act>
              </li>
            ))}
          </ul>
        </>
      )}
      <Buttons>
        <Button size="sm" variant="primary" disabled={!live} onClick={add}>{P.add}</Button>
        {count && live ? <Act onClick={() => copy(P.inviteText(title, studentPortalUrl()), P.inviteCopied)}>{P.invite}</Act> : null}
      </Buttons>
    </Section>
  );
}
