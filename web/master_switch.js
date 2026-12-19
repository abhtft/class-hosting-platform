// "All features" master switch at the top of a project's Features list in the teacher drawer (docs/MASTER_SWITCH.md).
// One click switches on every feature switch the project's drawer shows (or, when all are on, switches them all off).
// It calls the same per-feature routes as the single switches, one after another, so each feature keeps its own default
// caps and checks. Nothing new on the server: no new route, AWS resource or permission.
import { ask, h, toast } from './common.js';

/**
 * The feature switches a project's drawer shows, in the order they are switched on.
 * Mirrors the conditions in teacher.js drawerContent(). Background jobs come after the backend they need.
 */
export function projectSwitches(t) {
  const list = [];
  const add = (key, title, on, path, field = 'enabled', needs = null) => list.push({ key, title, on: !!on, path: `/api/admin/tokens/${t.id}/${path}`, field, needs });
  if (t.custom_domain?.available) add('domain', 'Custom domain', t.custom_domain.enabled, 'domain-access');
  if (t.backend?.available) {
    add('backend', 'Backend', t.backend.enabled, 'backend');
    if (t.backend.jobs) add('jobs', 'Background jobs', t.backend.jobs.enabled, 'backend', 'jobs_enabled', 'backend');
    if (t.ai?.available) add('ai', 'Platform AI', t.ai.enabled, 'ai');
    if (t.storage?.available) add('storage', 'Platform storage', t.storage.enabled, 'storage');
    if (t.knowledge?.available) add('knowledge', 'Platform knowledge', t.knowledge.enabled, 'knowledge');
    if (t.traces?.available) add('traces', 'Traces', t.traces.enabled, 'traces');
  }
  if (t.playground?.available) add('playground', 'Playground', t.playground.enabled, 'playground');
  if (t.leads?.available) add('leads', 'Lead card', t.leads.enabled, 'leads');
  if (t.site_feedback?.available) add('feedback', 'Feedback button', t.site_feedback.enabled, 'site-feedback');
  return list;
}

/** 'on' when every switch is on, 'off' when none is, 'mixed' otherwise, 'none' when the project has no switches. */
export function masterState(list) {
  if (!list.length) return 'none';
  const on = list.filter((s) => s.on).length;
  return on === list.length ? 'on' : on === 0 ? 'off' : 'mixed';
}

/** What a click does: off or mixed switches the rest on (in order); all on switches everything off (in reverse, so jobs go before the backend). */
export function planFor(list) {
  const turnOn = masterState(list) !== 'on';
  const steps = turnOn ? list.filter((s) => !s.on) : list.filter((s) => s.on).reverse();
  return { turnOn, steps };
}

/** Runs the steps one at a time. A step whose prerequisite failed is skipped, not sent. Returns the titles done and failed. */
export async function runPlan({ turnOn, steps }, call) {
  const done = [], failed = [];
  const failedKeys = new Set();
  for (const s of steps) {
    if (turnOn && s.needs && failedKeys.has(s.needs)) { failed.push({ title: s.title, error: `needs ${steps.find((x) => x.key === s.needs)?.title || s.needs}` }); failedKeys.add(s.key); continue; }
    try {
      await call(s.path, { method: 'POST', body: { [s.field]: turnOn } });
      done.push(s.title);
    } catch (e) {
      failed.push({ title: s.title, error: e.message });
      failedKeys.add(s.key);
    }
  }
  return { done, failed };
}

export function summaryText(slug, turnOn, { done, failed }) {
  const verb = turnOn ? 'on' : 'off';
  const parts = [];
  if (done.length) parts.push(`Switched ${verb} for ${slug}: ${done.join(', ')}`);
  if (failed.length) parts.push(`Not switched ${verb}: ${failed.map((f) => `${f.title} (${f.error})`).join('; ')}`);
  return parts.join('. ') || 'Nothing to change';
}

/** The master switch row. Returns null when the project has fewer than two switches (a master switch would add nothing). */
export function masterSwitch(t, { live, call, reload }) {
  const list = projectSwitches(t);
  if (list.length < 2) return null;
  const state = masterState(list);
  const count = list.filter((s) => s.on).length;
  let busy = false;
  const click = async () => {
    if (busy) return;
    const plan = planFor(list);
    const names = plan.steps.map((s) => s.title).join(', ');
    const yes = await ask(plan.turnOn
      ? { title: `Switch on all features for ${t.slug}?`, text: `This switches on: ${names}. Each one starts with its usual default caps (Platform AI spends real money up to its cap), and you can still switch any of them off one by one.`, confirm: 'Switch all on' }
      : { title: `Switch off all features for ${t.slug}?`, text: `This switches off: ${names}. Nothing is deleted: data, books, repos and settings are kept and come back when you switch a feature on again. The backend stops answering and the AI key stops working at once.`, confirm: 'Switch all off', danger: true });
    if (!yes) return;
    busy = true;
    const result = await runPlan(plan, call);
    toast(summaryText(t.slug, plan.turnOn, result));
    await reload();
  };
  return h('section', { class: `feature master-switch ${state === 'on' ? 'on' : ''}` },
    h('div', { class: 'feature-head' },
      h('div', {}, h('h3', {}, 'All features'), h('div', { class: 'small muted' }, `${count} of ${list.length} on · ${state === 'on' ? 'switch off to turn every feature off' : 'switch on to turn every feature on'}`)),
      h('button', { class: 'switch', role: 'switch', 'aria-checked': state === 'mixed' ? 'mixed' : String(state === 'on'), 'aria-label': 'All features', disabled: live ? null : true, onclick: click },
        h('span', { class: 'knob' }))));
}
