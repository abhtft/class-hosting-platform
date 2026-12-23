// The user's Backend card (the classic page's backend.js, native): upload, state, run meter, environment variables, platform AI and
// storage, logs and removal. Deploying moves one step per status call, so the card polls while the function is being created.
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import { BACKEND_LIMITS, analyzeBackend } from '@web/backend-check.js';
import { buildZip } from '@web/zip.js';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogClose, DialogContent } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { api } from '@/lib/api';
import { day, num, usd } from '@/lib/format';
import type { StudentToken } from '@/lib/student';
import { S, VERBS } from '@/lib/strings';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

const B = S.student.backend;
const MB = 1048576;
type Usage = { used: number; limit: number; period: string; resets_at?: number };
type Backend = { available?: boolean; enabled?: boolean; state?: string; error?: string; runtime?: string; deployed_at?: number; env_names: string[];
  limits: { timeout_seconds: number; memory_mb: number; zip_mb: number }; usage?: Usage; preview?: { state?: string; error?: string; runtime?: string; deployed_at?: number } };
type Ai = { available?: boolean; enabled?: boolean; provider?: string; model?: string; env_names: string[]; limit_usd: number; used_usd: number; period: string;
  approx_calls?: number; key_active?: boolean; timeout_seconds?: number };
type StorageLimits = { files_mb: number; max_files: number; data_mb: number; max_items: number; ops_limit: number; ops_period: string; max_value_kb: number; max_file_mb: number };
type Storage = { available?: boolean; enabled?: boolean; env_names: string[]; limits: StorageLimits; usage?: { data_bytes: number; items: number; ops_used: number } };
type Picked = { mode: 'zip'; file: File } | { mode: 'folder'; result: ReturnType<typeof analyzeBackend> };
type OnToken = (next: StudentToken) => void;
const call = <T = { token: StudentToken }>(path: string, method = 'GET', body?: unknown) => api<T>(path, { method, body, role: 'student' });
const percentOf = (used: number, limit: number) => (limit > 0 ? Math.min(100, (used / limit) * 100) : 100);
const ICONS = { ok: <CheckCircle2 className="text-success" />, warn: <AlertTriangle className="text-warning" />, error: <XCircle className="text-danger" /> };

function Meter({ label, used, limit, text }: { label: string; used: number; limit: number; text: string }) {
  const percent = percentOf(used, limit);
  return (
    <div className="flex flex-col gap-1">
      <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="meter" aria-label={label} aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}>
        <div className={cn('h-full rounded-full bg-[var(--chart-1)]', percent >= 80 && 'bg-[var(--chart-warn)]', percent >= 100 && 'bg-danger')}
          style={{ width: `${Math.max(percent, used ? 2 : 0)}%` }} /* inline-style-ok: the meter's length is the data */ />
      </div>
      <span className="text-xs text-muted">{text}</span>
    </div>
  );
}

const Note = ({ tone, children }: { tone: 'warn' | 'bad' | 'info'; children: ReactNode }) => (
  <p className={cn('m-0 rounded-md border px-3 py-2 text-sm', tone === 'bad' ? 'border-danger/40 text-danger' : tone === 'warn' ? 'border-warning/40 text-warning' : 'border-border text-muted')}
    role={tone === 'bad' ? 'alert' : 'status'}>{children}</p>
);
const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-2 border-t border-border pt-3"><h3 className="m-0 text-sm font-semibold">{title}</h3>{children}</section>
);
const Names = ({ names }: { names: string[] }) => <>{names.map((n, i) => <span key={n}>{i ? ', ' : ' '}<code>{n}</code></span>)}.</>;
const Example = ({ node, text }: { node: boolean; text: string }) => (
  <details><summary className="cursor-pointer text-sm">{B.ai.example(node)}</summary><pre className="mt-2 overflow-x-auto rounded-md bg-surface-2 p-3 text-xs">{text}</pre></details>
);
const Tips = ({ items }: { items: string[] }) => <ul className="m-0 flex flex-col gap-0.5 pl-5 text-xs text-muted">{items.map((x) => <li key={x}>{x}</li>)}</ul>;

