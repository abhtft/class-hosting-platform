// The Playground's pages (the new portal's My projects row, project page card and owner's Playground section; web/github.html +
// github_return.js; docs/PLAYGROUND.md): the GitHub return page, the portal's wiring, and that no page ever keeps or prints a token.
// The card's rules (playgroundPlan, projectPagePlan) are tested in portal/src/lib/google-home.test.ts and start-here.test.ts.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const { finishGitHub } = await import('../web/github_return.js');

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

// wiring and hygiene
for (const gone of ['web/playground.js', 'web/playground_admin.js']) assert.ok(!existsSync(join(root, gone)), `${gone} is gone with the classic pages`);
const strings = read('portal/src/lib/strings.ts'), html = read('web/github.html');
assert.ok(read('portal/src/pages/student/MyProjects.tsx').includes('playgroundPlan(site.playground, github)'), 'every project card in My projects has the Playground row');
assert.ok(read('portal/src/pages/student/StudentApp.tsx').includes('S.student.home.githubConnected'), 'My projects says when GitHub was connected');
assert.ok(strings.includes("playground: 'Playground (a ready GitHub repo, no setup)'"), 'a user can ask for it with a new project');
assert.ok(/signed in to GitHub as \$\{login\}/.test(strings) && strings.includes('not a normal Claude chat') && strings.includes('Check my access'), 'the open row explains who the repo opens for and where to use it');
assert.ok(read('portal/src/pages/teacher/projects/details/features.tsx').includes('P.setUp(s.org, s.callback_url)'), 'the owner sees how the GitHub App is set up');
assert.ok(html.includes('src="github_return.js"') && html.includes('<meta name="referrer" content="no-referrer">'), 'the return page loads its script and sends no referrer');
for (const f of ['web/github_return.js', 'portal/src/pages/student/publish/PlaygroundCard.tsx']) {
  const text = read(f);
  assert.ok(!/localStorage|sessionStorage|indexedDB/.test(text), `${f} keeps nothing in the browser`);
  assert.ok(!/console\.(log|info|debug)/.test(text), `${f} writes nothing to the console`);
  assert.ok(!/innerHTML|dangerouslySetInnerHTML/.test(text), `${f} never writes HTML from data`);
}
console.log('test_playground_page.mjs: all passed');
