// Make live, the versions and Bring back (docs/PREVIEW.md), native (the classic web/releases.js). One section in two places: a user's project in My projects
// (base /api/student/google/sites/{id}, role 'user') and the owner's project details (base /api/admin/tokens/{id}, role 'teacher').
// The portal token never reaches these routes: an editor's AI can publish previews, only a person makes them live. With previews on this is the only
// way a live site's code changes, so there is no switch to turn it off. When no version holds what is live today, the same press saves it first.
import { useState, type MouseEvent } from 'react';
import { Copy } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent } from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import { api } from '@/lib/api';
import type { Role } from '@/lib/session';
import type { Release, ReleaseVersion } from '@/lib/student';
import { S, VERBS } from '@/lib/strings';
import { toast } from '@/lib/toast';

const R = S.student.release;
const C = R.confirm;
type Full = Release & { request?: { at?: number; parts?: string[] } | null };
type Ask = { key: keyof typeof C; path: string; body: Record<string, unknown>; text: string; note?: boolean; danger?: boolean; live?: boolean }; // live: it changes the live site
const when = (s?: number) => (s ? new Date(s * 1000).toLocaleString('en-IN') : '');
const partList = (v: ReleaseVersion) => (v.parts || []).map((p) => R.partNames[p] ?? p).join(R.and);
const about = (v: ReleaseVersion) => [when(v.at), v.who ? R.by(v.who) : '', v.approved_by ? R.approvedBy(v.approved_by) : '', partList(v), v.from ? R.copyOf(v.from) : '', v.saved ? R.savedAsIs : '', v.copied ? R.broughtIn : ''].filter(Boolean).join(' · ');
const shown = (url?: string) => String(url || '').replace('https://', '').replace(/\/$/, '');

export function ReleaseSection({ release, base, role, who, onChanged }: { release?: Full | null; base: string; role: Role; who: 'user' | 'admin'; onChanged: () => void }) {
  const [asking, setAsking] = useState<Ask | null>(null);
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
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
    setBusy(true);
    try {
      if (a.live && r.save_first) { toast(R.savingFirst); await api(`${base}/live/save`, { method: 'POST', body: {}, role }); }
      await api(`${base}${a.path}`, { method: 'POST', body: a.note ? { ...a.body, note } : a.body, role });
      toast(C[a.key].done, { tone: 'success' });
      onChanged();
    } catch (e) { toast((e as Error).message || S.errors.generic, { tone: 'danger' }); } finally { setBusy(false); }
  };
  const ask = (a: Ask) => { setNote(''); setAsking(a); };
  const openPreview = async (e: MouseEvent<HTMLAnchorElement>) => {
    if (!r.preview_url || !r.has_live || r.has_preview) return;
    e.preventDefault();
    if (busy) return;
    const tab = typeof window.open === 'function' ? window.open('about:blank', '_blank') : null;
    setBusy(true);
    toast(R.seedingPreview);
    try {
      await api(`${base}/live/save`, { method: 'POST', body: {}, role });
      onChanged();
      if (tab) { tab.opener = null; tab.location.href = r.preview_url; } else { window.open?.(r.preview_url, '_blank', 'noopener'); }
    } catch (err) {
      tab?.close();
      toast((err as Error).message || S.errors.generic, { tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  const copyPreview = async () => {
    if (!r.preview_url) return;
    try { await navigator.clipboard.writeText(r.preview_url); toast(R.copied, { ms: 1800 }); }
    catch (err) { toast((err as Error).message || S.errors.generic, { tone: 'danger' }); }
  };
  const versions = r.history || [];
  const last = versions[0];
  const dialog = asking ? C[asking.key] : null;
  return (
    <section className="flex flex-col gap-1.5 border-t border-border pt-3 text-sm" aria-label={R.title}>
      <span className="text-xs font-medium text-muted">{R.title}</span>
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <span>{R.preview} <a href={r.preview_url} target="_blank" rel="noopener" className="text-fg" onClick={openPreview}>{shown(r.preview_url)}</a></span>
        {r.preview_url ? <Button size="sm" variant="ghost" aria-label={R.copyPreview} onClick={copyPreview}><Copy className="size-3.5" aria-hidden="true" /></Button> : null}
      </span>
      <span className="text-xs text-muted">{R.rule}</span>
      {last ? <span className="text-xs text-muted">{R.last(when(last.at))}</span> : null}
      {r.preview_is_newer ? <span>{R.newer}</span> : null}
      {r.approval_required ? <span className="text-xs text-muted">{admin ? R.approvalAdmin : R.approvalUser}</span> : null}
      {r.request ? <span>{admin ? R.askedAdmin(when(r.request.at)) : R.askedUser(when(r.request.at))}</span> : null}
      {r.declined && !r.request && !admin ? <span>{R.declined(r.declined.note ?? '')}</span> : null}
      {admin && r.request ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="primary" disabled={busy} onClick={() => ask({ key: 'approve', path: '/live/approve', live: true, body: { confirm: true }, text: C.approve.text(requested) })}>{R.approve}</Button>
          <Button size="sm" variant="outline" onClick={() => ask({ key: 'decline', path: '/live/decline', body: {}, text: C.decline.text, note: true, danger: true })}>{R.decline}</Button>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" disabled={!r.can_make_live || busy}
          onClick={() => ask(asks ? { key: 'ask', path: '/live', body: { confirm: true }, text: C.ask.text(parts, shown(r.preview_url)) } : { key: 'live', path: '/live', live: true, body: { confirm: true }, text: C.live.text(parts, shown(r.preview_url)) })}>
          {asks ? (r.request ? R.askAgain : R.ask) : R.makeLive}
        </Button>
        {versions.length ? <Button size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>{R.versions(versions.length)}</Button> : null}
        {admin ? (
          <Button size="sm" variant="ghost" onClick={() => ask(r.approval_required
            ? { key: 'approvalOff', path: '/release-approval', body: { required: false }, text: C.approvalOff.text }
            : { key: 'approvalOn', path: '/release-approval', body: { required: true }, text: C.approvalOn.text })}>{r.approval_required ? R.approvalOff : R.approvalOn}</Button>
        ) : null}
      </div>
      {open && versions.length ? (
        <div className="flex flex-col gap-1">
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {versions.map((v) => (
              <li key={v.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="flex min-w-0 flex-col">
                  <span className="flex items-center gap-2 font-medium">{R.version(v.version)}{v.live ? <Badge tone="success">{R.liveNow}</Badge> : null}</span>
                  <span className="text-xs text-muted">{about(v)}</span>
                </span>
                {v.live ? null : (
                  <Button size="sm" variant="outline" disabled={busy} aria-label={R.bringBackOne(v.version)}
                    onClick={() => ask({ key: 'bringBack', path: '/live/bring-back', live: true, body: { version: v.id, confirm: true }, text: C.bringBack.text(v.version, when(v.at)) })}>{R.bringBack}</Button>
                )}
              </li>
            ))}
          </ul>
          <span className="text-xs text-muted">{R.versionsRule(r.keeps ?? versions.length)}</span>
        </div>
      ) : null}
      <Dialog open={Boolean(asking)} onOpenChange={(o) => { if (!o) setAsking(null); }}>
        {asking && dialog ? (
          <DialogContent title={dialog.title} description={asking.live && r.save_first ? `${asking.text} ${R.saveFirst}` : asking.text}>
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
