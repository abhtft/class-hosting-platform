// The Features part of a project's details (the classic panel's feature switches): All features, Custom domain, Backend, Background
// jobs, Platform AI, storage, knowledge, Traces, Playground, Lead card, Feedback button and Studio chat. Every change goes through the
// same admin routes as before.
import { EnvEditor } from '@/components/project/EnvEditor';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { ask } from '@/lib/ask';
import type { Own, Split } from '@/lib/env-json';
import { usd } from '@/lib/format';
import { clientsForSite, loadLeadClients, ownerOf, removeSiteStaff, setSiteOwner, type LeadClient } from '@/lib/lead-clients';
import { masterState, planFor, projectSwitches, runPlan } from '@/lib/project-switches';
import { navigate } from '@/lib/router';
import { S, VERBS } from '@/lib/strings';
import { useTeacher } from '@/lib/teacher-data';
import { toast } from '@/lib/toast';
import { useCallback, useState, type ReactNode } from 'react';
import { Act, Buttons, Facts, Feature, MB, Meter, Section, Small, mb, n, teacherCall, useOnce, type Ctx } from './parts';

const D = S.details;
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the project's feature records come from the API as they are
const per = (p: string) => D.per[p] ?? p;
const confirmName = async (slug: string, answer: Record<string, string> | null, mismatch: string) => {
  if (!answer) return false;
  if (answer.confirm.trim() !== slug) { toast(mismatch); return false; }
  return true;
};

function MasterSwitch({ ctx }: { ctx: Ctx }) {
  const { t, live, reload } = ctx;
  const [busy, setBusy] = useState(false);
  const list = projectSwitches(t);
  if (list.length < 2) return null;
  const M = D.master;
  const state = masterState(list);
  const on = list.filter((s) => s.on).length;
  const click = async () => {
    const plan = planFor(list);
    const names = plan.steps.map((s) => M.names[s.key] ?? s.key).join(', ');
    const yes = await ask(plan.turnOn ? { title: M.onTitle(t.slug), text: M.onText(names), confirm: M.onOk } : { title: M.offTitle(t.slug), text: M.offText(names), confirm: M.offOk, danger: true });
    if (!yes) return;
    setBusy(true);
    const result = await runPlan(plan, (path, body) => teacherCall(path, 'POST', body));
    const parts = [];
    if (result.done.length) parts.push(M.done(t.slug, plan.turnOn, result.done.map((k) => M.names[k] ?? k)));
    if (result.failed.length) parts.push(M.failed(plan.turnOn, result.failed.map((f) => `${M.names[f.key] ?? f.key} (${f.needs ? M.needs(M.names[f.needs] ?? f.needs) : f.error})`).join('; ')));
    toast(parts.join('. ') || M.nothing, { tone: result.failed.length ? 'danger' : 'success', ms: 6000 });
    await reload();
    setBusy(false);
  };
  return (
    <Section title={M.title} hint={M.count(on, list.length, state === 'on')}
      aside={<Switch aria-label={M.title} checked={state === 'on'} disabled={!live || busy} onCheckedChange={click} />} />
  );
}

function DomainFeature({ ctx }: { ctx: Ctx }) {
  const { t, live, post } = ctx;
  const d = t.custom_domain as Any;
  return <Feature stops={D.stop.domain} title={S.student.domain.title} hint={d.domain ? D.domain.hint(d.domain, d.state ?? '') : D.domain.off} on={Boolean(d.enabled)} disabled={!live}
    onToggle={() => post(`/api/admin/tokens/${t.id}/domain-access`, { enabled: !d.enabled }, d.enabled ? D.domain.offDone(t.slug) : D.domain.on(t.slug))} />;
}

