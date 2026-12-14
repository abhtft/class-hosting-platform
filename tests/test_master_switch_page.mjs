// Checks for the "All features" master switch in the teacher drawer (web/master_switch.js, docs/MASTER_SWITCH.md).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// A Windows checkout with core.autocrlf writes CRLF; the repo stores LF. Compare with LF so the text checks behave the same everywhere.
const read = (f) => readFileSync(join(root, f), 'utf8').replace(/\r\n/g, '\n');
const { projectSwitches, masterState, planFor, runPlan, summaryText } = await import('../web/master_switch.js');

const project = (over = {}) => ({
  id: 'tok1', slug: 'amy',
  custom_domain: { available: true, enabled: false },
  backend: { available: true, enabled: false, jobs: { enabled: false } },
  ai: { available: true, enabled: false },
  storage: { available: true, enabled: false },
  knowledge: { available: true, enabled: false },
  traces: { available: true, enabled: false },
  playground: { available: true, enabled: false },
  leads: { available: true, enabled: false },
  ...over,
});

// The list mirrors the drawer, in switch-on order, with background jobs after the backend.
const all = projectSwitches(project());
assert.deepEqual(all.map((s) => s.key), ['domain', 'backend', 'jobs', 'ai', 'storage', 'knowledge', 'traces', 'playground', 'leads']);
assert.equal(all.find((s) => s.key === 'jobs').field, 'jobs_enabled', 'jobs use the backend route with jobs_enabled');
assert.equal(all.find((s) => s.key === 'jobs').path, '/api/admin/tokens/tok1/backend');
assert.equal(all.find((s) => s.key === 'domain').path, '/api/admin/tokens/tok1/domain-access');

// Features the platform does not offer are not in the list; without a backend, the backend's features are not either.
const small = projectSwitches(project({ backend: { available: false }, custom_domain: { available: false }, leads: undefined }));
assert.deepEqual(small.map((s) => s.key), ['playground']);
const withFeedback = projectSwitches(project({ site_feedback: { available: true, enabled: true } }));
assert.equal(withFeedback.at(-1).key, 'feedback', 'the site Feedback button switch comes last');
assert.equal(withFeedback.at(-1).path, '/api/admin/tokens/tok1/site-feedback');
assert.equal(withFeedback.at(-1).on, true, 'the Feedback button starts on');

// State: on, off, mixed, none.
assert.equal(masterState(all), 'off');
assert.equal(masterState([]), 'none');
const mixed = projectSwitches(project({ ai: { available: true, enabled: true } }));
assert.equal(masterState(mixed), 'mixed');
const full = all.map((s) => ({ ...s, on: true }));
assert.equal(masterState(full), 'on');

// A click from mixed switches on only the ones that are off; from all on, switches all off in reverse order.
const upPlan = planFor(mixed);
assert.equal(upPlan.turnOn, true);
assert.ok(!upPlan.steps.some((s) => s.key === 'ai'), 'already-on switches are not sent again');
const downPlan = planFor(full);
assert.equal(downPlan.turnOn, false);
assert.equal(downPlan.steps[0].key, 'leads');
assert.ok(downPlan.steps.findIndex((s) => s.key === 'jobs') < downPlan.steps.findIndex((s) => s.key === 'backend'), 'jobs go off before the backend');

// Running: one POST per step with the right body; a failure is reported and jobs are skipped when the backend failed.
const sent = [];
const result = await runPlan(planFor(all), async (path, opts) => {
  sent.push([path, opts]);
  if (path.endsWith('/backend') && opts.body.enabled) throw new Error('backend refused');
  return {};
});
assert.ok(sent.every(([, o]) => o.method === 'POST'));
assert.deepEqual(sent.find(([p]) => p.endsWith('/leads'))[1].body, { enabled: true });
assert.ok(!sent.some(([, o]) => 'jobs_enabled' in o.body), 'jobs are not sent after the backend failed');
assert.deepEqual(result.failed.map((f) => f.title), ['Backend', 'Background jobs']);
assert.equal(result.done.length, 7);
const text = summaryText('amy', true, result);
assert.ok(text.includes('Switched on for amy') && text.includes('Backend (backend refused)') && text.includes('Background jobs (needs Backend)'));
const offSent = [];
await runPlan(downPlan, async (path, opts) => { offSent.push(opts.body); });
assert.ok(offSent.every((b) => Object.values(b)[0] === false), 'switching off sends false');

// Wiring: the drawer shows it above the features; the switch can show mixed; a revoked project's switch is disabled.
const teacher = read('web/teacher.js');
const page = read('web/master_switch.js');
assert.ok(teacher.includes("import { masterSwitch } from './master_switch.js';"));
assert.ok(teacher.includes("'Features'),\n    masterSwitch(t, { live, call, reload: load }),"), 'the master switch sits at the top of Features');
assert.ok(page.includes("'aria-checked': state === 'mixed' ? 'mixed'"), 'mixed state is exposed to screen readers');
assert.ok(page.includes('disabled: live ? null : true'), 'locked when the token is revoked');
assert.ok(page.includes('list.length < 2) return null'), 'hidden when there is nothing to group');
assert.ok(read('web/shared.css').includes('.switch[aria-checked="mixed"]'), 'mixed has its own look');
assert.ok(!/localStorage|sessionStorage|console\.(log|info|debug)/.test(page), 'nothing is kept in the browser or logged');
console.log('test_master_switch_page.mjs: all passed');