function RunMeter({ u }: { u?: Usage }) {
  if (!u) return null;
  const percent = percentOf(u.used, u.limit);
  return (
    <div className="flex flex-col gap-2">
      <Meter label={B.runs.label} used={u.used} limit={u.limit} text={`${B.runs.text(num(u.used), num(u.limit), B.runs.period[u.period] ?? '')}${u.resets_at ? B.runs.resets(day(u.resets_at)) : ''}`} />
      {percent >= 100 ? <Note tone="bad">{B.runs.full}</Note> : percent >= 80 ? <Note tone="warn">{B.runs.most}</Note> : null}
    </div>
  );
}

/** With previews on, an upload goes to the preview backend (`side`); the live backend changes only with Make live. */
function Uploader({ b, side, onToken, setError }: { b: Backend; side: boolean; onToken: OnToken; setError: (e: string) => void }) {
  const base = side ? '/api/student/backend/preview' : '/api/student/backend';
  const words = side ? B.side : B.upload;
  const [picked, setPicked] = useState<Picked | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const folder = useRef<HTMLInputElement>(null);
  const zip = useRef<HTMLInputElement>(null);
  const pick = (input: HTMLInputElement) => {
    const files = [...(input.files ?? [])];
    input.value = '';
    if (!files.length) return;
    if (files.length === 1 && /\.zip$/i.test(files[0].name)) setPicked({ mode: 'zip', file: files[0] });
    else setPicked({ mode: 'folder', result: analyzeBackend(files.map((file) => ({ path: file.webkitRelativePath || file.name, file }))) });
  };
  const checks = !picked ? [] : picked.mode === 'zip'
    ? [{ level: picked.file.size > BACKEND_LIMITS.zipBytes ? 'error' as const : 'ok' as const, text: B.upload.zipItem(picked.file.name, (picked.file.size / MB).toFixed(1)) }]
    : picked.result.checks;
  const ok = picked ? (picked.mode === 'zip' ? picked.file.size <= BACKEND_LIMITS.zipBytes : picked.result.ok) : false;
  const upload = async () => {
    if (!picked) return;
    setBusy(true);
    setError('');
    try {
      setStatus(B.upload.preparing);
      const blob = picked.mode === 'zip' ? picked.file : await buildZip(picked.result.files);
      if (blob.size > BACKEND_LIMITS.zipBytes) throw new Error(B.upload.tooBig((blob.size / MB).toFixed(1), BACKEND_LIMITS.zipBytes / MB));
      const { uploadUrl } = await call<{ uploadUrl: string }>(`${base}/upload-url`, 'POST');
      setStatus(B.upload.uploading);
      const put = await fetch(uploadUrl, { method: 'PUT', body: blob });
      if (!put.ok) throw new Error(B.upload.rejected(put.status));
      setStatus(B.upload.deploying);
      const { token } = await call(`${base}/publish`, 'POST');
      setPicked(null);
      setStatus('');
      onToken(token);
    } catch (e) {
      setError((e as Error).message);
      setStatus('');
    } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => folder.current?.click()}>{B.upload.folder}</Button>
        <Button size="sm" variant="outline" onClick={() => zip.current?.click()}>{B.upload.zip}</Button>
        {/* webkitdirectory lets the browser pick a whole folder */}
        <input ref={folder} type="file" multiple className="hidden" onChange={(e) => pick(e.currentTarget)} {...{ webkitdirectory: '' }} />
        <input ref={zip} type="file" accept=".zip,application/zip" className="hidden" onChange={(e) => pick(e.currentTarget)} />
      </div>
      {checks.length ? (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {checks.map((c, i) => <li key={i} className="flex gap-2 text-sm [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0"><span aria-hidden="true">{ICONS[c.level]}</span><span>{c.text}</span></li>)}
        </ul>
      ) : null}
      <div><Button variant="primary" disabled={!ok || busy} onClick={upload}>{(side ? b.preview?.state : b.state) === 'ready' ? words.again : words.first}</Button></div>
      {status ? <p className="m-0 text-sm text-muted" role="status">{status}</p> : null}
    </div>
  );
}