function BackendFeature({ ctx }: { ctx: Ctx }) {
  const { t, live, post } = ctx;
  const b = t.backend as Any;
  const u = b.usage as Any | undefined;
  const B = D.backend;
  const path = `/api/admin/tokens/${t.id}/backend`;
  const edit = async () => {
    const usage = u ?? { limit: 5000, period: 'month', used: 0 };
    const r = await ask({ title: B.editTitle(t.slug), text: B.editText(n(usage.used)), confirm: VERBS.save, fields: [
      { name: 'runs_limit', label: B.runsAllowed, type: 'number', value: usage.limit, min: 0, max: 1000000, required: true },
      { name: 'runs_period', label: B.per, options: D.periods, value: usage.period },
      { name: 'inflight', label: B.inflight, type: 'number', value: b.inflight_per_student || 0, min: 0, max: 500, required: true }] });
    if (r) await post(path, { runs_limit: Number(r.runs_limit), runs_period: r.runs_period, inflight_per_student: Number(r.inflight) }, B.saved);
  };
  const add = () => { const limit = Math.min((u?.limit ?? 5000) + 1000, 1000000); return post(path, { runs_limit: limit }, B.added(t.slug, n(limit))); };
  const [keys, setKeys] = useState(false);
  const E = S.student.backend.env;
  // the keys editor (F-env-json): the same editor and rights as the user, through the admin routes (not owner-only)
  const loadKeys = useCallback(() => teacherCall<{ env: Split }>(`${path}/env`).then((r) => r.env), [path]);
  const saveKeys = useCallback((variables: Own) => teacherCall<{ env: Split }>(`${path}/env/all`, 'PUT', { variables }).then((r) => r.env), [path]);
  return (
    <Feature stops={D.stop.backend} title={S.student.backend.title} hint={b.enabled ? B.onHint(b.state) : B.offHint} on={Boolean(b.enabled)} disabled={!live}
      onToggle={() => post(path, { enabled: !b.enabled }, b.enabled ? B.offDone(t.slug) : B.on(t.slug))}>
      {u ? <Meter label={B.runs} used={u.used} limit={u.limit} text={B.runsText(n(u.used), n(u.limit), per(u.period))} /> : null}
      <Buttons><Act onClick={edit}>{B.edit}</Act><Act onClick={add}>{B.add}</Act>
        {b.state === 'ready' || b.state === 'failed' ? <Act onClick={() => setKeys(true)}>{E.open}</Act> : null}</Buttons>
      <Dialog open={keys} onOpenChange={setKeys}>
        <DialogContent title={E.dialogTitle(t.slug)} description={E.text}>
          {keys ? <EnvEditor load={loadKeys} save={saveKeys} onSaved={ctx.reload} /> : null}
        </DialogContent>
      </Dialog>
    </Feature>
  );
}

function JobsFeature({ ctx }: { ctx: Ctx }) {
  const { t, live, post } = ctx;
  const b = t.backend as Any;
  const j = b.jobs as Any;
  const J = D.jobs;
  const path = `/api/admin/tokens/${t.id}/backend`;
  const edit = async () => {
    const r = await ask({ title: J.editTitle(t.slug), text: J.editText(j.used_today), confirm: VERBS.save, fields: [
      { name: 'jobs_per_day', label: J.perDay, type: 'number', value: j.per_day, min: 0, max: j.max.per_day, required: true },
      { name: 'jobs_concurrent', label: J.concurrent, type: 'number', value: j.concurrent, min: 1, max: j.max.concurrent, required: true },
      { name: 'jobs_minutes', label: J.minutes(j.max.minutes), type: 'number', value: j.minutes, min: 1, max: j.max.minutes, required: true }] });
    if (r) await post(path, { jobs_per_day: Number(r.jobs_per_day), jobs_concurrent: Number(r.jobs_concurrent), jobs_minutes: Number(r.jobs_minutes) }, J.saved);
  };
  return (
    <Feature stops={D.stop.jobs} title={D.master.names.jobs} hint={!b.enabled ? J.needsBackend : j.enabled ? J.onHint(j.minutes, Boolean(j.ready)) : J.offHint} on={Boolean(j.enabled)} disabled={!live || !b.enabled}
      onToggle={() => post(path, { jobs_enabled: !j.enabled }, j.enabled ? J.offDone(t.slug) : J.on(t.slug))}>
      <Meter label={J.today} used={j.used_today} limit={j.per_day} text={J.todayText(n(j.used_today), n(j.per_day), j.concurrent)} />
      <Buttons><Act onClick={edit}>{J.edit}</Act></Buttons>
    </Feature>
  );
}

function voiceText(a: Any, backend: Any) {
  const V = D.ai.voice;
  if (a.provider === 'gemini') return V.gemini;
  if (a.provider === 'bedrock') return V.bedrock;
  return (backend?.env_names ?? []).includes('VOICE_MODEL') ? V.own : V.openrouter(a.model ?? '');
}

