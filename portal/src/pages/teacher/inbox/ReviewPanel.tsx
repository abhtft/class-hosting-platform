// The side panel for Inbox rows that need more than a button (native since retiring the classic portal, phase 4): Make live for a
// project, a request for AWS extras, a request for a new project (Approve with changes) and a report about a site (take it offline).
import { Button } from '@/components/ui/button';
import { ReleaseSection } from '@/components/project/ReleaseSection';
import { api } from '@/lib/api';
import { ask } from '@/lib/ask';
import { featureFields, featuresFromAnswer, featuresText, type AskedFeatures } from '@/lib/access';
import { dateTime, usd } from '@/lib/format';
import { reviewTarget, type InboxRow } from '@/lib/inbox';
import { shown } from '@/lib/limits';
import { navigate } from '@/lib/router';
import { S } from '@/lib/strings';
import { useTeacher } from '@/lib/teacher-data';
import { toast } from '@/lib/toast';

const R = S.inbox.panel;
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- requests come from the API as they are

function useAct(onDone: () => void) {
  const teacher = useTeacher();
  return async (path: string, body: unknown, message: string) => {
    try {
      await api(path, { method: 'POST', body, role: 'teacher' });
      toast(message, { tone: 'success' });
      await teacher.reload();
      onDone();
    } catch (e) { toast((e as Error).message, { tone: 'danger' }); }
  };
}

const Quote = ({ label, text }: { label: string; text?: string }) => (text ? <p className="m-0 text-sm"><strong>{label}: </strong><span className="text-muted">“{text}”</span></p> : null);

