// The Leads screen's small dialogs: forget a person everywhere, the notice on every card, and a tag for many leads at once.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent } from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api';
import type { LeadsData } from '@/lib/leads';
import { S, VERBS } from '@/lib/strings';
import { toast } from '@/lib/toast';

function FormDialog({ open, onOpenChange, title, description, submit, danger, busy, onSubmit, children }: {
  open: boolean; onOpenChange: (v: boolean) => void; title: string; description?: string; submit: string; danger?: boolean; busy?: boolean;
  onSubmit: () => void; children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={title} description={description}>
        <form className="flex flex-col gap-4" onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit(); }}>
          {children}
          <div className="flex justify-end gap-2">
            <DialogClose asChild><Button type="button" variant="ghost">{VERBS.cancel}</Button></DialogClose>
            <Button type="submit" variant={danger ? 'danger' : 'primary'} disabled={busy}>{submit}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ForgetDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (v: boolean) => void; onDone: () => void }) {
  const F = S.leads.forget;
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setPhone(''); setEmail(''); } }, [open]);
  const run = async () => {
    if (!phone.trim() && !email.trim()) { toast(F.need, { tone: 'danger' }); return; }
    setBusy(true);
    try {
      const { deleted } = await api<{ deleted: number }>('/api/admin/leads/forget', { method: 'POST', body: { phone, email }, role: 'teacher' });
      toast(S.leads.toast.forgotten(deleted), { tone: 'success' });
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast((e as Error).message, { tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={F.title} description={F.text} submit={F.confirm} danger busy={busy} onSubmit={run}>
      <Label>{F.phone}<Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={20} autoComplete="off" /></Label>
      <Label>{F.email}<Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={120} autoComplete="off" /></Label>
    </FormDialog>
  );
}

export function NoticeDialog({ open, onOpenChange, current, onDone }: { open: boolean; onOpenChange: (v: boolean) => void; current: LeadsData['class']; onDone: () => void }) {
  const N = S.leads.notice;
  const [institute, setInstitute] = useState('');
  const [privacy, setPrivacy] = useState('');
  const [marketing, setMarketing] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) { setInstitute(current?.institute ?? ''); setPrivacy(current?.privacy_url ?? ''); setMarketing(!!current?.marketing); }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- filled once when it opens: the minute's refresh must not wipe what is being typed
  const run = async () => {
    setBusy(true);
    try {
      await api('/api/admin/leads/settings', { method: 'POST', body: { institute, privacy_url: privacy, marketing }, role: 'teacher' });
      toast(S.leads.toast.noticeSaved, { tone: 'success' });
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast((e as Error).message, { tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={N.title} description={N.text} submit={VERBS.save} busy={busy} onSubmit={run}>
      <Label>{N.institute}<Input value={institute} onChange={(e) => setInstitute(e.target.value)} maxLength={80} /></Label>
      <Label>{N.privacy}<Input type="url" value={privacy} onChange={(e) => setPrivacy(e.target.value)} maxLength={200} placeholder="https://" /></Label>
      <label className="flex items-center justify-between gap-3 text-sm font-medium">
        {N.marketing}
        <Switch checked={marketing} onCheckedChange={setMarketing} />
      </label>
    </FormDialog>
  );
}

export function TagDialog({ open, onOpenChange, count, onTag }: { open: boolean; onOpenChange: (v: boolean) => void; count: number; onTag: (tag: string) => void }) {
  const B = S.leads.bulk;
  const [tag, setTag] = useState('');
  useEffect(() => { if (open) setTag(''); }, [open]);
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={B.tagTitle(count)} submit={B.addTag}
      onSubmit={() => { const t = tag.trim().toLowerCase(); if (t) { onTag(t); onOpenChange(false); } }}>
      <Label>
        {B.tagLabel}
        <Input value={tag} onChange={(e) => setTag(e.target.value)} maxLength={30} autoFocus aria-describedby="bulk-tag-hint" />
        <span id="bulk-tag-hint" className="text-xs font-normal text-muted">{B.tagHint}</span>
      </Label>
    </FormDialog>
  );
}
