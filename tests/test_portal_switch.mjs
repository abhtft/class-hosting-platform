// Retiring the classic portal (web/portal-switch.js): every address of the classic pages opens the new portal (phase 1), Google returns of the
// owner, admins and users go on to the new portal's #/signin, the user view and the GitHub return open there too (phase 2), an old saved classic
// choice is removed, and the page is hidden while it moves. Since phase 6 the classic pages are only forwarders: no classic screen is left.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const code = read('web/portal-switch.js');
const ADMIN = JSON.stringify({ verifier: 'v', state: 's', purpose: 'admin' });
const USER = JSON.stringify({ verifier: 'v', state: 's', purpose: 'student' });

/** Run the script as a page at `url` would; returns what it did. */
function open(url, { stored = null, pkce = null, google = false, student = false, storage = true } = {}) {
  const u = new URL(url, 'https://portal.test');
  const did = { replaced: null, saved: stored, hidden: false };
  const local = storage ? { getItem: (k) => (k === 'portal-choice' ? did.saved : null), removeItem: (k) => { if (k === 'portal-choice') did.saved = null; } }
    : { getItem() { throw new Error('no storage'); }, removeItem() { throw new Error('no storage'); } };
  const session = storage ? { getItem: (k) => ({ 'google-pkce': pkce, 'session-user': google ? 'jwt' : null, 'session-student': student ? 'jwt' : null })[k] ?? null }
    : { getItem() { throw new Error('no storage'); } };
  const window = {
    location: { pathname: u.pathname, search: u.search, hash: u.hash, replace: (to) => { did.replaced = to; } },
    document: { documentElement: { style: { set visibility(v) { did.hidden = v === 'hidden'; } } } },
    localStorage: local, sessionStorage: session, URLSearchParams,
  };
  window.window = window;
  vm.runInNewContext(code, window);
  return did;
}

// ---- every plain address opens the new portal, hidden while it moves ----
const SIDE = { '/teacher.html': 'admin', '/teacher': 'admin', '/student.html': 'workspace', '/student': 'workspace', '/index.html': '', '/': '' };
for (const [page, side] of Object.entries(SIDE)) {
  const r = open(page);
  assert.equal(r.replaced, `/app/index.html#/${side}`, `${page} opens the new portal`);
  assert.ok(r.hidden, `${page} is hidden while it moves`);
}
assert.equal(open('/sub/teacher.html').replaced, '/sub/app/index.html#/admin', 'a portal under a path');

// ---- an old saved classic choice, ?portal= and old deep links no longer keep the classic pages ----
for (const [url, side] of [['/teacher.html?portal=classic', 'admin'], ['/teacher.html#tokens', 'admin'], ['/student.html?portal=new', 'workspace'], ['/index.html?x=1', '']]) {
  assert.equal(open(url, { stored: 'classic' }).replaced, `/app/index.html#/${side}`, `${url} opens the new portal`);
}
const old = open('/teacher.html', { stored: 'classic' });
assert.equal(old.saved, null, 'the saved classic choice is removed');
assert.equal(old.replaced, '/app/index.html#/admin');

// ---- every Google return goes on to the new portal, which finishes it (or says why it could not) ----
for (const pkce of [ADMIN, USER, null, '{broken']) {
  const r = open('/student.html?code=abc&state=xyz', { pkce });
  assert.equal(r.replaced, '/app/index.html?code=abc&state=xyz#/signin');
  assert.ok(r.hidden, 'no classic page shows on the way');
}
assert.equal(open('/student.html?error=access_denied&state=xyz', { pkce: ADMIN }).replaced, '/app/index.html?state=xyz&error=access_denied#/signin');
assert.equal(open('/student.html?code=abc&state=xyz&extra=1').replaced, '/app/index.html?code=abc&state=xyz#/signin', 'only the return fields go on');

// ---- the user view, the GitHub return, the Google home and the old Google button open the new portal ----
assert.equal(open('/student.html?preview=1').replaced, '/app/index.html#/workspace?preview=1');
assert.equal(open('/student.html?github=connected').replaced, '/app/index.html#/workspace/projects?github=connected');
assert.equal(open('/student.html', { google: true }).replaced, '/app/index.html#/workspace', 'My projects lives in the new portal');
assert.equal(open('/student.html?classic').replaced, '/app/index.html#/workspace');
assert.equal(open('/teacher.html?classic').replaced, '/app/index.html#/admin');

// ---- an old ?embed address (the frames of phases 1-5) opens the new portal too ----
assert.equal(open('/teacher.html?embed=library&theme=dark').replaced, '/app/index.html#/admin');
assert.equal(open('/student.html?embed=github,deploy,guide').replaced, '/app/index.html#/workspace');
assert.equal(open('/help.html').replaced, null, 'other pages are not touched');
assert.equal(open('/github.html?code=1').replaced, null);

// ---- no storage (a private window): no crash, still the new portal ----
assert.equal(open('/teacher.html', { storage: false }).replaced, '/app/index.html#/admin');
assert.equal(open('/student.html?code=abc&state=xyz', { storage: false }).replaced, '/app/index.html?code=abc&state=xyz#/signin');