function Extras({ w, onDone }: { w: Any; onDone: () => void }) {
  const act = useAct(onDone);
  const E = R.extras;
  const j = w.justification ?? {};
  const base = `/api/admin/tokens/${w.token_id}/resource-requests/${w.id}`;
  const value = (p: Any, v: unknown) => shown({ kind: 'number', value: v, unit: p.unit });
  const plan = w.plan as Any | undefined;
  const waitingPlan = Boolean(plan && (plan.status !== 'ready' || plan.problems?.length));
  const line = (it: Any) => {
    if (it.kind === 'proposal' && it.proposal) return E.proposal(it.proposal.service, it.proposal.what);
    const parts = (it.params ?? []).filter((p: Any) => p.asked != null).map((p: Any) => `${p.label}: ${value(p, p.current)} → ${value(p, p.asked)}`);
    return `${it.on ? it.title : E.switchOn(it.title)}${parts.length ? ` · ${parts.join(', ')}` : ''}${it.est_monthly_usd != null ? E.cost(usd(it.est_monthly_usd)) : ''}`;
  };
  const approve = async () => {
    const r = await ask({ title: E.approveTitle(w.slug), text: E.approveText((w.items ?? []).map((i: Any) => i.title).join(', '), plan?.plan_id ?? ''), confirm: E.approveOk,
      fields: [{ name: 'reason', label: E.note, maxLength: 300 }] });
    if (r) await act(`${base}/approve`, { reason: r.reason, ...(plan ? { plan_id: plan.plan_id } : {}) }, plan ? E.approvedAws : E.approved);
  };
  const decline = async () => {
    const r = await ask({ title: E.declineTitle(w.slug), text: E.declineText, confirm: E.declineOk, danger: true, fields: [{ name: 'reason', label: E.declineField, maxLength: 300 }] });
    if (r) await act(`${base}/deny`, { reason: r.reason }, E.declined);
  };
  const adjust = async () => {
    const fields: Parameters<typeof ask>[0]['fields'] = [];
    for (const it of (w.items ?? []) as Any[]) {
      fields.push({ name: `keep:${it.capability}`, label: it.title, options: E.keep, value: 'yes' });
      for (const p of it.params ?? []) {
        if (p.asked == null) continue;
        fields.push({ name: `num:${it.capability}:${p.name}`, label: E.range(p.label, value(p, p.minimum), value(p, p.maximum), value(p, p.current)),
          type: 'number', min: p.minimum, max: p.maximum, step: p.integer ? '1' : '0.01', value: p.asked, required: true });
      }
    }
    fields.push({ name: 'reason', label: E.changed, maxLength: 300 });
    const r = await ask({ title: E.adjustTitle(w.slug), text: E.adjustText(Boolean(plan)), fields, confirm: E.adjustOk(Boolean(plan)) });
    if (!r) return;
    const items = ((w.items ?? []) as Any[]).filter((it) => r[`keep:${it.capability}`] === 'yes').map((it) => ({
      capability: it.capability,
      params: Object.fromEntries((it.params ?? []).filter((p: Any) => p.asked != null).map((p: Any) => [p.name, Number(r[`num:${it.capability}:${p.name}`])])),
    }));
    if (!items.length) { await decline(); return; }
    await act(`${base}/approve`, { items, reason: r.reason, ...(plan ? { plan_id: plan.plan_id } : {}) }, E.adjusted(Boolean(plan)));
  };
  const askChanges = async () => {
    const r = await ask({ title: E.askTitle(w.slug), text: E.askText, confirm: E.askOk, fields: [{ name: 'reason', label: E.askField, type: 'textarea', maxLength: 300, required: true }] });
    if (r) await act(`${base}/ask`, { reason: r.reason }, E.asked);
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-xs text-muted">{`${w.slug} · ${E.drafted[w.drafted_by] ?? E.written} · ${dateTime(w.created_at)}`}</p>
      <Quote label={E.goal} text={j.goal} /><Quote label={E.why} text={j.why_needed} /><Quote label={E.considered} text={j.alternatives} /><Quote label={E.data} text={j.data_touched} />
      <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-sm">{((w.items ?? []) as Any[]).map((it, i) => <li key={i}>{line(it)}</li>)}</ul>
      {plan ? (
        plan.status === 'creating' ? <p className="m-0 text-sm text-muted">{E.planCreating}</p>
          : plan.status === 'failed' ? <p className="m-0 text-sm text-danger">{E.planFailed(plan.error)}</p>
          : (
            <div className="flex flex-col gap-1 text-sm">
              <strong>{E.planTitle(plan.plan_id ?? '', plan.stack)}</strong>
              <ul className="m-0 list-disc pl-5">{plan.no_change ? <li>{E.noChange}</li> : (plan.changes as Any[]).map((c, i) => <li key={i}>{`${c.action} ${c.type} (${c.id})${c.replacement === 'True' ? E.replaces : ''}`}</li>)}</ul>
              {plan.permissions?.length ? <span className="text-muted">{E.mayThen(plan.permissions.join(' '))}</span> : null}
              {plan.problems?.length ? <span className="text-danger">{E.blocked(plan.problems.join('; '))}</span> : null}
            </div>
          )
      ) : null}
      {w.state === 'provisioning' ? <p className="m-0 text-sm text-muted">{E.provisioning}</p> : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="primary" disabled={waitingPlan} onClick={approve}>{E.approve}</Button>
          <Button size="sm" variant="outline" onClick={adjust}>{E.adjust}</Button>
          <Button size="sm" variant="outline" onClick={askChanges}>{E.ask}</Button>
          <Button size="sm" variant="ghost" className="text-danger" onClick={decline}>{E.decline}</Button>
        </div>
      )}
    </div>
  );
}

