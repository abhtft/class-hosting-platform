// Custom domain (the classic student page's domain card, native): ask for a domain, follow its four steps with the DNS record to add, and
// the name without www once the www name is live. Setup moves one step per status call, so the card polls while it is not live.
import { Check } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogClose, DialogContent } from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import { api } from '@/lib/api';
import type { StudentToken } from '@/lib/student';
import { S, VERBS } from '@/lib/strings';
import { cn } from '@/lib/utils';

const D = S.student.domain;
const STEP: Record<string, number> = { waiting_dns: 1, issuing_certificate: 2, finishing: 3, live: 4, removing: 0 };
type Bare = { possible?: boolean; domain?: string; state?: string; message?: string; error?: string };
type Domain = { available?: boolean; enabled?: boolean; domain?: string; state?: string; message?: string; cname_target?: string; site_url?: string; bare?: Bare };
type Hint = { state?: string; message?: string } | null;
type Answer = { token: StudentToken; dns?: Hint };
const call = (path: string, method = 'GET', body?: unknown) => api<Answer>(path, { method, body, role: 'student' });

function Table({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead><tr>{head.map((h) => <th key={h} className="border-b border-border px-2 py-1 text-left text-xs font-medium text-muted">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="break-all border-b border-border px-2 py-1 font-mono text-xs">{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function DomainCard({ t, onToken }: { t: StudentToken; onToken: (next: StudentToken) => void }) {
  const c = (t.custom_domain ?? null) as Domain | null;
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState<Hint>(null);
  const [confirm, setConfirm] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const live = c?.state === 'live';
  const polling = Boolean(c?.domain) && (!live || Boolean(c?.bare?.domain && c.bare.state !== 'live'));

  useEffect(() => {
    if (!polling) return;
    const poll = async () => {
      try {
        const out = await call('/api/student/domain/status');
        setHint(out.dns ?? null);
        onToken(out.token);
      } catch (e) { setError((e as Error).message); }
    };
    timer.current = window.setTimeout(poll, live ? 20000 : 8000);
    return () => window.clearTimeout(timer.current);
  }, [polling, live, c?.state, c?.bare?.state, onToken]);

  if (!c || !c.available) return null;
  const act = async (work: () => Promise<Answer>) => {
    setBusy(true);
    setError('');
    try { const out = await work(); setHint(out.dns ?? null); onToken(out.token); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const header = <CardHeader><CardTitle>{D.title}</CardTitle>{!c.domain && c.enabled ? <CardDescription>{D.intro}</CardDescription> : null}</CardHeader>;
  const errorBox = error ? <p className="m-0 text-sm text-danger" role="alert">{error}</p> : null;

  if (!c.domain) {
    return (
      <Card>
        {header}
        <CardContent className="flex flex-col gap-3">
          {c.enabled ? (
            <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); act(() => call('/api/student/domain', 'PUT', { domain: value })); }}>
              <Label>{D.label}<Input value={value} onChange={(e) => setValue(e.target.value)} placeholder={D.placeholder} autoComplete="off" spellCheck={false} /></Label>
              {errorBox}
              <div><Button variant="primary" type="submit" disabled={busy}>{D.save}</Button></div>
            </form>
          ) : <p className="m-0 text-sm text-muted" role="status">{D.off}</p>}
        </CardContent>
      </Card>
    );
  }

  const current = STEP[c.state ?? ''] ?? 0;
  const parts = c.domain.split('.');
  const host = parts.length > 2 ? parts.slice(0, -2).join('.') : c.domain;
  const b = c.bare;
  const bare = b?.domain || c.domain.replace(/^www\./, '');
  const target = c.cname_target ?? '';
  return (
    <Card>
      {header}
      <CardContent className="flex flex-col gap-3">
        <div><span className="block text-xs text-muted">{D.domainLabel}</span><strong className="break-all">{c.domain}</strong></div>
        <ol className="m-0 flex list-none flex-wrap gap-2 p-0">
          {D.steps.map((label, i) => {
            const n = i + 1;
            const state = live || n < current ? 'done' : n === current ? 'current' : 'todo';
            return (
              <li key={label} data-state={state} aria-current={state === 'current' ? 'step' : undefined}
                className={cn('flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs', state === 'current' && 'border-fg/40 font-medium', state === 'todo' && 'text-muted')}>
                {state === 'done' ? <Check className="size-3" aria-hidden="true" /> : <span aria-hidden="true">{n}</span>}{label}
              </li>
            );
          })}
        </ol>
        {c.message ? <p className="m-0 text-sm text-muted" role="status">{c.message}</p> : null}
        {c.state === 'waiting_dns' || c.state === 'issuing_certificate' ? (
          <div className="flex flex-col gap-2">
            <p className="m-0 text-sm">{D.addRecord}</p>
            <Table head={[D.type, D.name, D.target]} rows={[['CNAME', host, target]]} />
            <p className="m-0 text-xs text-muted">{D.fullName(c.domain, host)}</p>
            {c.state === 'waiting_dns' && hint?.message ? <p className={cn('m-0 text-sm', hint.state === 'wrong' ? 'text-danger' : 'text-muted')} role="status">{hint.message}</p> : null}
          </div>
        ) : null}
        {errorBox}
        <div className="flex flex-wrap items-center gap-3">
          {live && c.site_url ? <a href={c.site_url} target="_blank" rel="noopener" className="text-sm text-fg">{D.open(c.site_url)}</a> : null}
          <Button size="sm" variant="outline" className="text-danger" onClick={() => setConfirm(true)}>{D.remove}</Button>
        </div>
        {live && b?.possible ? (
          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <strong className="text-sm">{b.domain ? D.bare.titleWith(bare) : D.bare.title}</strong>
            {!b.domain ? (
              <>
                <p className="m-0 text-sm text-muted">{D.bare.text(bare, c.domain)}</p>
                <div><Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => call('/api/student/domain/bare', 'PUT'))}>{D.bare.add(bare)}</Button></div>
              </>
            ) : <p className="m-0 text-sm text-muted" role="status">{b.message}</p>}
            {b.domain && b.state === 'waiting_dns' ? (
              <>
                <p className="m-0 text-sm">{D.bare.noCname}</p>
                <Table head={[D.provider, D.type, D.name, D.target]} rows={D.bare.rows.map(([p, ty, n]) => [p, ty, n || bare, target])} />
                <p className="m-0 text-sm">{D.bare.txt}</p>
                <Table head={[D.type, D.name, D.value]} rows={[['TXT', '_cf-challenge', target], ['TXT', '_', target]]} />
                <p className="m-0 text-xs text-muted">{D.bare.help(bare, c.domain)}</p>
                {b.error ? <p className="m-0 text-xs text-muted" role="status">{D.bare.last(b.error)}</p> : null}
              </>
            ) : null}
          </div>
        ) : null}
      </CardContent>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent title={D.removeTitle} description={D.removeText(c.domain, t.url.replace('https://', '').replace(/\/$/, ''))}>
          <div className="flex justify-end gap-2">
            <DialogClose asChild><Button variant="ghost">{VERBS.cancel}</Button></DialogClose>
            <Button variant="danger" onClick={() => { setConfirm(false); act(() => call('/api/student/domain', 'DELETE')); }}>{D.removeOk}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
