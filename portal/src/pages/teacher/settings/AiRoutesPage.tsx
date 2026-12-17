// AI routes (Step 5 of the AI retries plan): the central list of models in priority order. Reorder, add and remove routes, test one,
// see each route's health and today's counts, and a warning when a route costs more than 3 times Priority 1. Saving uses the list's
// version as a lock, so two people's edits never replace each other silently. Names only: a key never reaches this screen.
import { ArrowDown, ArrowUp, Play, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label, Select } from '@/components/ui/input';
import { ErrorState, Loading } from '@/components/ui/states';
import { loadRoutes, move, overPrice, priceOf, resetRoutes, routeId, sameList, saveRoutes, testRoute, type Health, type Route, type RoutesView, type TestResult } from '@/lib/ai-routes';
import { ago, num } from '@/lib/format';
import { useResource } from '@/lib/resource';
import { S } from '@/lib/strings';
import { toast } from '@/lib/toast';

const A = S.aiRoutes;
const TONES: Record<Health['state'], 'success' | 'warning' | 'danger' | 'outline'> = { green: 'success', amber: 'warning', red: 'danger', unknown: 'outline' };
const dollars = (n: number) => `$${n < 1 ? n.toFixed(2) : n.toFixed(n % 1 ? 2 : 0)}`;