function ProjectRequest({ r, onDone }: { r: Any; onDone: () => void }) {
  const act = useAct(onDone);
  const P = R.project;
  const asked = r.requested ?? {};
  const features = (asked.features ?? {}) as AskedFeatures;
  const base = `/api/admin/access-requests/${r.id}/decide`;
  const change = async () => {
    const a = await ask({ title: P.changeTitle, text: P.changeText(asked.days, featuresText(features, P.features)), confirm: P.changeOk, fields: [
      { name: 'days', label: P.days, type: 'number', min: 1, value: asked.days, required: true },
      { name: 'slug', label: P.slug, value: asked.slug ?? '', maxLength: 30 },
      ...featureFields(features, P.features),
      { name: 'note', label: P.note, maxLength: 500 }] });
    if (!a) return;
    await act(base, { action: 'modify', granted: { days: Number(a.days), slug: a.slug.trim(), features: featuresFromAnswer(a, features, Object.keys(P.features.labels)) }, note: a.note }, P.changed);
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-sm">{P.asked(asked.days, asked.slug ?? '', featuresText(features, P.features))}</p>
      {r.note ? <p className="m-0 text-sm text-muted">“{r.note}”</p> : null}
      {r.error ? <p className="m-0 rounded-md border border-warning/40 px-3 py-2 text-sm text-warning">{P.failed(r.error)}</p> : null}
      <p className="m-0 text-xs text-muted">{dateTime(r.created_at)}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" onClick={() => act(base, { action: 'accept' }, S.inbox.accepted(r.requester?.name || r.requester?.email || ''))}>{P.approve}</Button>
        <Button size="sm" variant="outline" onClick={change}>{P.change}</Button>
      </div>
    </div>
  );
}

function Report({ item, onDone }: { item: Any; onDone: () => void }) {
  const act = useAct(onDone);
  const P = R.report;
  const p = item.project as Any | undefined;
  const offline = async () => {
    if (!p || !(await ask({ title: P.offlineTitle(p.slug), text: P.offlineText(item.site), confirm: P.offlineOk, danger: true }))) return;
    try { await api(`/api/admin/tokens/${p.token_id}/offline`, { method: 'POST', body: {}, role: 'teacher' }); } catch (e) { toast((e as Error).message, { tone: 'danger' }); return; }
    await act(`/api/admin/feedback/${item.id}/status`, { status: 'acted' }, P.done(p.slug));
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-xs text-muted">{`${p ? P.project(p.slug, Boolean(p.archived), Boolean(p.revoked)) : P.noProject} · ${dateTime(item.created_at)}`}</p>
      <p className="m-0 whitespace-pre-wrap text-sm">{item.message}</p>
      <div className="flex flex-wrap gap-2">
        {p && !p.archived && !p.revoked ? <Button size="sm" variant="danger" onClick={offline}>{P.offline}</Button> : null}
        <Button size="sm" variant="outline" onClick={() => act(`/api/admin/feedback/${item.id}/status`, { status: 'acted' }, S.inbox.reportActed)}>{S.inbox.acted}</Button>
        <Button size="sm" variant="ghost" onClick={() => act(`/api/admin/feedback/${item.id}/status`, { status: 'dismissed' }, S.inbox.reportDismissed)}>{S.inbox.dismiss}</Button>
      </div>
    </div>
  );
}

export function ReviewPanel({ row, onDone }: { row: InboxRow; onDone: () => void }) {
  const teacher = useTeacher();
  const target = reviewTarget(row);
  const s = row.source as Any;
  if (!target) return null;
  if (target.kind === 'live') {
    const t = teacher.data?.tokens.find((x) => x.id === target.id) ?? s;
    return (
      <div className="flex flex-col gap-3">
        <ReleaseSection release={t.release as never} base={`/api/admin/tokens/${t.id}`} role="teacher" who="admin" onChanged={() => teacher.reload()} />
        <div><Button size="sm" variant="outline" onClick={() => navigate(`/admin/projects/${t.id}`)}>{R.openProject}</Button></div>
      </div>
    );
  }
  if (target.kind === 'extras') return <Extras w={s} onDone={onDone} />;
  if (target.kind === 'project') return <ProjectRequest r={s} onDone={onDone} />;
  return <Report item={s} onDone={onDone} />;
}
