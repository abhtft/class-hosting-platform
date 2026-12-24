// The user's settings (the classic "Settings and requests" dialog, native): what an admin set for this project, read-only, one folded table for
// each feature that is on, with a request button on each row, and the features that are off with a button to ask for them. A request only asks an admin; nothing changes until they approve it on their side.
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogClose, DialogContent } from '@/components/ui/dialog';
import { Input, Label, Textarea } from '@/components/ui/input';
import { api } from '@/lib/api';
import { day } from '@/lib/format';
import { shown } from '@/lib/limits';
import type { StudentToken } from '@/lib/student';
import { S, VERBS } from '@/lib/strings';
import { toast } from '@/lib/toast';

const L = S.student.limits;
export type LimitRow = { key: string; label: string; group: string; kind: 'switch' | 'number' | 'date' | string; value: unknown; unit?: string | null;
  minimum?: number; maximum?: number; integer?: boolean; requestable?: boolean; pending?: { value: unknown } | null };
type LimitRequest = { setting: string; value?: number; state: 'pending' | 'approved' | 'declined' | string; resolved_at?: number; reason?: string };
type Settings = { rows: LimitRow[]; requests: LimitRequest[] };

export function groupRows(rows: LimitRow[]) {
  const groups: { name: string; rows: LimitRow[] }[] = [];
  for (const row of rows) {
    let g = groups.find((x) => x.name === row.group);
    if (!g) groups.push((g = { name: row.group, rows: [] }));
    g.rows.push(row);
  }
  return groups;
}

/** The limits of what is on, and the switches of what is off (their limits say nothing until then). Traces have no switch of their own to ask for. */
export function splitGroups(groups: { name: string; rows: LimitRow[] }[], tracesOn: boolean) {
  const isOff = (g: { name: string; rows: LimitRow[] }) => (g.name === 'Traces' ? !tracesOn : g.name !== 'Access' && g.rows.some((r) => r.kind === 'switch' && !r.value));
  return { on: groups.filter((g) => !isOff(g)), off: groups.filter((g) => isOff(g)).flatMap((g) => g.rows.filter((r) => r.kind === 'switch')) };
}

function RequestDialog({ row, onClose, onSent }: { row: LimitRow; onClose: () => void; onSent: (t: StudentToken) => void }) {
  const [value, setValue] = useState(String(row.value ?? ''));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const isSwitch = row.kind === 'switch';
  const send = async () => {
    setBusy(true);
    setError('');
    try {
      const body: Record<string, unknown> = { setting: row.key, note };
      if (row.kind === 'number') body.value = Number(value);
      const out = await api<{ token: StudentToken }>('/api/student/limit-requests', { method: 'POST', body, role: 'student' });
      onSent(out.token);
      toast(L.sent, { tone: 'success' });
      onClose();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent title={isSwitch ? L.askOnTitle(row.label) : L.changeTitle(row.label)} description={isSwitch ? L.switchText : L.numberText(shown(row))}>
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); send(); }}>
          {row.kind === 'number' ? (
            <Label>{L.value(shown({ ...row, value: row.minimum }), shown({ ...row, value: row.maximum }))}
              <Input type="number" required min={row.minimum} max={row.maximum} step={row.integer ? '1' : '0.01'} value={value} onChange={(e) => setValue(e.target.value)} />
            </Label>
          ) : null}
          <Label>{L.note}<Textarea maxLength={300} placeholder={L.notePlaceholder} value={note} onChange={(e) => setNote(e.target.value)} /></Label>
          {error ? <p className="m-0 text-sm text-danger" role="alert">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <DialogClose asChild><Button type="button" variant="ghost">{VERBS.cancel}</Button></DialogClose>
            <Button type="submit" variant="primary" disabled={busy}>{L.send}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function LimitsCard({ t, onToken }: { t: StudentToken; onToken: (next: StudentToken) => void }) {
  const [asking, setAsking] = useState<LimitRow | null>(null);
  const settings = t.settings as Settings | undefined;
  if (!settings) return null;
  const waiting = settings.requests.filter((r) => r.state === 'pending').length;
  const label = (key: string) => settings.rows.find((r) => r.key === key)?.label || key;
  const asked = (r: LimitRequest) => (r.setting.startsWith('feature.') ? L.switchOn : shown({ kind: 'number', value: r.value, unit: r.setting === 'ai.defaultLimitUsd' ? 'usd' : null }));
  const outcome = (r: LimitRequest) => (r.state === 'pending' ? L.pending : r.state === 'approved' ? L.approved(day(r.resolved_at)) : L.declined(r.reason ?? ''));
  const { on, off } = splitGroups(groupRows(settings.rows), Boolean((t.traces as { enabled?: boolean } | undefined)?.enabled));
  const request = (row: LimitRow) => (row.pending ? <span className="text-xs text-muted">{L.asked(shown({ ...row, value: row.pending.value }))}</span>
    : row.requestable ? <Button size="sm" variant="outline" onClick={() => setAsking(row)}>{row.kind === 'switch' ? L.askOn : L.change}</Button> : null);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{L.title}</CardTitle>
        <CardDescription>{L.description}{waiting ? ` ${L.waiting(waiting)}.` : ''}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {on.map((g) => (
          <details key={g.name} className="rounded-md border border-border" open={g.rows.some((r) => r.pending) || undefined}>
            <summary className="cursor-pointer px-3 py-2 text-sm font-medium">{g.name} <span className="text-xs font-normal text-muted">{L.limitsOf(g.rows.length)}</span></summary>
            <div className="overflow-x-auto px-1 pb-2">
              <table className="w-full border-collapse text-sm">
                <thead><tr>{L.head.map((h, i) => <th key={i} className="border-b border-border px-2 py-1.5 text-left text-xs font-medium text-muted">{h}</th>)}</tr></thead>
                <tbody>
                  {g.rows.map((row) => (
                    <tr key={row.key ?? row.label}>
                      <td className="border-b border-border px-2 py-1.5">{row.label}</td>
                      <td className="border-b border-border px-2 py-1.5 tabular-nums">{shown(row)}</td>
                      <td className="border-b border-border px-2 py-1.5 tabular-nums">{row.kind === 'number' ? shown({ ...row, value: row.maximum }) : ''}</td>
                      <td className="border-b border-border px-2 py-1.5 text-right">{request(row)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        ))}
        {off.length ? (
          <div className="flex flex-col gap-1.5">
            <strong className="text-sm">{L.notOn}</strong>
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {off.map((row) => <li key={row.key} className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>{row.label}</span>{request(row)}</li>)}
            </ul>
          </div>
        ) : null}
        {settings.requests.length ? (
          <div className="flex flex-col gap-1">
            <strong className="text-sm">{L.history}</strong>
            {settings.requests.map((r, i) => <div key={i} className="text-sm text-muted">{`${label(r.setting)}: ${asked(r)} · ${outcome(r)}`}</div>)}
          </div>
        ) : null}
      </CardContent>
      {asking ? <RequestDialog row={asking} onClose={() => setAsking(null)} onSent={onToken} /> : null}
    </Card>
  );
}
