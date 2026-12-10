// The Playground's pages (web/playground.js, web/playground_admin.js, web/github.html + github_return.js; docs/PLAYGROUND.md):
// what the student's card offers in each state, the GitHub return page, and that no page ever keeps or prints a token.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const { playgroundPlan } = await import('../web/playground.js');
const { finishGitHub } = await import('../web/github_return.js');
const { setupText } = await import('../web/playground_admin.js');

const on = { available: true, enabled: true, state: 'off', people: {} };
const gh = { available: true, login: 'ann-gh' };
assert.deepEqual(playgroundPlan(null, gh), { kind: 'none' });
assert.deepEqual(playgroundPlan({ ...on, enabled: false }, gh), { kind: 'none' }, 'off for the project: nothing on the card');
assert.equal(playgroundPlan(on, { available: false }).kind, 'note', 'not set up: a plain note');
assert.equal(playgroundPlan(on, { available: true, login: null }).kind, 'connect');
assert.deepEqual(playgroundPlan(on, gh), { kind: 'make', retry: false, error: '' });
assert.deepEqual(playgroundPlan({ ...on, state: 'failed', error: 'GitHub answered 500' }, gh), { kind: 'make', retry: true, error: 'GitHub answered 500' });
assert.equal(playgroundPlan({ ...on, state: 'creating' }, gh).kind, 'creating');
const ready = { ...on, state: 'ready', repo: 'org/robot-club', url: 'https://github.com/org/robot-club', invitation_url: 'https://github.com/org/robot-club/invitations',
  editors: { claude: 'https://claude.ai/code', codespaces: 'https://codespaces.new/org/robot-club', githubdev: 'https://github.dev/org/robot-club' } };
assert.equal(playgroundPlan(ready, gh).kind, 'join', 'ready but not yet on it: get access');
assert.deepEqual(playgroundPlan({ ...ready, people: { 'ann-gh': 'invited' } }, gh), { kind: 'accept', url: ready.invitation_url });
const open = playgroundPlan({ ...ready, people: { 'ann-gh': 'in' } }, gh);
assert.equal(open.kind, 'open');
assert.equal(open.editors.codespaces, ready.editors.codespaces);
for (const state of ['archived', 'released']) assert.equal(playgroundPlan({ ...ready, state }, gh).kind, 'note');

// the return page: the code goes to the platform with the Google session, the address bar is cleaned, and a refusal is shown
let sent = null, went = null, forgot = 0;
const deps = { call: async (path, options) => { sent = { path, ...options }; return { login: 'ann-gh' }; }, go: (url) => { went = url; }, forget: () => { forgot += 1; } };
let r = await finishGitHub('?code=abc&state=xyz', deps);
assert.ok(r.ok && sent.path === '/api/student/google/github/finish' && sent.role === 'user' && sent.body.code === 'abc' && sent.body.state === 'xyz');
assert.equal(went, 'student.html?github=connected');
assert.equal(forgot, 1, 'the one-time code leaves the address bar');
r = await finishGitHub('?error=access_denied', deps);
assert.ok(!r.ok && /cancelled/.test(r.text));
r = await finishGitHub('', deps);
assert.ok(!r.ok);
r = await finishGitHub('?code=a&state=b', { ...deps, call: async () => { throw new Error('The GitHub sign-in could not be finished. Start again.'); } });
assert.ok(!r.ok && /Start again/.test(r.text));

assert.match(setupText({ available: true, org: 'class-sites', callback_url: 'https://x.cloudfront.net/github.html' }), /class-sites.*github\.html/);
assert.match(setupText({ available: false, portal_url: '' }), /Google sign-in/);

// wiring and hygiene
const google = read('web/google.js'), teacher = read('web/teacher.js'), html = read('web/github.html');
assert.ok(google.includes("['playground', 'Playground (a ready GitHub repo, no setup)']"), 'a student can ask for it with a new project');
assert.ok(google.includes('playgroundRow(s, github, reload)'), 'every project card has the Playground row');
assert.ok(teacher.includes('playgroundFeature(t, {'), 'the drawer has the Playground section');
assert.ok(html.includes('src="github_return.js"') && html.includes('<meta name="referrer" content="no-referrer">'), 'the return page loads its script and sends no referrer');
for (const f of ['web/playground.js', 'web/playground_admin.js', 'web/github_return.js']) {
  const text = read(f);
  assert.ok(!/localStorage|sessionStorage|indexedDB/.test(text), `${f} keeps nothing in the browser`);
  assert.ok(!/console\.(log|info|debug)/.test(text), `${f} writes nothing to the console`);
  assert.ok(!/innerHTML/.test(text), `${f} never writes HTML from data`);
}
console.log('test_playground_page.mjs: all passed');