function EnvSection({ b, onToken, setError }: { b: Backend; onToken: OnToken; setError: (e: string) => void }) {
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const save = async () => {
    setError('');
    try {
      const { token } = await call('/api/student/backend/env', 'PUT', { name: name.trim(), value });
      toast(B.env.saved, { tone: 'success' });
      setName('');
      setValue('');
      onToken(token);
    } catch (e) { setError((e as Error).message); }
  };
  const remove = async (n: string) => {
    try { onToken((await call(`/api/student/backend/env/${encodeURIComponent(n)}`, 'DELETE')).token); } catch (e) { setError((e as Error).message); }
  };
  return (
    <Section title={B.env.title}>
      <p className="m-0 text-xs text-muted">{B.env.text}</p>
      {b.env_names.length ? b.env_names.map((n) => (
        <div key={n} className="flex items-center gap-2 text-sm"><code>{n}</code><span className="text-muted" aria-hidden="true">••••••</span>
          <Button size="sm" variant="ghost" className="text-danger" onClick={() => remove(n)}>{B.env.remove}</Button></div>
      )) : <p className="m-0 text-sm text-muted">{B.env.none}</p>}
      <form className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Input placeholder={B.env.name} aria-label={B.env.nameLabel} autoComplete="off" spellCheck={false} value={name} onChange={(e) => setName(e.target.value)} />
        <Input type="password" placeholder={B.env.value} aria-label={B.env.valueLabel} autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} />
        <Button type="submit" size="sm" variant="primary">{B.env.save}</Button>
      </form>
    </Section>
  );
}

function AiSection({ a, node, onToken }: { a: Ai; node: boolean; onToken: OnToken }) {
  // usage is read from the AI provider by the server (cached 20 s): ask once a minute while the card is on screen
  useEffect(() => {
    if (!a.enabled) return;
    const id = window.setInterval(() => { call('/api/student/ai').then((out) => onToken(out.token)).catch(() => { /* keep the numbers on screen */ }); }, 60000);
    return () => window.clearInterval(id);
  }, [a.enabled, onToken]);
  if (!a.enabled) return <p className="m-0 border-t border-border pt-3 text-sm text-muted">{B.ai.off}</p>;
  const percent = percentOf(a.used_usd, a.limit_usd);
  return (
    <Section title={B.ai.title}>
      <p className="m-0 text-xs text-muted">{B.ai.text}<Names names={a.env_names} /> {B.ai.model(a.model ?? '', a.provider ?? '')}</p>
      <Meter label={B.ai.label} used={a.used_usd} limit={a.limit_usd} text={`${B.ai.meter(usd(a.used_usd), usd(a.limit_usd), B.per[a.period] ?? '')}${a.approx_calls ? B.ai.calls(num(a.approx_calls)) : ''}`} />
      {percent >= 100 ? <Note tone="bad">{B.ai.full}</Note> : null}
      {!a.key_active ? <Note tone="warn">{B.ai.paused}</Note> : null}
      <Example node={node} text={node ? B.examples.aiNode : B.examples.aiPython} />
      <Tips items={[B.ai.tips.key, B.ai.tips.slow(a.timeout_seconds ?? 0), a.provider === 'gemini' || a.provider === 'bedrock' ? B.ai.tips.quota429 : B.ai.tips.quota403, B.ai.tips.privacy]} />
    </Section>
  );
}

