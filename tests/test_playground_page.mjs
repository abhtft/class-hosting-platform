// The Playground's pages (web/playground.js, web/playground_admin.js, web/github.html + github_return.js; docs/PLAYGROUND.md):
// what the student's card offers in each state, the GitHub return page, and that no page ever keeps or prints a token.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const { playgroundPlan, projectPagePlan, githubReturnNotice, openHelp } = await import('../web/playground.js');
const { finishGitHub } = await import('../web/github_return.js');
const { setupText } = await import('../web/playground_admin.js');

const on = { available: true, enabled: true, state: 'off', people: {} };
const gh = { available: true, login: 'ann-gh' };
assert.deepEqual(playgroundPlan(null, gh), { kind: 'none' });
assert.deepEqual(playgroundPlan({ ...on, enabled: false }, gh), { kind: 'off' }, 'off for the project, App stored: a hint to ask the teacher');
assert.deepEqual(playgroundPlan({ ...on, enabled: false }, { available: false }), { kind: 'none' }, 'off and the App not stored: nothing on the card');
assert.deepEqual(playgroundPlan({ ...on, enabled: false }, null), { kind: 'none' });
assert.deepEqual(playgroundPlan({ ...on, available: false }, gh), { kind: 'none' }, 'no template parameter: nothing at all');
assert.match(playgroundPlan(on, { available: false }).text, /admin/, 'switched on but the App is not stored: says who has to act');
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
assert.equal(open.login, 'ann-gh', 'the open row knows which GitHub account the repo opens for');
const help = openHelp(open).join(' ');
assert.match(help, /private.*signed in to GitHub as ann-gh/, 'says the repo opens only for the connected account');
assert.match(help, /not a normal Claude chat/, 'says a plain Claude chat cannot open it');
assert.match(help, /Claude GitHub App to org/, 'says who adds the Claude GitHub App and where');
assert.match(help, /Check my access/);
assert.doesNotMatch(openHelp({ ...open, editors: { codespaces: 'x' } }).join(' '), /Claude Code/, 'no Claude Code advice when the teacher hid that editor');
for (const state of ['archived', 'released']) assert.equal(playgroundPlan({ ...ready, state }, gh).kind, 'note');

// the project page (token session or "Open"): state and editor links, never the GitHub actions (they need the Google sign-in)
assert.deepEqual(projectPagePlan({ ...on, enabled: false }), { kind: 'none' });
assert.deepEqual(projectPagePlan(null), { kind: 'none' });
assert.match(projectPagePlan(on).text, /Make my playground.*Sign in with Google/);
assert.match(projectPagePlan(on, { fromProjects: true }).text, /My projects/);
assert.match(projectPagePlan({ ...on, state: 'failed', error: 'GitHub answered 500' }).text, /GitHub answered 500/);
assert.equal(projectPagePlan({ ...on, state: 'creating' }).kind, 'note');
assert.match(projectPagePlan({ ...on, google_people: 0 }).text, /signed in with Google/, 'a token-only project: says the Google sign-in is needed');
const page = projectPagePlan(ready);
assert.equal(page.kind, 'open');
assert.equal(page.editors.githubdev, ready.editors.githubdev);
for (const state of ['archived', 'released']) assert.equal(projectPagePlan({ ...ready, state }).kind, 'note');

// back from GitHub: one notice, and the flag leaves the address bar
let cleaned = 0, said = '';
assert.equal(githubReturnNotice('?github=connected', () => { cleaned += 1; }, (t) => { said = t; }), true);
assert.ok(cleaned === 1 && /GitHub connected/.test(said));
assert.equal(githubReturnNotice('', () => { cleaned += 1; }, () => {}), false);
assert.equal(cleaned, 1);

// the return page: the code goes to the platform with the Google session, the address bar is cleaned, and a refusal is shown
let sent = null, went = null, forgot = 0;
const deps = { call: async (path, options) => { sent = { path, ...options }; return { login: 'ann-gh' }; }, go: (url) => { went = url; }, forget: () => { forgot += 1; } };
let r = await finishGitHub('?code=abc&state=xyz', deps);
assert.ok(r.ok && sent.path === '/api/student/google/github/finish' && sent.role === 'user' && sent.body.code === 'abc' && sent.body.state === 'xyz');
assert.equal(went, 'app/index.html#/workspace/projects?github=connected');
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
const studentJs = read('web/student.js'), studentHtml = read('web/student.html');
assert.ok(studentHtml.includes('<div id="playground" class="card stack hidden"></div>'), 'the project page has a Playground card');
assert.ok(studentJs.includes("renderPlaygroundCard($('playground'), token"), 'the project page draws it');
assert.ok(google.includes('githubReturnNotice()'), 'the projects page says when GitHub was connected');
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