// ---- the pages are forwarders: the switch first, no classic script, a plain link for a browser that will not move ----
for (const [page, side] of [['web/index.html', ''], ['web/teacher.html', 'admin'], ['web/student.html', 'workspace']]) {
  const html = read(page);
  assert.deepEqual([...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]), ['portal-switch.js'], `${page} loads only the switch`);
  assert.ok(html.includes(`href="app/index.html#/${side}"`), `${page} links to the new portal`);
  const head = html.slice(0, html.indexOf('</head>'));
  assert.ok(head.indexOf('<script src="portal-switch.js"></script>') > 0, `${page} loads the switch`);
  assert.ok(head.indexOf('src="portal-switch.js"') < head.indexOf('<link rel="stylesheet"') && head.indexOf('src="portal-switch.js"') < head.indexOf('<meta charset'), `${page} decides first`);
  assert.ok(!head.includes('portal-default.js'), `${page}: no portal default any more`);
}
assert.ok(!existsSync(join(root, 'web', 'portal-default.js')), 'web/portal-default.js is gone');
assert.ok(!read('admin.mjs').includes('PORTAL_NEW_DEFAULT') && !read('starter/publish-files.mjs').includes('withPortalDefault'), 'the publish has no portal default switch');
for (const f of ['portal/src/components/shell/AppShell.tsx', 'portal/src/pages/Landing.tsx', 'portal/index.html']) {
  assert.ok(!read(f).includes('?portal=classic') && !read(f).includes('teacher.html?classic'), `${f}: no classic links`);
}

// ---- the new portal finishes the Google return and opens the user view; the classic scripts and frames are gone ----
assert.match(read('portal/src/App.tsx'), /top === 'signin'\) page = <GoogleReturn \/>/);
assert.match(read('portal/src/lib/google.ts'), /'\/api\/teacher\/google\/login' : '\/api\/student\/google\/login'/);
assert.match(read('portal/src/pages/student/StudentLogin.tsx'), /startGoogle\(google, 'student'\)/, 'the Google button is in the new portal');
assert.ok(!/href="[^"]*student\.html/.test(read('portal/src/pages/student/StudentLogin.tsx')), 'no link to the classic page');
assert.match(read('portal/src/lib/user-view.ts'), /index\.html#\/workspace\?preview=1/, 'the user view opens in the new portal');
assert.match(read('web/github_return.js'), /go\('app\/index\.html#\/workspace\/projects\?github=connected'\)/, 'the GitHub return goes back to My projects');
for (const f of ['web/teacher.js', 'web/student.js', 'web/embed.js', 'portal/src/components/shell/LegacyFrame.tsx']) assert.ok(!existsSync(join(root, f)), `${f} is gone`);
assert.ok(!/body\.embed/.test(read('web/shared.css')), 'shared.css has no frame styles left');

console.log('test_portal_switch.mjs: all passed');

// ---- a Google return the client app started goes back to that app, and only there ----
const T = window_target();
function window_target() {
  const box = { location: { pathname: '/x', search: '', hash: '', hostname: '', replace() {} }, document: { documentElement: { style: {} } },
    localStorage: { getItem: () => null, removeItem() {} }, sessionStorage: { getItem: () => null }, URLSearchParams };
  box.window = box;
  vm.runInNewContext(code, box);
  return box.portalSwitchTarget;
}
assert.equal(T('/student.html', '?code=abc&state=leads-d-abcdefgh12', 'deploy.example.com'), 'https://leads.example.com/?code=abc&state=leads-d-abcdefgh12#signin',
  'the client app at leads.<domain> gets its own sign-in back');
assert.equal(T('/student.html', '?code=abc&state=leads-c-abcdefgh12', 'deploy.example.com'), 'https://clients.example.com/?code=abc&state=leads-c-abcdefgh12#signin',
  'the client app at clients.<domain> gets its own sign-in back');
assert.equal(T('/student.html', '?code=abc&state=leads-p-abcdefgh12', 'deploy.example.com'), '/leads.html?code=abc&state=leads-p-abcdefgh12#signin',
  'the client app under the portal gets it back under the portal');
assert.equal(T('/student.html', '?code=abc&state=leads-d-abcdefgh12', 'portal.example.com'), '/leads.html?code=abc&state=leads-d-abcdefgh12#signin',
  'a portal not at deploy.<domain> keeps the return on its own address');
assert.equal(T('/student.html', '?code=abc&state=leads-d-x', 'deploy.example.com'), '/app/index.html?code=abc&state=leads-d-x#/signin', 'a malformed state is not the client app');
assert.equal(T('/student.html', '?code=abc&state=leads-d-abcdefgh12&next=https://evil.example', 'deploy.evil.example/x'), '/leads.html?code=abc&state=leads-d-abcdefgh12#signin',
  'only this portal\'s own domain, and only the return fields go on');
console.log('  ok  the client app\'s Google return goes back to the client app, on this domain only');