export function AiRoutesPage() {
  const res = useResource((signal) => loadRoutes(signal), [], { poll: true });
  const view = res.data;
  const [draft, setDraft] = useState<Route[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, TestResult | 'running'>>({});

  const saved = view?.lists.default ?? [];
  const list = draft ?? saved;
  const changed = draft !== null && !sameList(draft, saved);
  useEffect(() => { if (draft && sameList(draft, saved)) setDraft(null); }, [draft, saved]);

  if (res.error && !view) return <ErrorState error={res.error} onRetry={res.reload} />;
  if (!view) return <Loading />;

  const table = view.price_table ?? {};
  const first = list[0];
  const edit = (next: Route[]) => { setError(null); setDraft(next); };

  const done = (next: RoutesView, message: string) => {
    res.set(next);
    setDraft(null);
    toast(message, { tone: 'success' });
  };
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await work(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const save = () => run(async () => {
    const lists: RoutesView['lists'] = { default: list };
    if (view.saved && view.lists.images?.length) lists.images = view.lists.images; // kept as it is
    const next = await saveRoutes(view.version, lists);
    const n = next.students_updated?.updated;
    done(next, typeof n === 'number' && n > 0 ? A.savedStudents(n) : A.saved);
  });
  const reset = () => run(async () => done(await resetRoutes(view.version), A.resetDone));
  const test = async (route: Route) => {
    const id = routeId(route);
    setTests((t) => ({ ...t, [id]: 'running' }));
    try {
      const r = await testRoute(route);
      setTests((t) => ({ ...t, [id]: r }));
    } catch (e) {
      setTests((t) => ({ ...t, [id]: { route: id, answered: false, status_code: 0, ms: 0, error: (e as Error).message } }));
    }
  };

  const final = view.health?.final_failures_today;
  return (
    <div className="flex flex-col gap-6">
      {view.enabled === false ? (
        <p className="m-0 flex items-start gap-2 rounded-md border border-border bg-surface-2 p-3 text-sm" role="status">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />{A.off}
        </p>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{A.list}</CardTitle>
          <CardDescription>
            {A.listText} {view.saved ? (view.updated_at ? A.savedBy(ago(view.updated_at), view.by || 'teacher') : null) : A.builtIn}
          </CardDescription>
          {typeof final === 'number' && final > 0 ? <p className="m-0 text-sm text-danger">{A.finalToday(final)}</p> : null}
        </CardHeader>
        <ol className="m-0 list-none divide-y divide-border border-t border-border p-0" aria-label={A.list}>
          {list.map((route, i) => (
            <RouteRow key={routeId(route)} route={route} index={i} count={list.length} health={view.health?.routes?.[routeId(route)]}
              price={priceOf(route, table)} costly={i > 0 ? overPrice(route, first, table) : null} test={tests[routeId(route)]}
              onMove={(by) => edit(move(list, i, by))} onRemove={() => edit(list.filter((_, n) => n !== i))} onTest={() => test(route)} />
          ))}
        </ol>
        {view.saved && view.lists.images?.length ? <CardContent className="pt-3"><p className="m-0 text-xs text-muted">{A.images}</p></CardContent> : null}
        <CardFooter className="flex-wrap border-t border-border pt-4">
          <Button variant="primary" disabled={!changed || busy || list.length === 0} onClick={save}>{A.save}</Button>
          {changed ? <Button variant="ghost" disabled={busy} onClick={() => setDraft(null)}>{A.discard}</Button> : null}
          {view.saved ? <Button variant="ghost" disabled={busy} onClick={reset}>{A.reset}</Button> : null}
          {changed ? <span className="text-sm text-muted">{A.unsaved}</span> : null}
          {error ? <span className="w-full text-sm text-danger" role="alert">{error}</span> : null}
        </CardFooter>
      </Card>

      <AddRoute view={view} list={list} onAdd={(route) => edit([...list, route])} />
    </div>
  );
}

function RouteRow({ route, index, count, health, price, costly, test, onMove, onRemove, onTest }: {
  route: Route; index: number; count: number; health?: Health; price: [number, number] | null; costly: number | null; test?: TestResult | 'running';
  onMove: (by: number) => void; onRemove: () => void; onTest: () => void;
}) {
  const state = health?.state ?? 'unknown';
  return (
    <li className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-start" data-route={routeId(route)}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted">{A.priority(index + 1)}</span>
          <span className="font-medium">{A.providers[route.provider] ?? route.provider}</span>
          <code className="truncate text-sm">{route.model}</code>
          <Badge tone={TONES[state]}>{A.states[state]}</Badge>
        </div>
        <div className="mt-1 flex flex-col gap-0.5 text-sm text-muted">
          {health && state !== 'unknown' ? <span>{A.today(health.answers_today, health.fallbacks_today, health.failures_today)}</span> : null}
          <span>{price ? A.price(dollars(price[0]), dollars(price[1])) : A.priceUnknown}{route.wait ? ` · ${num(route.wait)} s` : ''}</span>
          {route.keys?.length ? <span>{A.keys(route.keys.join(', '))}</span> : null}
          {costly ? <span className="flex items-center gap-1 text-warning"><TriangleAlert className="size-4" aria-hidden />{A.costly(costly.toFixed(1))}</span> : null}
          {test === 'running' ? <span role="status">{A.testing}</span>
            : test ? <span role="status" className={test.answered ? 'text-success' : 'text-danger'}>
              {test.answered ? A.tested(test.ms, test.model || route.model) : A.testFailed(test.status_code, test.error || '')}</span> : null}
        </div>
      </div>
      <div className="flex shrink-0 gap-1">
        <Button size="icon" variant="ghost" aria-label={`${A.up}: ${routeId(route)}`} title={A.up} disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp /></Button>
        <Button size="icon" variant="ghost" aria-label={`${A.down}: ${routeId(route)}`} title={A.down} disabled={index === count - 1} onClick={() => onMove(1)}><ArrowDown /></Button>
        <Button size="sm" variant="outline" disabled={test === 'running'} onClick={onTest}><Play />{A.test}</Button>
        <Button size="icon" variant="ghost" aria-label={`${A.remove}: ${routeId(route)}`} title={A.remove} disabled={count === 1} onClick={onRemove}><Trash2 /></Button>
      </div>
    </li>
  );
}

function AddRoute({ view, list, onAdd }: { view: RoutesView; list: Route[]; onAdd: (route: Route) => void }) {
  const models = view.gemini_models ?? [];
  const [provider, setProvider] = useState<'gemini' | 'openrouter'>('openrouter');
  const [model, setModel] = useState('');
  const [wait, setWait] = useState('');
  const full = list.length >= view.max_routes;
  const chosen = provider === 'gemini' ? model || models[0] || '' : model.trim();
  const route: Route = { provider, model: chosen, ...(wait.trim() ? { wait: Number(wait) } : {}) };
  const duplicate = list.some((r) => routeId(r) === routeId(route));
  const valid = !!chosen && !duplicate && !full && (provider === 'gemini' || /^[a-z0-9][a-z0-9._-]*\/\S+$/.test(chosen)) && (!wait.trim() || Number(wait) > 0);
  return (
    <Card>
      <CardHeader><CardTitle>{A.add.title}</CardTitle>{full ? <CardDescription>{A.add.full(view.max_routes)}</CardDescription> : null}</CardHeader>
      <CardContent>
        <form className="grid gap-3 sm:grid-cols-[10rem_1fr_10rem_auto] sm:items-end"
          onSubmit={(e) => { e.preventDefault(); if (valid) { onAdd(route); setModel(''); setWait(''); } }}>
          <Label>{A.add.provider}
            <Select value={provider} onChange={(e) => { setProvider(e.target.value as 'gemini' | 'openrouter'); setModel(''); }}>
              <option value="openrouter">{A.providers.openrouter}</option>
              <option value="gemini">{A.providers.gemini}</option>
            </Select>
          </Label>
          <Label>{A.add.model}
            {provider === 'gemini'
              ? <Select value={chosen} onChange={(e) => setModel(e.target.value)}>{models.map((m) => <option key={m} value={m}>{m}</option>)}</Select>
              : <Input value={model} onChange={(e) => setModel(e.target.value)} placeholder="google/gemini-2.5-flash" autoComplete="off" spellCheck={false} />}
          </Label>
          <Label>{A.add.wait}<Input value={wait} onChange={(e) => setWait(e.target.value)} inputMode="decimal" /></Label>
          <Button type="submit" disabled={!valid}><Plus />{A.add.button}</Button>
        </form>
        {provider === 'openrouter' ? <p className="m-0 mt-2 text-xs text-muted">{A.add.modelHint}</p> : null}
      </CardContent>
    </Card>
  );
}