function AiFeature({ ctx }: { ctx: Ctx }) {
  const { t, live, post } = ctx;
  const a = t.ai as Any;
  const A = D.ai;
  const path = `/api/admin/tokens/${t.id}/ai`;
  const edit = async () => {
    const providers: string[] = a.providers ?? [];
    const gemini = providers.includes('gemini');
    const fields: Parameters<typeof ask>[0]['fields'] = [
      { name: 'limit_usd', label: A.cap, type: 'number', value: a.limit_usd, min: 0.01, max: 20, step: 0.01, required: true },
      { name: 'period', label: A.per, options: D.periods, value: a.period }];
    if (gemini) fields.push({ name: 'provider', label: A.service, value: a.provider, options: providers.map((p) => [p, A.services[p] ?? p]) });
    fields.push({ name: 'model', label: A.model, value: a.model, maxLength: 80, required: true, ...(gemini ? { follows: { field: 'provider', by: {
      gemini: { value: a.gemini_models?.[0] ?? '', suggestions: a.gemini_models ?? [] },
      bedrock: { value: a.bedrock_models?.[0] ?? '', suggestions: a.bedrock_models ?? [] },
      openrouter: { value: a.default_model ?? '', suggestions: [a.default_model ?? ''] } } } } : {}) });
    const r = await ask({ title: A.editTitle(t.slug), text: gemini ? A.textCounted(usd(a.used_usd), providers.includes('bedrock')) : A.textOpenRouter(usd(a.used_usd)), fields, confirm: VERBS.save });
    if (!r) return;
    await post(path, { limit_usd: Number(r.limit_usd), period: r.period, model: r.model.trim(), ...(gemini ? { provider: r.provider } : {}) }, A.saved);
  };
  return (
    <Feature stops={D.stop.ai} title={S.student.backend.ai.title} hint={a.enabled ? A.onHint(a.model, Boolean(a.key_active)) : A.offHint} on={Boolean(a.enabled)} disabled={!live}
      onToggle={() => post(path, { enabled: !a.enabled }, a.enabled ? A.offDone(t.slug) : A.on(t.slug, usd(a.limit_usd), per(a.period)))}>
      <Meter label={A.spend} used={a.used_usd} limit={a.limit_usd} text={A.spendText(usd(a.used_usd), usd(a.limit_usd), per(a.period), a.approx_calls ? n(a.approx_calls) : '')} />
      <Small>{voiceText(a, t.backend as Any)}</Small>
      {a.logo_ideas_offered ? <Small>{a.logo_ideas ? A.logoOn : A.logoOff}</Small> : null}
      <Buttons>
        <Act onClick={edit}>{A.edit}</Act>
        {a.logo_ideas_offered ? <Act onClick={() => post(path, { logo_ideas: !a.logo_ideas }, a.logo_ideas ? A.logoDoneOff(t.slug) : A.logoDoneOn(t.slug))}>{a.logo_ideas ? A.logoButtonOff : A.logoButtonOn}</Act> : null}
      </Buttons>
    </Feature>
  );
}