function StorageSection({ s, node }: { s: Storage; node: boolean }) {
  const [files, setFiles] = useState<{ count: number; bytes: number } | null | undefined>(undefined);
  useEffect(() => {
    if (!s.enabled) return;
    call<{ files?: { count: number; bytes: number } }>('/api/student/storage').then((r) => setFiles(r.files ?? { count: 0, bytes: 0 })).catch(() => setFiles(null));
  }, [s.enabled]);
  if (!s.enabled) return <p className="m-0 border-t border-border pt-3 text-sm text-muted">{B.storage.off}</p>;
  const l = s.limits;
  const u = s.usage ?? { data_bytes: 0, items: 0, ops_used: 0 };
  return (
    <Section title={B.storage.title}>
      <p className="m-0 text-xs text-muted">{B.storage.text}<Names names={s.env_names} /> {B.storage.helper}</p>
      <Meter label={B.storage.data.label} used={u.data_bytes} limit={l.data_mb * MB} text={B.storage.data.text((u.data_bytes / MB).toFixed(2), l.data_mb, num(u.items), num(l.max_items))} />
      {files === undefined ? <p className="m-0 text-xs text-muted">{B.storage.checking}</p>
        : files ? <Meter label={B.storage.files.label} used={files.bytes} limit={l.files_mb * MB} text={B.storage.files.text(files.count, l.max_files, (files.bytes / MB).toFixed(1), l.files_mb)} /> : null}
      <Meter label={B.storage.ops.label} used={u.ops_used} limit={l.ops_limit} text={B.storage.ops.text(num(u.ops_used), num(l.ops_limit), B.per[l.ops_period] ?? '')} />
      {u.ops_used >= l.ops_limit ? <Note tone="bad">{B.storage.full}</Note> : null}
      <Example node={node} text={node ? B.examples.storageNode : B.examples.storagePython} />
      <Tips items={[B.storage.tips.size(l.max_value_kb, l.max_file_mb), B.storage.tips.secrets, B.storage.tips.input, B.storage.tips.errors]} />
    </Section>
  );
}

function Logs() {
  const [minutes, setMinutes] = useState(60);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const out = useRef<HTMLPreElement>(null);
  const show = async () => {
    try {
      const r = await call<{ lines: { t: number; message: string }[]; minutes: number; truncated?: boolean }>(`/api/student/backend/logs?minutes=${minutes}${errorsOnly ? '&errors=1' : ''}`);
      const body = r.lines.map((l) => `${new Date(l.t * 1000).toLocaleTimeString('en-IN')}  ${l.message}`).join('\n');
      setText(r.lines.length ? `${body}${r.truncated ? `\n${B.logs.more}` : ''}` : B.logs.none(errorsOnly, r.minutes));
    } catch (e) { setText((e as Error).message); }
  };
  useEffect(() => { if (out.current) out.current.scrollTop = out.current.scrollHeight; }, [text]); // the newest line is at the bottom
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="outline" onClick={show}>{B.logs.show}</Button>
        <Select aria-label={B.logs.window} className="w-auto" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
          {B.logs.windows.map(([m, label]) => <option key={m} value={m}>{label}</option>)}
        </Select>
        <label className="flex items-center gap-2 text-sm"><Checkbox checked={errorsOnly} onCheckedChange={(v) => setErrorsOnly(v === true)} />{B.logs.errors}</label>
      </div>
      {text !== null ? <pre ref={out} className="m-0 max-h-80 overflow-auto rounded-md bg-surface-2 p-3 text-xs">{text}</pre> : null}
    </div>
  );
}

