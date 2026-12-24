// The keys editor (F-env-json): a website's backend keys, the same for the owner, admins and the user. Platform keys are listed by name
// only and locked; the user's own keys show their values in a form, or as JSON with one switch, to copy or paste over. A save makes the
// user's keys exactly what is shown (keys left out are deleted); the server checks everything again. Values are never stored in the browser.
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { ApiError } from '@/lib/api';
import { ask } from '@/lib/ask';
import { checkOwn, diffEnv, formatEnv, parseEnv, problemText, type Own, type Problem, type Split } from '@/lib/env-json';
import { S } from '@/lib/strings';
import { toast } from '@/lib/toast';

const E = S.student.backend.env;
type Row = { id: number; name: string; value: string };
let nextId = 1;
const toRows = (own: Own): Row[] => Object.keys(own).sort().map((name) => ({ id: nextId++, name, value: own[name] }));
const fromRows = (rows: Row[]): Own => Object.fromEntries(rows.filter((r) => r.name !== '' || r.value !== '').map((r) => [r.name, r.value]));

export function EnvEditor({ load, save, onSaved }: { load: () => Promise<Split>; save: (own: Own) => Promise<Split>; onSaved?: () => void }) {
  const [split, setSplit] = useState<Split | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [json, setJson] = useState(false);
  const [text, setText] = useState('');
  const [problems, setProblems] = useState<Problem[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const edit = (next: Row[]) => { setRows(next); setProblems([]); };
  const show = (next: Split) => { next = next ?? { ready: false, platform: [], own: {} }; setSplit(next); setRows(toRows(next.own)); setText(formatEnv(next.own)); setProblems([]); };
  useEffect(() => { load().then(show).catch((e) => setError((e as Error).message)); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error && !split) return <p className="m-0 text-sm text-danger" role="alert">{error}</p>;
  if (!split) return <p className="m-0 text-sm text-muted">{E.loading}</p>;
  if (!split.ready) return <p className="m-0 text-sm text-muted">{E.notReady}</p>;

  const draft = (): { own: Own | null; problems: Problem[] } => {
    if (json) { const r = parseEnv(text, split.platform); return r.ok ? { own: r.value, problems: [] } : { own: null, problems: r.problems }; }
    const own = fromRows(rows);
    const found = checkOwn(own, split.platform);
    const names = rows.filter((r) => r.name !== '' || r.value !== '').map((r) => r.name);
    const twice = names.filter((n, i) => names.indexOf(n) !== i);
    return { own: found.length || twice.length ? null : own, problems: [...[...new Set(twice)].map((name) => ({ name, why: 'is written more than once' })), ...found] };
  };
  const toggle = (on: boolean) => {
    if (on) { setText(formatEnv(fromRows(rows))); setProblems([]); setJson(true); return; }
    const r = parseEnv(text, split.platform);
    if (!r.ok) { setProblems(r.problems); return; } // stay on JSON until the box is right
    setRows(toRows(r.value)); setProblems([]); setJson(false);
  };
  const submit = async () => {
    setError('');
    const d = draft();
    setProblems(d.problems);
    if (!d.own) return;
    const { removed } = diffEnv(split.own, d.own);
    if (removed.length) {
      const yes = await ask({ title: E.removeTitle(removed.length), text: E.removeText(removed.join(', ')), confirm: E.save, danger: true });
      if (!yes) return;
    }
    setBusy(true);
    try {
      show(await save(d.own));
      toast(E.saved, { tone: 'success' });
      onSaved?.();
    } catch (e) {
      setError(e instanceof ApiError && e.status === 409 ? E.busy : (e as Error).message); // the draft stays as it is
    } finally { setBusy(false); }
  };
  const live = json ? parseEnv(text, split.platform) : null;
  const shown = problems.length ? problems : live && !live.ok ? live.problems : [];

  return (
    <div className="flex flex-col gap-3">
      {split.platform.length ? (
        <div className="flex flex-col gap-1">
          <h4 className="m-0 text-sm font-semibold">{E.platformTitle}</h4>
          <p className="m-0 text-xs text-muted">{E.platformText}</p>
          <div className="flex flex-wrap gap-1.5">{split.platform.map((n) => <code key={n} className="rounded bg-surface-2 px-1.5 py-0.5 text-xs">{n}</code>)}</div>
        </div>
      ) : null}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="m-0 text-sm font-semibold">{E.ownTitle}</h4>
          <label className="flex items-center gap-2 text-sm"><Switch checked={json} onCheckedChange={toggle} aria-label={E.json} />{E.json}</label>
        </div>
        {json ? (
          <>
            <Textarea aria-label={E.jsonLabel} spellCheck={false} autoComplete="off" rows={12} className="font-mono text-xs"
              value={text} onChange={(e) => { setText(e.target.value); setProblems([]); }} />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(text).then(() => toast(E.copied), () => toast(E.copyFailed))}>{E.copy}</Button>
              <Button size="sm" variant="ghost" onClick={() => { setText(formatEnv(split.own)); setProblems([]); }}>{E.undo}</Button>
            </div>
          </>
        ) : (
          <>
            {rows.length ? rows.map((r) => (
              <div key={r.id} className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
                <Input placeholder={E.name} aria-label={E.nameLabel} autoComplete="off" spellCheck={false} value={r.name}
                  onChange={(e) => edit(rows.map((x) => (x.id === r.id ? { ...x, name: e.target.value } : x)))} />
                <Input placeholder={E.value} aria-label={E.valueLabel} autoComplete="off" spellCheck={false} value={r.value}
                  onChange={(e) => edit(rows.map((x) => (x.id === r.id ? { ...x, value: e.target.value } : x)))} />
                <Button size="sm" variant="ghost" className="text-danger" onClick={() => edit(rows.filter((x) => x.id !== r.id))}>{E.remove}</Button>
              </div>
            )) : <p className="m-0 text-sm text-muted">{E.none}</p>}
            <div><Button size="sm" variant="outline" onClick={() => edit([...rows, { id: nextId++, name: '', value: '' }])}>{E.add}</Button></div>
          </>
        )}
        {shown.length ? (
          <div className="rounded-md border border-danger/40 px-3 py-2 text-sm text-danger" role="alert">
            <p className="m-0">{E.fixFirst}</p>
            <ul className="m-0 list-disc pl-5">{shown.map((p, i) => <li key={i}>{problemText(p)}</li>)}</ul>
          </div>
        ) : null}
        <div><Button size="sm" variant="primary" disabled={busy || shown.length > 0} onClick={submit}>{E.save}</Button></div>
        {error ? <p className="m-0 text-sm text-danger" role="alert">{error}</p> : null}
      </div>
    </div>
  );
}