function StorageFeature({ ctx }: { ctx: Ctx }) {
  const { t, live, post, reload } = ctx;
  const s = t.storage as Any;
  const ST = D.storage;
  const u = s.usage ?? { data_bytes: 0, items: 0, ops_used: 0 };
  const l = s.limits;
  const overview = useOnce(() => teacherCall<{ students?: { id: string; files?: { bytes: number; count: number } }[] }>('/api/admin/storage'), [t.id, s.enabled]);
  const files = s.enabled ? overview.data?.students?.find((r) => r.id === t.id)?.files : undefined;
  const path = `/api/admin/tokens/${t.id}/storage`;
  const edit = async () => {
    const r = await ask({ title: ST.editTitle(t.slug), text: ST.editText, confirm: VERBS.save, fields: [
      { name: 'data_mb', label: ST.dataMb, type: 'number', value: l.data_mb, min: 1, max: 100, required: true },
      { name: 'files_mb', label: ST.filesMb, type: 'number', value: l.files_mb, min: 1, max: 500, required: true },
      { name: 'ops_limit', label: ST.opsLimit, type: 'number', value: l.ops_limit, min: 0, max: 1000000, required: true },
      { name: 'ops_period', label: ST.per, options: D.periods, value: l.ops_period }] });
    if (r) await post(path, { data_mb: Number(r.data_mb), files_mb: Number(r.files_mb), ops_limit: Number(r.ops_limit), ops_period: r.ops_period }, ST.saved);
  };
  const clear = async () => {
    const r = await ask({ title: ST.clearTitle(t.slug), text: ST.clearText, confirm: ST.clearOk, danger: true, fields: [
      { name: 'scope', label: ST.scope, options: ST.scopes, value: 'all' }, { name: 'confirm', label: D.typeName(t.slug), required: true, placeholder: t.slug, maxLength: 40 }] });
    if (!(await confirmName(t.slug, r, ST.mismatch)) || !r) return;
    try {
      const { cleared } = await teacherCall<{ cleared: { items: number; files: number } }>(`${path}/clear`, 'POST', { scope: r.scope });
      toast(ST.cleared(cleared.items, cleared.files), { tone: 'success' });
      await reload();
      overview.reload();
    } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };
  return (
    <Feature stops={D.stop.storage} title={S.student.backend.storage.title} hint={s.enabled ? ST.onHint : ST.offHint} on={Boolean(s.enabled)} disabled={!live}
      onToggle={() => post(path, { enabled: !s.enabled }, s.enabled ? ST.offDone(t.slug) : ST.on(t.slug, l.data_mb, l.files_mb))}>
      <Meter label={ST.records} used={u.data_bytes} limit={l.data_mb * MB} text={ST.recordsText(mb(u.data_bytes), l.data_mb, n(u.items))} />
      {files ? <Meter label={ST.files} used={files.bytes} limit={l.files_mb * MB} text={ST.filesText(mb(files.bytes), l.files_mb, files.count)} /> : <Small>{ST.filesLoading(l.files_mb)}</Small>}
      <Meter label={ST.ops} used={u.ops_used} limit={l.ops_limit} text={ST.opsText(n(u.ops_used), n(l.ops_limit), per(l.ops_period))} />
      <Buttons><Act onClick={edit}>{ST.edit}</Act><Act danger onClick={clear}>{ST.clear}</Act></Buttons>
      <Small>{ST.privacy}</Small>
    </Feature>
  );
}

