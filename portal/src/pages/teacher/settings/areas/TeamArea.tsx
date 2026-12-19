// Settings > Team files (the classic Projects tab, native): source files users share through the platform. A list of team and personal
// projects; one opens with its files (Open), history (Put back), members, Freeze, catalogue, clean up and Delete.
import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ask } from '@/lib/ask';
import { day, num } from '@/lib/format';
import { S, VERBS } from '@/lib/strings';
import { useTeacher } from '@/lib/teacher-data';
import { toast } from '@/lib/toast';
import { Act, Buttons, Small, mb, teacherCall, useOnce } from '../../projects/details/parts';
import { Area, Tiles, byLabel } from './common';

const T = S.areas.team;
const PROJ = '/api/admin/projects';
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the project records come from the API as they are
const memberList = (text: string) => text.split(/[\s,]+/).map((m) => m.trim()).filter(Boolean);
const sizeText = (bytes: number) => (bytes === 0 ? '0 MB' : `${mb(bytes)} MB`);

function Detail({ refId, onBack }: { refId: string; onBack: () => void }) {
  const res = useOnce(() => teacherCall<Any>(`${PROJ}/${refId}`), [refId]);
  const act = async (path: string, method: string, body: unknown, message: string) => {
    try { const out = await teacherCall<Any>(path, method, body); if (message) toast(message, { tone: 'success' }); res.reload(); return out; } catch (e) { toast((e as Error).message, { tone: 'danger' }); return null; }
  };
  return (
    <Area data={res.data} failed={res.error || undefined}>
      {(d) => {
        const p = { ...d.project, ref: refId };
        const team = p.kind === 'team';
        const editMembers = async () => {
          const r = await ask({ title: T.membersTitle(p.title), text: T.membersText, confirm: VERBS.save, fields: [{ name: 'members', label: T.membersLabel, required: true, value: p.members.join(', '), maxLength: 600 }] });
          if (r) await act(`${PROJ}/${p.ref}`, 'POST', { members: memberList(r.members) }, T.membersSaved);
        };
        const remove = async () => {
          const r = await ask({ title: T.deleteTitle(p.title), text: T.deleteText(p.files), confirm: T.deleteOk, danger: true, fields: [{ name: 'confirm', label: T.typeName(p.name), required: true, placeholder: p.name, maxLength: 60 }] });
          if (!r) return;
          if (r.confirm.trim() !== p.name) { toast(T.mismatch); return; }
          try { await teacherCall(`${PROJ}/${p.ref}`, 'DELETE'); toast(T.deletedDone, { tone: 'success' }); onBack(); } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
        };
        const openFile = async (path: string) => {
          const win = window.open('about:blank', '_blank');
          try {
            const out = await teacherCall<Any>(`${PROJ}/${p.ref}/file`, 'POST', { path });
            const url = out.files?.[path]?.url;
            if (win && typeof url === 'string' && /^https:\/\//.test(url)) win.location.href = url; else win?.close();
          } catch (e) { win?.close(); toast((e as Error).message, { tone: 'danger' }); }
        };
        const putBack = async (path: string, rev: number) => {
          if (await ask({ title: T.putBackTitle, text: T.putBackText(path, rev), confirm: T.putBackOk })) await act(`${PROJ}/${p.ref}/restore`, 'POST', { path, rev }, T.putBackDone);
        };
        return (
          <div className="flex flex-col gap-4">
            <div><Button size="sm" variant="ghost" onClick={onBack}><ArrowLeft />{T.back}</Button></div>
            <div><h2 className="m-0 text-base font-semibold">{team ? p.title : T.personal(p.name)}</h2><Small>{team ? T.members(p.members.join(', ')) : T.onlyUser}</Small></div>
            <Tiles items={[[T.revision, String(p.rev), p.frozen ? T.frozen : T.open], [T.filesTile, num(p.files), T.of(num(p.limits.files))], [T.size, sizeText(p.bytes), T.of(`${p.limits.project_mb} MB`)], [T.stored, sizeText(p.stored), T.allUploads]]} />
            <Buttons>
              {team ? <Act onClick={editMembers}>{T.membersButton}</Act> : null}
              <Act onClick={() => act(`${PROJ}/${p.ref}`, 'POST', { frozen: !p.frozen }, p.frozen ? T.unfrozenDone : T.frozenDone)}>{p.frozen ? T.unfreeze : T.freeze}</Act>
              {team ? <Act onClick={() => act(`${PROJ}/${p.ref}`, 'POST', { catalogue: !p.catalogue }, p.catalogue ? T.unlisted : T.listed)}>{p.catalogue ? T.unlist : T.list}</Act> : null}
              <Act onClick={async () => { const out = await act(`${PROJ}/${p.ref}/compact`, 'POST', {}, ''); if (out) toast(T.compacted(sizeText(out.freed_bytes)), { tone: 'success' }); }}>{T.compact}</Act>
              <Act danger onClick={remove}>{T.delete}</Act>
            </Buttons>
            <section className="flex flex-col gap-2">
              <h3 className="m-0 text-sm font-semibold">{T.files}</h3>
              {(d.files as Any[]).length ? <Card><ul className="m-0 list-none divide-y divide-border p-0">
                {(d.files as Any[]).map((f) => (
                  <li key={f.path} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                    <div className="min-w-0"><code className="break-all text-sm">{f.path}</code><Small>{T.fileLine(sizeText(f.size), byLabel(f.by), f.rev, f.ts ? day(f.ts) : '')}</Small></div>
                    <Act onClick={() => openFile(f.path)}>{T.openFile}</Act>
                  </li>
                ))}
              </ul></Card> : <Small>{T.noFiles}</Small>}
            </section>
            <section className="flex flex-col gap-2">
              <h3 className="m-0 text-sm font-semibold">{T.history}</h3>
              {(d.history as Any[]).length ? <Card><ul className="m-0 list-none divide-y divide-border p-0">
                {(d.history as Any[]).map((r) => (
                  <li key={r.rev} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                    <div className="min-w-0"><span className="text-sm">{T.revLine(r.rev, byLabel(r.by), r.label ?? '')}</span>
                      <Small>{`${day(r.ts)} · ${(r.changes as Any[]).map((c) => `${c.op === 'delete' ? T.deleted : ''}${c.path}`).join(', ').slice(0, 240)}`}</Small></div>
                    {r.changes.length === 1 ? <Act onClick={() => putBack(r.changes[0].path, r.rev)}>{T.putBack}</Act> : null}
                  </li>
                ))}
              </ul></Card> : <Small>{T.noHistory}</Small>}
            </section>
          </div>
        );
      }}
    </Area>
  );
}

export function TeamArea() {
  const teacher = useTeacher();
  const res = useOnce(() => teacherCall<Any>(PROJ), []);
  const [open, setOpen] = useState<string | null>(null);
  if (open) return <Detail refId={open} onBack={() => { setOpen(null); res.reload(); }} />;
  const create = async () => {
    const names = (teacher.data?.tokens ?? []).map((t) => t.slug).join(', ');
    const r = await ask({ title: T.newTitle, text: T.newText, confirm: T.create, fields: [
      { name: 'id', label: T.id, required: true, placeholder: T.idPlaceholder, maxLength: 40 },
      { name: 'title', label: T.title, placeholder: T.titlePlaceholder, maxLength: 80 },
      { name: 'members', label: T.membersField(names), placeholder: T.membersPlaceholder, maxLength: 600 }] });
    if (!r) return;
    try { await teacherCall(PROJ, 'POST', { id: r.id.trim(), title: r.title.trim(), members: memberList(r.members) }); toast(T.created, { tone: 'success' }); res.reload(); } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };
  return (
    <Area data={res.data} failed={res.error || undefined}>
      {(d) => (
        <div className="flex flex-col gap-4">
          <Small>{T.intro}</Small>
          <div><Button size="sm" variant="primary" onClick={create}>{T.add}</Button></div>
          {(d.projects as Any[]).length ? (
            <Card><ul className="m-0 list-none divide-y divide-border p-0">
              {(d.projects as Any[]).map((p) => (
                <li key={p.ref}>
                  <button type="button" className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left hover:bg-surface-2" onClick={() => setOpen(p.ref)}>
                    <span className="min-w-0"><span className="block font-medium">{p.kind === 'team' ? p.title : T.personal(p.name)}</span>
                      <span className="block text-xs text-muted">{T.line(p.kind === 'team' ? T.team(p.members.join(', ')) : T.one, p.rev, p.files, sizeText(p.bytes), p.updated_at ? day(p.updated_at) : '')}</span></span>
                    {p.frozen ? <Badge tone="outline">{T.frozen}</Badge> : null}
                  </button>
                </li>
              ))}
            </ul></Card>
          ) : <Small>{T.none}</Small>}
        </div>
      )}
    </Area>
  );
}
