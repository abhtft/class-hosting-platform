// The Projects dialogs: a new project (and its token, shown once here and later from the project), extend one or many, and revoke.
import { Copy } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent } from '@/components/ui/dialog';
import { Input, Label, Select } from '@/components/ui/input';
import { day } from '@/lib/format';
import { DURATIONS, createProject, extendProject, revokeProject, studentPortalUrl } from '@/lib/projects';
import { S, VERBS } from '@/lib/strings';
import type { Token } from '@/lib/teacher-data';
import { toast } from '@/lib/toast';

const P = S.projects;

function FormDialog({ open, onOpenChange, title, description, submit, danger, busy, onSubmit, children }: {
  open: boolean; onOpenChange: (v: boolean) => void; title: string; description?: string; submit: string; danger?: boolean; busy?: boolean; onSubmit: () => void; children?: ReactNode;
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

export async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(P.create.copied, { ms: 1800 });
  } catch (e) {
    toast((e as Error).message, { tone: 'danger' });
  }
}

export function CreateDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (v: boolean) => void; onDone: () => void }) {
  const C = P.create;
  const [days, setDays] = useState('30');
  const [custom, setCustom] = useState('45');
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ token: string; item: Token } | null>(null);
  useEffect(() => { if (open) { setDays('30'); setCustom('45'); setName(''); setSlug(''); setCreated(null); } }, [open]);

  const run = async () => {
    const n = Number(days === 'custom' ? custom : days);
    if (!Number.isInteger(n) || n < 1 || n > 365) { toast(C.customDays, { tone: 'danger' }); return; }
    setBusy(true);
    try {
      const out = await createProject({ days: n, student_name: name.trim() || undefined, slug: slug.trim() || undefined });
      setCreated(out);
      onDone();
    } catch (e) {
      toast((e as Error).message, { tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  if (created) {
    const who = created.item.student_name || created.item.slug;
    const message = C.message(created.token, studentPortalUrl(), String(created.item.url ?? ''), day(created.item.expires_at));
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent title={C.createdTitle(who)} description={C.createdText}>
          <code className="block break-all rounded-md border border-border bg-surface-2 p-3 font-mono text-sm" data-testid="new-token">{created.token}</code>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button variant="primary" onClick={() => copy(created.token)}><Copy />{C.copyToken}</Button>
            <Button onClick={() => copy(message)}><Copy />{C.copyMessage}</Button>
            <DialogClose asChild><Button variant="ghost">{VERBS.close}</Button></DialogClose>
          </div>
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={C.title} description={C.text} submit={VERBS.create} busy={busy} onSubmit={run}>
      <Label>{C.days}
        <Select value={days} onChange={(e) => setDays(e.target.value)}>
          {DURATIONS.map((d) => <option key={d} value={d}>{C.daysOption(d)}</option>)}
          <option value="custom">{C.custom}</option>
        </Select>
      </Label>
      {days === 'custom' ? <Label>{C.customDays}<Input type="number" min={1} max={365} step={1} value={custom} onChange={(e) => setCustom(e.target.value)} required /></Label> : null}
      <Label>{C.name}<Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" /></Label>
      <Label>{C.slug}<Input value={slug} onChange={(e) => setSlug(e.target.value)} maxLength={30} autoComplete="off" aria-describedby="slug-hint" />
        <span id="slug-hint" className="text-xs font-normal text-muted">{C.slugHint}</span>
      </Label>
    </FormDialog>
  );
}

export function ExtendDialog({ projects, onOpenChange, onDone }: { projects: Token[]; onOpenChange: (v: boolean) => void; onDone: () => void }) {
  const E = P.extend;
  const [days, setDays] = useState('7');
  const [busy, setBusy] = useState(false);
  const open = projects.length > 0;
  useEffect(() => { if (open) setDays('7'); }, [open]);
  const run = async () => {
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > 365) return;
    setBusy(true);
    const results = await Promise.allSettled(projects.map((t) => extendProject(t.id, n)));
    setBusy(false);
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    const bad = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (ok) toast(E.done(ok), { tone: 'success' });
    if (bad) toast((bad.reason as Error).message, { tone: 'danger' });
    onOpenChange(false);
    onDone();
  };
  const what = projects.length === 1 ? projects[0].slug : P.bulk.selected(projects.length);
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={E.title(what)} description={E.text} submit={VERBS.extend} busy={busy} onSubmit={run}>
      <Label>{E.days}<Input type="number" min={1} max={365} step={1} value={days} onChange={(e) => setDays(e.target.value)} required autoFocus /></Label>
    </FormDialog>
  );
}

export function RevokeDialog({ project, onOpenChange, onDone }: { project: Token | null; onOpenChange: (v: boolean) => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!project) return;
    setBusy(true);
    try {
      await revokeProject(project.id);
      toast(P.revoke.done, { tone: 'success' });
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast((e as Error).message, { tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormDialog open={!!project} onOpenChange={onOpenChange} title={P.revoke.title(project?.slug ?? '')} description={P.revoke.text} submit={VERBS.revoke} danger busy={busy} onSubmit={run} />
  );
}