const tokenText = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(v % 1e6 ? 1 : 0)}M` : v >= 1000 ? `${Math.round(v / 1000)}k` : String(v));

function KnowledgeFeature({ ctx }: { ctx: Ctx }) {
  const { t, live, post, reload } = ctx;
  const k = t.knowledge as Any;
  const K = D.knowledge;
  const u = k.usage ?? { documents: 0, passages: 0, stored_bytes: 0, searches_used: 0, embed_tokens_month: 0 };
  const l = k.limits;
  const path = `/api/admin/tokens/${t.id}/knowledge`;
  const edit = async () => {
    const b = l.bounds;
    const field = (name: string) => ({ name, label: K.fields[name], type: 'number' as const, value: l[name], min: b[name][0], max: b[name][1], required: true });
    const r = await ask({ title: K.editTitle(t.slug), text: K.editText, confirm: VERBS.save, fields: [field('collections'), field('documents'), field('passages'), field('stored_mb'), field('upload_mb'),
      field('searches_limit'), { name: 'searches_period', label: K.fields.searches_period, options: D.periods, value: l.searches_period }, field('embed_tokens')] });
    if (!r) return;
    const body: Record<string, unknown> = { searches_period: r.searches_period };
    for (const name of ['collections', 'documents', 'passages', 'stored_mb', 'upload_mb', 'searches_limit', 'embed_tokens']) body[name] = Number(r[name]);
    await post(path, body, K.saved);
  };
  const clear = async () => {
    const r = await ask({ title: K.clearTitle(t.slug), text: K.clearText, confirm: K.clearOk, danger: true, fields: [{ name: 'confirm', label: D.typeName(t.slug), required: true, placeholder: t.slug, maxLength: 40 }] });
    if (!(await confirmName(t.slug, r, K.mismatch))) return;
    try {
      const { cleared } = await teacherCall<{ cleared: { removed: unknown[] } }>(`${path}/clear`, 'POST', {});
      toast(K.removed(cleared.removed.length), { tone: 'success' });
      await reload();
    } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };
  return (
    <Feature stops={D.stop.knowledge} title={D.master.names.knowledge} hint={k.enabled ? K.onHint : K.offHint} on={Boolean(k.enabled)} disabled={!live}
      onToggle={() => post(path, { enabled: !k.enabled }, k.enabled ? K.offDone(t.slug) : K.on(t.slug, l.documents))}>
      <Meter label={K.books} used={u.documents} limit={l.documents} text={K.booksText(n(u.documents), n(l.documents), l.collections)} />
      <Meter label={K.passages} used={u.passages} limit={l.passages} text={`${n(u.passages)} / ${n(l.passages)}`} />
      <Meter label={K.space} used={u.stored_bytes} limit={l.stored_mb * MB} text={`${mb(u.stored_bytes)} / ${l.stored_mb} MB`} />
      <Meter label={K.searches} used={u.searches_used} limit={l.searches_limit} text={`${n(u.searches_used)} / ${n(l.searches_limit)} ${per(l.searches_period)}`} />
      <Meter label={K.adding} used={u.embed_tokens_month} limit={l.embed_tokens} text={K.tokens(tokenText(u.embed_tokens_month), tokenText(l.embed_tokens))} />
      <Buttons><Act onClick={edit}>{K.edit}</Act><Act danger onClick={clear}>{K.clear}</Act></Buttons>
      <Small>{K.privacy}</Small>
    </Feature>
  );
}

function TracesFeature({ ctx }: { ctx: Ctx }) {
  const { t, live, post } = ctx;
  const x = t.traces as Any;
  const T = D.traces;
  const path = `/api/admin/tokens/${t.id}/traces`;
  const edit = async () => {
    const r = await ask({ title: T.editTitle(t.slug), text: T.editText, confirm: VERBS.save, fields: [
      { name: 'level', label: T.storedLabel, options: Object.entries(T.levels), value: x.level },
      { name: 'retention_days', label: T.keptLabel, options: T.keptOptions, value: x.retention_days },
      { name: 'student_view', label: T.viewLabel, options: Object.entries(T.views), value: x.student_view },
      { name: 'daily_limit', label: T.dailyLabel, type: 'number', value: x.daily_limit, min: 0, max: 100000, required: true }] });
    if (r) await post(path, { level: r.level, retention_days: Number(r.retention_days), student_view: r.student_view, daily_limit: Number(r.daily_limit) }, T.saved);
  };
  const clear = async () => {
    if (!(await ask({ title: T.clearTitle(t.slug), text: T.clearText, confirm: T.clearOk, danger: true }))) return;
    let total = 0;
    try {
      for (let more = true; more;) {
        const out = await teacherCall<{ removed: number; more: boolean }>(`${path}/clear`, 'POST', {});
        total += out.removed;
        more = out.more;
        if (more) toast(T.deleting(total), { ms: 1500 });
      }
      toast(T.deleted(total, t.slug), { tone: 'success' });
    } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };
  return (
    <Feature stops={D.stop.traces} title={D.master.names.traces} hint={x.enabled ? T.onHint(T.levels[x.level] ?? x.level, x.retention_days) : T.offHint} on={Boolean(x.enabled)} disabled={!live}
      onToggle={() => post(path, { enabled: !x.enabled }, x.enabled ? T.offDone(t.slug) : T.on(t.slug))}>
      <Facts rows={[[T.storedLabel, T.levels[x.level] ?? x.level], [T.keptLabel, T.kept(x.retention_days)], [T.viewLabel, T.sees(T.views[x.student_view] ?? x.student_view)], [T.dailyLabel, T.daily(n(x.daily_limit))]]} />
      <Buttons>
        <Act onClick={edit}>{T.change}</Act>
        <Act onClick={() => navigate('/admin/insights/traces', { slug: t.slug })}>{T.see}</Act>
        <Act danger onClick={clear}>{T.clear}</Act>
      </Buttons>
      <Small>{T.privacy}</Small>
    </Feature>
  );
}

function PlaygroundFeature({ ctx }: { ctx: Ctx }) {
  const { t, live, post } = ctx;
  const P = D.playground;
  const setup = useOnce(() => teacherCall<Any>('/api/admin/playground'), []);
  const s = setup.failed ? { failed: true } : setup.data;
  const setupText = !s ? P.checking : s.failed ? P.failed : !s.available ? (s.portal_url ? P.notSetUp : P.needsGoogle) : P.setUp(s.org, s.callback_url);
  const p = (t.playground as Any) ?? { enabled: false, state: 'off', people: {} };
  const path = `/api/admin/tokens/${t.id}/playground`;
  const people = Object.entries((p.people ?? {}) as Record<string, string>);
  const handOver = async () => {
    if (!(await ask({ title: P.handTitle(p.repo), text: P.handText, confirm: P.handOk }))) return;
    const data = await post(`${path}/release`, {}, P.handed);
    const url = data?.transfer_url as string | undefined;
    if (url && /^https:\/\/github\.com\//.test(url)) { navigator.clipboard.writeText(url).catch(() => undefined); window.open(url, '_blank', 'noopener'); }
  };
  const remove = async () => {
    const r = await ask({ title: P.deleteTitle(p.repo), text: P.deleteText, confirm: P.deleteOk, danger: true, fields: [{ name: 'confirm', label: D.typeName(t.slug), required: true, placeholder: t.slug, maxLength: 40 }] });
    if (r) await post(`${path}/delete`, { confirm: r.confirm.trim() }, P.deleted);
  };
  return (
    <Feature stops={D.stop.playground} title={D.master.names.playground} hint={!s?.available ? setupText : p.enabled ? P.onHint(p.repo || (P.states[p.state] ?? p.state)) : P.offHint} on={Boolean(p.enabled)} disabled={!live}
      onToggle={() => post(path, { enabled: !p.enabled }, p.enabled ? P.offDone(t.slug) : P.on(t.slug))}>
      <Small>{setupText}</Small>
      {p.google_people === 0 ? <p className="m-0 rounded-md border border-warning/40 px-3 py-2 text-sm text-warning" role="status">{P.noGoogle}</p> : null}
      <Facts rows={[
        [P.state, P.states[p.state] ?? p.state],
        ...(p.repo ? [[P.repo, <a key="r" href={p.url} target="_blank" rel="noopener" className="text-fg">{p.repo}</a>] as [string, ReactNode]] : []),
        ...(people.length ? [[P.people, people.map(([login, st]) => `${login} (${P.access(st)})`).join(', ')] as [string, string]] : []),
        ...(p.error ? [[P.problem, p.error] as [string, string]] : []),
      ]} />
      {p.repo ? (
        <Buttons>
          {p.state === 'ready' ? <Act onClick={() => post(`${path}/archive`, {}, P.archived)}>{P.archive}</Act> : null}
          {p.state === 'archived' && live ? <Act onClick={() => post(`${path}/unarchive`, {}, P.unarchived)}>{P.unarchive}</Act> : null}
          {['ready', 'archived'].includes(p.state) ? <Act onClick={handOver}>{P.handOver}</Act> : null}
          <Act danger onClick={remove}>{P.delete}</Act>
        </Buttons>
      ) : null}
    </Feature>
  );
}

function LeadsFeature({ ctx }: { ctx: Ctx }) {
  const { t, live, post } = ctx;
  const platformOwner = useTeacher().data?.staff.role === 'owner';
  const l = t.leads as Any;
  const L = D.leads;
  const path = `/api/admin/tokens/${t.id}/leads`;
  const clientsRes = useOnce(() => loadLeadClients().catch(() => ({ clients: [] as LeadClient[] })), [t.id]);
  const siteClients = clientsForSite(clientsRes.data?.clients ?? [], t.slug);
  const say = (message: string) => (data: Record<string, unknown>) => (data.pages ? L.pages(message, Number(data.pages)) : message);
  const edit = async () => {
    const r = await ask({ title: L.editTitle(t.slug), text: L.editText, confirm: VERBS.save, fields: [
      { name: 'business', label: L.business, value: l.business ?? '', maxLength: 80, placeholder: String(t.url ?? '').replace('https://', '').replace(/\/$/, '') },
      { name: 'heading', label: L.headingField, value: l.heading ?? '', maxLength: 80, required: true },
      { name: 'intro', label: L.intro, value: l.intro ?? '', maxLength: 200 },
      { name: 'interests', label: L.interests, value: (l.interests ?? []).join(', '), maxLength: 330 },
      { name: 'trigger', label: L.trigger, options: L.triggers, value: l.trigger },
      { name: 'delay', label: L.delay, type: 'number', value: l.delay, min: 5, max: 120, required: true },
      { name: 'numbers', label: L.numbers, value: (l.numbers ?? []).join(', '), maxLength: 120 },
      { name: 'followup', label: L.followup, options: L.followups, value: l.followup === true ? 'on' : l.followup === false ? 'off' : 'auto' }] });
    if (r) await post(path, { ...r, delay: Number(r.delay), followup: r.followup === 'auto' ? null : r.followup === 'on' }, say(L.saved));
  };
  const outside = (l.origins ?? []) as string[];
  const setOutside = async () => {
    const r = await ask({ title: L.outsideDialog(t.slug), text: L.outsideText, confirm: VERBS.save, fields: [
      { name: 'origins', label: L.outsideField, value: outside.join(', '), maxLength: 1000, placeholder: L.outsidePlaceholder }] });
    if (r) await post(path, { origins: r.origins }, L.outsideSaved);
  };
  const copyScript = async () => { await navigator.clipboard.writeText(String(l.script)); toast(L.outsideCopied, { ms: 1800 }); };
  const setOwner = async () => {
    const current = siteClients[0] ? ownerOf(siteClients[0]) : '';
    const r = await ask({ title: L.clientsOwnerTitle(t.slug), text: L.clientsOwnerText, confirm: VERBS.save, fields: [
      { name: 'email', label: L.clientsEmail, type: 'email', required: true, maxLength: 120, value: current }] });
    if (!r) return;
    try {
      const email = r.email.trim().toLowerCase();
      await setSiteOwner(clientsRes.data?.clients ?? [], t.slug, String(l.business || t.student_name || t.slug), email);
      toast(L.clientsOwnerSaved(email), { tone: 'success' });
      clientsRes.reload();
    } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };
  const removeViewer = async (client: LeadClient, email: string) => {
    const ok = await ask({ title: L.clientsRemoveTitle(email), text: L.clientsRemoveText, confirm: L.clientsRemove, danger: true });
    if (!ok) return;
    try {
      await removeSiteStaff(client, email);
      toast(L.clientsRemoved(email), { tone: 'success' });
      clientsRes.reload();
    } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };
  const viewers = siteClients.flatMap((c) => c.members.map((m) => ({ client: c, ...m })));
  return (
    <Feature stops={D.stop.leads} title={D.master.names.leads} hint={l.enabled ? L.onHint(Boolean(l.unmask)) : L.offHint} on={Boolean(l.enabled)} disabled={!live}
      onToggle={() => post(path, { enabled: !l.enabled }, say(l.enabled ? L.offDone(t.slug) : L.on(t.slug)))}>
      <Facts rows={[[L.heading, l.heading ?? ''], [L.interested, (l.interests ?? []).join(', ') || L.noChoice], [L.opens, (L.triggers.find(([v]) => v === l.trigger) ?? [l.trigger, l.trigger])[1]],
        [L.afterTap, (l.followup ?? l.trigger !== 'button') ? L.asks : L.counts]]} />
      <Buttons>
        <Act onClick={edit}>{L.edit}</Act>
        <Act onClick={() => post(path, { unmask: !l.unmask }, say(l.unmask ? L.masked : L.unmasked))}>{l.unmask ? L.mask : L.unmask}</Act>
        <Act onClick={() => navigate('/admin/leads')}>{L.open}</Act>
      </Buttons>
      <div className="border-t border-border pt-2.5 flex flex-col gap-1.5">
        <div className="text-xs font-medium">{L.clientsTitle}</div>
        <Small>{L.clientsHint}</Small>
        {!viewers.length ? <Small>{L.clientsNone}</Small> : (
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs">
            {viewers.map((v) => (
              <li key={`${v.client.id}:${v.email}`} className="flex flex-wrap items-center justify-between gap-2">
                <span><strong>{v.email}</strong> <span className="text-muted">· {S.leads.clients.roleLabel(v.role)} ({v.client.name})</span></span>
                {platformOwner && v.role === 'staff' ? <Act danger onClick={() => removeViewer(v.client, v.email)}>{L.clientsRemove}</Act> : null}
              </li>
            ))}
          </ul>
        )}
        <Buttons>
          {platformOwner ? <Act disabled={!live} onClick={setOwner}>{siteClients.length ? L.clientsOwnerChange : L.clientsOwnerSet}</Act> : null}
          <Act onClick={() => navigate('/admin/leads', { clients: '1' })}>{L.clientsManage}</Act>
        </Buttons>
      </div>
      {platformOwner ? (
        <div className="border-t border-border pt-2.5 flex flex-col gap-1.5">
          <div className="text-xs font-medium">{L.outsideTitle}</div>
          <Small>{L.outsideHint}</Small>
          <Small className="break-words">{outside.length ? outside.join(', ') : L.outsideNone}</Small>
          <Buttons>
            <Act disabled={!live} onClick={setOutside}>{L.outsideSet}</Act>
            {outside.length && l.script ? <Act onClick={copyScript}>{L.outsideCopy}</Act> : null}
          </Buttons>
        </div>
      ) : null}
      <Small>{L.privacy}</Small>
    </Feature>
  );
}

function FeedbackFeature({ ctx }: { ctx: Ctx }) {
  const { t, live, post } = ctx;
  const f = (t.site_feedback as Any) ?? { enabled: true };
  const F = D.feedback;
  return (
    <Feature stops={D.stop.feedback} title={F.title} hint={f.enabled ? F.onHint : F.offHint} on={Boolean(f.enabled)} disabled={!live}
      onToggle={() => post(`/api/admin/tokens/${t.id}/site-feedback`, { enabled: !f.enabled }, f.enabled ? F.offDone(t.slug) : F.on(t.slug))}>
      <Small>{F.text}</Small>
      <Buttons><Act onClick={() => navigate('/admin/inbox', { kind: 'feedback' })}>{F.open}</Act></Buttons>
    </Feature>
  );
}

function ChatFeature({ ctx }: { ctx: Ctx }) {
  const { t, live, post } = ctx;
  const C = D.chat;
  const c = t.site_chat as Any;
  const status = useOnce(() => teacherCall<Any>(`/api/admin/tokens/${t.id}/studio-chat`), [t.id, c.enabled]);
  const d = status.data;
  const hint = status.failed ? C.failed : !d ? C.checking : d.under18 === true ? C.under18 : !d.bot ? C.noBot : d.bot.off ? C.botOff(d.bot.name, d.bot.business) : c.enabled ? C.on(d.bot.name, d.bot.business) : C.bubble(d.bot.name, d.bot.business);
  const canTurnOn = Boolean(d?.bot) && d?.under18 !== true;
  return (
    <Feature stops={D.stop.chat} title={C.title} hint={hint} on={Boolean(c.enabled)} disabled={!live || (!c.enabled && !canTurnOn)}
      onToggle={() => post(`/api/admin/tokens/${t.id}/studio-chat`, { enabled: !c.enabled },
        (data) => (data.pages ? D.leads.pages(c.enabled ? C.doneOff(t.slug) : C.doneOn(t.slug), Number(data.pages)) : c.enabled ? C.doneOff(t.slug) : C.doneOn(t.slug)))}>
      <Facts rows={[[C.bot, d?.bot ? C.botValue(d.bot.name, d.bot.business) : C.noneLinked], [C.audience, d?.audience_note || '…']]} />
      <Small>{C.privacy}</Small>
    </Feature>
  );
}

export function FeatureList({ ctx }: { ctx: Ctx }) {
  const t = ctx.t as Any;
  const cards = [
    t.custom_domain?.available ? <DomainFeature key="domain" ctx={ctx} /> : null,
    t.backend?.available ? <BackendFeature key="backend" ctx={ctx} /> : null,
    t.backend?.available && t.backend.jobs ? <JobsFeature key="jobs" ctx={ctx} /> : null,
    t.backend?.available && t.ai?.available ? <AiFeature key="ai" ctx={ctx} /> : null,
    t.backend?.available && t.storage?.available ? <StorageFeature key="storage" ctx={ctx} /> : null,
    t.backend?.available && t.knowledge?.available ? <KnowledgeFeature key="knowledge" ctx={ctx} /> : null,
    t.backend?.available && t.traces?.available ? <TracesFeature key="traces" ctx={ctx} /> : null,
    t.playground?.available ? <PlaygroundFeature key="playground" ctx={ctx} /> : null,
    t.leads?.available ? <LeadsFeature key="leads" ctx={ctx} /> : null,
    t.site_feedback?.available ? <FeedbackFeature key="feedback" ctx={ctx} /> : null,
    t.site_chat?.available ? <ChatFeature key="chat" ctx={ctx} /> : null,
  ].filter(Boolean);
  return (
    <section className="flex flex-col gap-3" aria-label={D.features.title}>
      <h3 className="m-0 text-sm font-semibold">{D.features.title}</h3>
      <MasterSwitch ctx={ctx} />
      {cards.length ? cards : <Small>{D.features.none}</Small>}
    </section>
  );
}
