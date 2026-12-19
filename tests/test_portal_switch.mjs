// Switching over to the new portal (web/portal-switch.js, web/portal-default.js, withPortalDefault in starter/publish-files.mjs): a plain address
// opens the new portal only when this browser picked it or the publish made it the default; sign-in returns, embeds and previews never move.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { withPortalDefault } from '../starter/publish-files.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const code = read('web/portal-switch.js');

/** Run the script as a page at `url` would, with the given stored choice, default and sessions; returns what it did. */
function open(url, { stored = null, fallback, google = false, student = false, storage = true } = {}) {
  const u = new URL(url, 'https://portal.test');
  const did = { replaced: null, cleaned: null, saved: stored };
  const store = (get, set) => (storage ? { getItem: get, setItem: set } : { getItem() { throw new Error('no storage'); }, setItem() { throw new Error('no storage'); } });
  const window = {
    PORTAL_DEFAULT: fallback,
    location: { pathname: u.pathname, search: u.search, hash: u.hash, replace: (to) => { did.replaced = to; } },
    history: { replaceState: (_s, _t, to) => { did.cleaned = to; } },
    localStorage: store((k) => (k === 'portal-choice' ? did.saved : null), (k, v) => { if (k === 'portal-choice') did.saved = v; }),
    sessionStorage: store((k) => ((k === 'session-user' && google) || (k === 'session-student' && student) ? 'jwt' : null), () => {}),
    URLSearchParams,
  };
  window.window = window;
  vm.runInNewContext(code, window);
  return did;
}

// ---- on by default: the committed default is 'new' unless ?portal=classic is picked ----
assert.match(read('web/portal-default.js'), /window\.PORTAL_DEFAULT = 'new';/);
for (const page of ['/teacher.html', '/student.html', '/index.html', '/', '/teacher']) {
  assert.equal(open(page, { fallback: 'new' }).replaced, page === '/' || page === '/index.html' ? '/app/index.html#/' : `/app/index.html#/${{ '/teacher.html': 'admin', '/student.html': 'workspace', '/teacher': 'admin' }[page]}`, `${page} opens the new portal`);
}
assert.equal(open('/teacher.html', { fallback: 'classic' }).replaced, null);

// ---- a browser's own pick, kept and taken out of the address ----
let r = open('/teacher.html?portal=new');
assert.equal(r.saved, 'new');
assert.equal(r.replaced, '/app/index.html#/admin');
r = open('/student.html', { stored: 'new' });
assert.equal(r.replaced, '/app/index.html#/workspace');
assert.equal(open('/index.html', { stored: 'new' }).replaced, '/app/index.html#/');
assert.equal(open('/', { stored: 'new' }).replaced, '/app/index.html#/');
assert.equal(open('/teacher', { stored: 'new' }).replaced, '/app/index.html#/admin', 'clean URLs too');
assert.equal(open('/sub/teacher.html', { stored: 'new' }).replaced, '/sub/app/index.html#/admin', 'a portal under a path');
r = open('/teacher.html?portal=classic', { stored: 'new' });
assert.equal(r.saved, 'classic');
assert.equal(r.replaced, null);
assert.equal(r.cleaned, '/teacher.html', 'the pick leaves the address bar');
r = open('/teacher.html?portal=classic&x=1#a', { stored: 'new' });
assert.equal(r.cleaned, '/teacher.html?x=1#a', 'only the pick leaves');
assert.equal(open('/teacher.html?portal=odd').saved, null, 'an unknown pick is ignored');

// ---- the publish default, and a pick of their own wins over it ----
assert.equal(open('/teacher.html', { fallback: 'new' }).replaced, '/app/index.html#/admin');
assert.equal(open('/teacher.html', { fallback: 'new', stored: 'classic' }).replaced, null);

// ---- never moved: sign-in returns, embeds, previews, ?classic, deep links, a Google session on the student page ----
for (const url of ['/student.html?code=abc&state=xyz', '/student.html?error=access_denied', '/student.html?github=connected', '/teacher.html?embed=library&theme=dark',
  '/student.html?embed=github,deploy,guide', '/student.html?preview=1', '/teacher.html?classic', '/student.html?classic', '/teacher.html#tokens']) {
  assert.equal(open(url, { stored: 'new' }).replaced, null, `${url} stays on the classic page`);
  assert.equal(open(url, { fallback: 'new' }).replaced, null, `${url} stays on the classic page`);
}
assert.equal(open('/student.html', { stored: 'new', google: true }).replaced, null, 'the Google home lives on the classic page');
assert.equal(open('/student.html', { stored: 'new', google: true, student: true }).replaced, '/app/index.html#/workspace', 'an opened project can switch to the new portal');
assert.equal(open('/teacher.html', { stored: 'new', google: true }).replaced, '/app/index.html#/admin');
assert.equal(open('/help.html', { stored: 'new' }).replaced, null, 'other pages are not touched');

// ---- no storage (a private window): no crash, the default decides ----
assert.equal(open('/teacher.html', { storage: false }).replaced, null);
assert.equal(open('/teacher.html', { storage: false, fallback: 'new' }).replaced, '/app/index.html#/admin');
assert.equal(open('/teacher.html?portal=new', { storage: false }).replaced, '/app/index.html#/admin');

// ---- the pages load it first, before anything draws ----
for (const page of ['web/index.html', 'web/teacher.html', 'web/student.html']) {
  const html = read(page);
  const head = html.slice(0, html.indexOf('</head>'));
  assert.ok(head.indexOf('src="portal-default.js"') > 0 && head.indexOf('src="portal-default.js"') < head.indexOf('src="portal-switch.js"'), `${page} loads the default then the switch`);
  assert.ok(head.indexOf('src="portal-switch.js"') < head.indexOf('<link rel="stylesheet"'), `${page} decides before the styles load`);
  assert.ok(!/<script[^>]*src="portal-(?:default|switch)\.js"[^>]*(?:defer|async|type="module")/.test(head), `${page}: the switch runs at once`);
}
assert.ok(read('web/teacher.html').includes('href="teacher.html?portal=new"') && read('web/student.html').includes('href="student.html?portal=new"'), 'classic pages offer the new portal');
assert.ok(read('web/index.html').includes('href="index.html?portal=new"'));
for (const f of ['portal/src/components/shell/AppShell.tsx', 'portal/src/components/shell/LegacyFrame.tsx', 'portal/src/pages/Landing.tsx']) {
  assert.ok(!read(f).includes('?portal=classic') && !read(f).includes('?classic'), `${f}: classic links are hidden from the new UI`);
}

// ---- the publish writes 'new' only with PORTAL_NEW_DEFAULT ----
const pages = [['index.html', '/x/index.html'], ['portal-default.js', join(root, 'web', 'portal-default.js')]];
assert.deepEqual(withPortalDefault(pages, '/nowhere', false), pages);
const dir = mkdtempSync(join(tmpdir(), 'portal-default-'));
const swapped = withPortalDefault(pages, dir, true);
assert.equal(swapped[0][1], '/x/index.html');
assert.equal(swapped[1][1], join(dir, 'portal-default.js'));
assert.match(readFileSync(swapped[1][1], 'utf8'), /window\.PORTAL_DEFAULT = 'new';/);
assert.match(read('admin.mjs'), /withPortalDefault\(portalPageFiles\(root\), kitTemp, Boolean\(process\.env\.PORTAL_NEW_DEFAULT\)\)/);

console.log('test_portal_switch.mjs: all passed');