export function BackendCard({ t, onToken }: { t: StudentToken; onToken: OnToken }) {
  const b = t.backend as Backend | undefined;
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const side = Boolean(t.release?.available); // previews are on: uploads and removal here are the preview backend's
  const creating = b?.state === 'creating';
  const previewCreating = side && b?.preview?.state === 'creating';
  const polling = creating || previewCreating;
  useEffect(() => {
    if (!polling) return;
    const path = previewCreating ? '/api/student/backend/preview' : '/api/student/backend';
    let id = 0;
    const poll = async (wait: number) => {
      id = window.setTimeout(async () => {
        try {
          const out = await call(path);
          onToken(out.token);
          const now = out.token.backend as Backend | undefined;
          if ((previewCreating ? now?.preview?.state : now?.state) === 'creating') poll(3000);
        }
        catch { poll(8000); }
      }, wait);
    };
    poll(3000);
    return () => window.clearTimeout(id);
  }, [polling, previewCreating, onToken]);
  if (!b || !b.available) return null;
  const site = t.url.replace(/\/$/, '');
  const node = b.runtime === 'nodejs22.x';
  const a = t.ai as Ai | undefined;
  const st = t.storage as Storage | undefined;
  const remove = async () => {
    setConfirm(false);
    try { onToken((await call(side ? '/api/student/backend/preview' : '/api/student/backend', 'DELETE')).token); } catch (e) { setError((e as Error).message); }
  };
  if (!b.enabled && b.state === 'none') {
    return (
      <Card><CardHeader><CardTitle>{B.title}</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3"><Input disabled placeholder={B.placeholder} aria-label={B.title} /><Note tone="warn">{B.notEnabled}</Note></CardContent>
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader><CardTitle>{B.title}</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-3">
        {!b.enabled ? <Note tone="bad">{B.off}</Note> : null}
        <RunMeter u={b.usage} />
        {b.enabled ? (
          <>
            <p className="m-0 text-xs text-muted">{B.intro(site, b.limits)}</p>
            {creating ? <Note tone="info">{B.creating}</Note> : null}
            {b.state === 'failed' ? <Note tone="bad">{B.failed(b.error ?? '')}</Note> : null}
            {b.state === 'ready' ? (
              <>
                <div className="flex items-center gap-2 text-sm"><Badge tone="success">{B.ready}</Badge>
                  <span className="text-muted">{B.runtime(node)}{b.deployed_at ? ` · ${B.deployed(day(b.deployed_at))}` : ''}</span></div>
                <p className="m-0 text-sm">{B.tryIt} <a href={`${site}/api/health`} target="_blank" rel="noopener" className="text-fg">{`${site}/api/health`}</a> {B.oneRun}</p>
              </>
            ) : null}
            {side ? (
              <>
                <p className="m-0 text-sm">{B.side.text}</p>
                {previewCreating ? <Note tone="info">{B.side.creating}</Note> : null}
                {b.preview?.state === 'failed' ? <Note tone="bad">{B.side.failed(b.preview.error ?? '')}</Note> : null}
                {b.preview?.state === 'ready' ? (
                  <div className="flex items-center gap-2 text-sm"><Badge tone="outline">{B.side.ready}</Badge>
                    <span className="text-muted">{B.runtime(b.preview.runtime === 'nodejs22.x')}{b.preview.deployed_at ? ` · ${B.deployed(day(b.preview.deployed_at))}` : ''}</span></div>
                ) : null}
              </>
            ) : null}
            {!polling ? <Uploader b={b} side={side} onToken={onToken} setError={setError} /> : null}
            {b.state === 'ready' ? <EnvSection b={b} onToken={onToken} setError={setError} /> : null}
            {a?.available ? <AiSection a={a} node={node} onToken={onToken} /> : null}
            {st?.available ? <StorageSection s={st} node={node} /> : null}
            {b.state === 'ready' ? <Logs /> : null}
          </>
        ) : null}
        {(side ? (b.preview?.state ?? 'none') : b.state) !== 'none' ? <div><Button size="sm" variant="outline" className="text-danger" onClick={() => setConfirm(true)}>{side ? B.side.remove : B.remove}</Button></div> : null}
        {error ? <p className="m-0 text-sm text-danger" role="alert">{error}</p> : null}
      </CardContent>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent title={side ? B.side.removeTitle : B.removeTitle} description={side ? B.side.removeText : B.removeText}>
          <div className="flex justify-end gap-2">
            <DialogClose asChild><Button variant="ghost">{VERBS.cancel}</Button></DialogClose>
            <Button variant="danger" onClick={remove}>{B.removeOk}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
