// Retiring the classic portal, phase 1 (web/portal-switch.js): every plain address of the classic pages opens the new portal, an owner's or
// admin's Google return goes on to the new portal's #/signin, an old saved classic choice is removed, and the page is hidden while it moves.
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

// ---- an owner's or admin's Google return goes on to the new portal, which finishes it ----
let r = open('/student.html?code=abc&state=xyz', { pkce: ADMIN });
assert.equal(r.replaced, '/app/index.html?code=abc&state=xyz#/signin');
assert.ok(r.hidden, 'no classic page shows on the way');
assert.equal(open('/student.html?error=access_denied&state=xyz', { pkce: ADMIN }).replaced, '/app/index.html?state=xyz&error=access_denied#/signin');
assert.equal(open('/student.html?code=abc&state=xyz&extra=1', { pkce: ADMIN }).replaced, '/app/index.html?code=abc&state=xyz#/signin', 'only the return fields go on');
assert.equal(open('/student.html?code=abc&state=xyz', { pkce: '{broken' }).replaced, null, 'a broken record stays on the classic page');

// ---- still on the classic page in phase 1: frames, the user view, a user's Google and GitHub returns, the Google button and home ----
for (const url of ['/teacher.html?embed=library&theme=dark', '/student.html?embed=github,deploy,guide', '/teacher.html?embed=drawer&id=1', '/student.html?preview=1',
  '/student.html?github=connected', '/student.html?classic']) {
  assert.equal(open(url).replaced, null, `${url} stays on the classic page`);
}
assert.equal(open('/student.html?code=abc&state=xyz', { pkce: USER }).replaced, null, "a user's Google sign-in still finishes on the classic page");
assert.equal(open('/student.html?code=abc&state=xyz').replaced, null, 'a return with no sign-in started stays and explains');
assert.equal(open('/student.html', { google: true }).replaced, null, 'the Google home still lives on the classic page');
assert.equal(open('/student.html', { google: true, student: true }).replaced, '/app/index.html#/workspace', 'an opened project goes to the new portal');
assert.equal(open('/teacher.html', { google: true }).replaced, '/app/index.html#/admin');
assert.equal(open('/teacher.html?classic').replaced, '/app/index.html#/admin', '?classic no longer opens the classic admin page');
assert.equal(open('/help.html').replaced, null, 'other pages are not touched');
assert.equal(open('/github.html?code=1').replaced, null);

// ---- no storage (a private window): no crash, still the new portal ----
assert.equal(open('/teacher.html', { storage: false }).replaced, '/app/index.html#/admin');
assert.equal(open('/student.html?code=abc&state=xyz', { storage: false }).replaced, null);

// ---- the pages run it first, before anything draws; the portal default switch is gone ----
for (const page of ['web/index.html', 'web/teacher.html', 'web/student.html']) {
  const html = read(page);
  const head = html.slice(0, html.indexOf('</head>'));
  assert.ok(head.indexOf('<script src="portal-switch.js"></script>') > 0, `${page} loads the switch`);
  assert.ok(head.indexOf('src="portal-switch.js"') < head.indexOf('<link rel="stylesheet"') && head.indexOf('src="portal-switch.js"') < head.indexOf('<meta charset'), `${page} decides first`);
  assert.ok(!head.includes('portal-default.js'), `${page}: no portal default any more`);
}
assert.ok(!existsSync(join(root, 'web', 'portal-default.js')), 'web/portal-default.js is gone');
assert.ok(!read('admin.mjs').includes('PORTAL_NEW_DEFAULT') && !read('starter/publish-files.mjs').includes('withPortalDefault'), 'the publish has no portal default switch');
for (const f of ['portal/src/components/shell/AppShell.tsx', 'portal/src/components/shell/LegacyFrame.tsx', 'portal/src/pages/Landing.tsx', 'portal/index.html']) {
  assert.ok(!read(f).includes('?portal=classic') && !read(f).includes('teacher.html?classic'), `${f}: no classic links`);
}

// ---- the new portal finishes the Google return, and a classic screen in a frame hands a signed-out session to the portal ----
assert.match(read('portal/src/App.tsx'), /top === 'signin'\) page = <GoogleReturn \/>/);
assert.match(read('portal/src/lib/google.ts'), /'\/api\/teacher\/google\/login'/);
assert.match(read('web/embed.js'), /export function embedSignedOut\(\)/);
assert.match(read('portal/src/components/shell/LegacyFrame.tsx'), /portal-embed-signed-out'\) setSession\(target\.page, null\)/);
for (const f of ['web/teacher.js', 'web/student.js']) assert.match(read(f), /if \(EMBED\) embedSignedOut\(\)/, `${f} hands a 401 to the portal`);

console.log('test_portal_switch.mjs: all passed');
