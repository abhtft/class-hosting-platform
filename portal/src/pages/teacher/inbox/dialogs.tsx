// The Inbox's answer dialogs: each asks only what the server needs (a duration, a value, a reason or a reply) and sends it.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent } from '@/components/ui/dialog';
import { Input, Label, Select, Textarea } from '@/components/ui/input';
import { num } from '@/lib/format';
import {
  approveLive, approveSetting, approveTime, declineLive, denySetting, denyTime, durationOptions, feedbackReply, originalDays, rejectAccess, type InboxRow,
} from '@/lib/inbox';
import { S, VERBS } from '@/lib/strings';
import { toast } from '@/lib/toast';

export type DialogMode = 'approve' | 'decline' | 'reply';
const I = S.inbox;

function FormDialog({ title, description, submit, danger, busy, onSubmit, onClose, children }: {
  title: string; description?: string; submit: string; danger?: boolean; busy?: boolean; onSubmit: () => void; onClose: () => void; children?: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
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

type Spec = { title: string; description?: string; submit: string; danger?: boolean; field?: 'days' | 'value' | 'reason' | 'note' | 'reply'; send: (v: string) => Promise<unknown>; done: string };

/** What the dialog asks and sends for one row and one answer. */
export function specFor(row: InboxRow, mode: DialogMode): Spec | null {
  const s = row.source ?? {};
  if (row.kind === 'time') {
    if (mode === 'approve') return { title: I.time.title(row.slug), description: I.time.text, submit: VERBS.approve, field: 'days', send: (v) => approveTime(s.id, Number(v)), done: I.time.approved };
    if (mode === 'decline') return { title: I.time.declineTitle(row.slug), description: I.time.declineText, submit: VERBS.decline, danger: true, field: 'reason', send: (v) => denyTime(s.id, v), done: I.declined };
  }
  if (row.kind === 'setting') {
    const label = String(s.label || row.what);
    const isSwitch = s.kind === 'switch';
    if (mode === 'approve') return {
      title: I.setting.title(row.slug, label), description: isSwitch ? I.setting.switchText : I.setting.valueText, submit: VERBS.approve, field: isSwitch ? undefined : 'value',
      send: (v) => approveSetting(s.token_id, s.request.id, isSwitch ? undefined : Number(v)), done: I.setting.approved,
    };
    if (mode === 'decline') return { title: I.setting.declineTitle(row.slug, label), description: I.setting.declineText, submit: VERBS.decline, danger: true, field: 'reason', send: (v) => denySetting(s.token_id, s.request.id, v), done: I.declined };
  }
  if (row.kind === 'live') {
    if (mode === 'approve') return { title: I.live.title(row.slug), description: I.live.text, submit: VERBS.makeLive, send: () => approveLive(s.id), done: I.live.approved };
    if (mode === 'decline') return { title: I.live.declineTitle(row.slug), description: I.live.declineText, submit: VERBS.decline, danger: true, field: 'note', send: (v) => declineLive(s.id, v), done: I.declined };
  }
  if (row.kind === 'project' && mode === 'decline') {
    return { title: I.project.declineTitle, description: I.project.declineText, submit: VERBS.decline, danger: true, field: 'note', send: (v) => rejectAccess(s.id, v), done: I.declined };
  }
  if (row.kind === 'feedback' && mode === 'reply') {
    return { title: I.feedback.replyTitle(row.who), description: I.feedback.replyText, submit: I.feedback.replyLabel, field: 'reply', send: (v) => feedbackReply(s.id, v), done: I.feedback.sent };
  }
  return null;
}

function initialValue(row: InboxRow, field: Spec['field']) {
  const s = row.source ?? {};
  if (field === 'days') return String(s.regen?.days || originalDays(s));
  if (field === 'value') return String(s.request?.value ?? s.current ?? '');
  if (field === 'reply') return String(s.reply?.text ?? '');
  return '';
}

export function AnswerDialog({ row, mode, onClose, onDone }: { row: InboxRow; mode: DialogMode; onClose: () => void; onDone: () => void }) {
  const spec = specFor(row, mode);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setValue(initialValue(row, spec?.field)); }, [row, spec?.field]);
  if (!spec) return null;
  const s = row.source ?? {};
  const run = async () => {
    if (spec.field === 'reply' && !value.trim()) return;
    if (spec.field === 'value') {
      const n = Number(value);
      if (!Number.isFinite(n) || (s.minimum !== undefined && n < s.minimum) || (s.maximum !== undefined && n > s.maximum) || (s.integer && !Number.isInteger(n))) {
        toast(I.setting.value(String(s.minimum ?? ''), String(s.maximum ?? '')), { tone: 'danger' });
        return;
      }
    }
    setBusy(true);
    try {
      await spec.send(value.trim());
      toast(spec.done, { tone: 'success' });
      onClose();
      onDone();
    } catch (e) {
      toast((e as Error).message, { tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  const original = originalDays(s);
  return (
    <FormDialog title={spec.title} description={spec.description} submit={spec.submit} danger={spec.danger} busy={busy} onSubmit={run} onClose={onClose}>
      {spec.field === 'days' ? (
        <Label>{I.time.days}
          <Select value={value} onChange={(e) => setValue(e.target.value)}>
            {durationOptions(original).map((d) => <option key={d} value={d}>{d === original ? I.time.original(d) : I.time.daysOption(d)}</option>)}
          </Select>
        </Label>
      ) : null}
      {spec.field === 'value' ? (
        <>
          <p className="m-0 text-sm text-muted">{I.setting.change(`${num(s.current)}${s.unit ? ` ${s.unit}` : ''}`, `${num(s.request?.value)}${s.unit ? ` ${s.unit}` : ''}`)}</p>
          <Label>{I.setting.value(num(s.minimum), num(s.maximum))}
            <Input type="number" inputMode="decimal" value={value} min={s.minimum} max={s.maximum} step={s.integer ? 1 : 0.01} onChange={(e) => setValue(e.target.value)} required />
          </Label>
        </>
      ) : null}
      {spec.field === 'reason' ? <Label>{I.reason}<Input value={value} onChange={(e) => setValue(e.target.value)} maxLength={300} /></Label> : null}
      {spec.field === 'note' ? <Label>{row.kind === 'live' ? I.live.note : I.project.note}<Input value={value} onChange={(e) => setValue(e.target.value)} maxLength={300} /></Label> : null}
      {spec.field === 'reply' ? <Label>{I.feedback.replyLabel}<Textarea value={value} onChange={(e) => setValue(e.target.value)} maxLength={500} required autoFocus /></Label> : null}
    </FormDialog>
  );
}
