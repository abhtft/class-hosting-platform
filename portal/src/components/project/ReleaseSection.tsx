// Make live and Undo (docs/PREVIEW.md), native (the classic web/releases.js). One section in two places: a user's project in My projects
// (base /api/student/google/sites/{id}, role 'user') and the owner's project details (base /api/admin/tokens/{id}, role 'teacher').
// The portal token never reaches these routes: an editor's AI can publish previews, only a person makes them live.
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent } from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import { api } from '@/lib/api';
import type { Role } from '@/lib/session';
import type { Release } from '@/lib/student';
import { S, VERBS } from '@/lib/strings';
import { toast } from '@/lib/toast';

const R = S.student.release;
const C = R.confirm;
type Full = Release & { can_undo?: boolean; history?: { at?: number }[]; request?: { at?: number; parts?: string[] } | null };
type Ask = { key: keyof typeof C; path: string; body: Record<string, unknown>; text: string; note?: boolean; danger?: boolean };
const when = (s?: number) => (s ? new Date(s * 1000).toLocaleString('en-IN') : '');
const shown = (url?: string) => String(url || '').replace('https://', '').replace(/\/$/, '');

export function ReleaseSection({ release, base, role, who, onChanged }: { release?: Full | null; base: string; role: Role; who: 'user' | 'admin'; onChanged: () => void }) {
  const [asking, setAsking] = useState<Ask | null>(null);
  const [note, setNote] = useState('');
  const r = release;
  if (!r || !r.available) return null;
  const admin = who === 'admin';
  const asks = Boolean(r.approval_required) && !admin; // with approval on, a user's Make live becomes a request
  const parts = Object.keys(r.candidate || {}).join(R.and) || R.previewWord;
  const requested = (r.request?.parts || []).join(R.and) || R.previewWord;
  const run = async () => {
    if (!asking) return;
    const a = asking;
    setAsking(null);
    try {
      await api(`${base}${a.path}`, { method: 'POST', body: a.note ? { ...a.body, note } : a.body, role });
      toast(C[a.key].done, { tone: 'success' });
      onChanged();
    } catch (e) { toast((e as Error).message || S.errors.generic, { tone: 'danger' }); }
  };
  const open = (a: Ask) => { setNote(''); setAsking(a); };
  const last = (r.history || [])[0];
  const dialog = asking ? C[asking.key] : null;
  return (
    <section className="flex flex-col gap-1.5 border-t border-border pt-3 text-sm" aria-label={R.title}>
      <span className="text-xs font-medium text-muted">{R.title}</span>
      <span>{R.preview} <a href={r.preview_url} target="_blank" rel="noopener" className="text-fg">{shown(r.preview_url)}</a></span>
      <span className="text-xs text-muted">{r.preview_first ? R.firstOn : R.firstOff}</span>
      {last ? <span className="text-xs text-muted">{R.last(when(last.at))}</span> : null}
      {r.preview_is_newer ? <span>{R.newer}</span> : null}
      {r.approval_required ? <span className="text-xs text-muted">{admin ? R.approvalAdmin : R.approvalUser}</span> : null}
      {r.request ? <span>{admin ? R.askedAdmin(when(r.request.at)) : R.askedUser(when(r.request.at))}</span> : null}
      {r.declined && !r.request && !admin ? <span>{R.declined(r.declined.note ?? '')}</span> : null}
      {admin && r.request ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="primary" onClick={() => open({ key: 'approve', path: '/live/approve', body: { confirm: true }, text: C.approve.text(requested) })}>{R.approve}</Button>
          <Button size="sm" variant="outline" onClick={() => open({ key: 'decline', path: '/live/decline', body: {}, text: C.decline.text, note: true, danger: true })}>{R.decline}</Button>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" disabled={!r.can_make_live}
          onClick={() => open(asks ? { key: 'ask', path: '/live', body: { confirm: true }, text: C.ask.text(parts, shown(r.preview_url)) } : { key: 'live', path: '/live', body: { confirm: true }, text: C.live.text(parts, shown(r.preview_url)) })}>
          {asks ? (r.request ? R.askAgain : R.ask) : R.makeLive}
        </Button>
        <Button size="sm" variant="outline" disabled={!r.can_undo} onClick={() => open({ key: 'undo', path: '/live/undo', body: { confirm: true }, text: C.undo.text, danger: true })}>{R.undo}</Button>
        {admin || !r.approval_required ? (
          <Button size="sm" variant="ghost" onClick={() => open(r.preview_first
            ? { key: 'firstOff', path: '/release-mode', body: { preview_first: false }, text: C.firstOff.text, danger: true }
            : { key: 'firstOn', path: '/release-mode', body: { preview_first: true }, text: C.firstOn.text })}>{r.preview_first ? R.firstTurnOff : R.firstTurnOn}</Button>
        ) : null}
        {admin ? (
          <Button size="sm" variant="ghost" onClick={() => open(r.approval_required
            ? { key: 'approvalOff', path: '/release-approval', body: { required: false }, text: C.approvalOff.text }
            : { key: 'approvalOn', path: '/release-approval', body: { required: true }, text: C.approvalOn.text })}>{r.approval_required ? R.approvalOff : R.approvalOn}</Button>
        ) : null}
      </div>
      <Dialog open={Boolean(asking)} onOpenChange={(o) => { if (!o) setAsking(null); }}>
        {asking && dialog ? (
          <DialogContent title={dialog.title} description={asking.text}>
            {asking.note ? <Label className="mb-3">{C.decline.note}<Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></Label> : null}
            <div className="flex justify-end gap-2">
              <DialogClose asChild><Button variant="ghost">{VERBS.cancel}</Button></DialogClose>
              <Button variant={asking.danger ? 'danger' : 'primary'} onClick={run}>{dialog.ok}</Button>
            </div>
          </DialogContent>
        ) : null}
      </Dialog>
    </section>
  );
}
