// `verify` (installer/verify.mjs) against a fake portal in the same process: every check passes on a healthy install, each failure is named,
// the throwaway student is always revoked and cleaned up, a wrong password creates nothing, and a portal that is down does not crash it.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { localSigner } from '../starter/publish-files.mjs';
import { chatwootChecks, checkTeacherLogin, runVerify, SAMPLE_MARKER, sampleHtml, unknownSite } from '../installer/verify.mjs';

const PORTAL = 'https://deploy.example.test';

const KIT = Buffer.from(JSON.stringify({ kitVersion: '1.6.0', serial: 1 }));

/** signing: 'ok' (signed by the key it publishes), 'none' (no signature files) or 'forged' (signed by some other key). */
function fakePortal({ password = 'right-password', sites = true, features = true, kit = true, signing = 'ok', preview = false } = {}) {
  const platformKey = localSigner();
  const signature = signing === 'ok' ? platformKey.sign(KIT) : localSigner().sign(KIT);
  const log = [];
  const live = new Map();
  let lastSlug = '';
  const reply = (status, body, text) => ({ status, json: async () => body, text: async () => text ?? JSON.stringify(body ?? {}), arrayBuffer: async () => Buffer.from(text ?? JSON.stringify(body ?? {})) });
  const fetchImpl = async (url, init = {}) => {
    const path = url.replace(PORTAL, '');
    const method = init.method ?? 'GET';
    const auth = init.headers?.authorization;
    log.push(`${method} ${path}`);
    if (url.startsWith('https://zz-')) return live.has(url) ? reply(200, null, sampleHtml()) : reply(404, null, 'no');
    if (path === '/') return reply(200, null, '<html>portal</html>');
    if (path === '/mcp-version.json') return reply(200, { version: '1.0.0' });
    if (path === '/kit-version.json') return kit ? reply(200, JSON.parse(KIT), KIT.toString()) : reply(404, null);
    if (path === '/kit-version.json.sig') return signing === 'none' || !kit ? reply(404, null) : reply(200, null, signature);
    if (path === '/signing-key.pub') return signing === 'none' || !kit ? reply(404, null) : reply(200, null, platformKey.publicKeyPem);
    if (path === '/.well-known/oauth-authorization-server') return reply(features ? 200 : 404, features ? { issuer: PORTAL } : {});
    if (path === '/api/admin/tokens' && method === 'GET') return reply(auth ? 200 : 401, { error: 'login' });
    if (path === '/api/admin/worker' && method === 'GET') return auth === 'Bearer TEACHER' ? reply(200, { available: Boolean(features) }) : reply(401, {});
    if (path === '/api/student/me') return auth === 'Bearer STUDENT' ? reply(200, { token: features ? { backend: { available: true }, ai: { available: true, providers: ['openrouter', 'gemini'] }, storage: { available: true }, traces: { available: true }, leads: { available: true }, release: { available: true } } : {} }) : reply(401, {});
    if (path === '/api/teacher/login') return JSON.parse(init.body).password === password ? reply(200, { session: 'TEACHER' }) : reply(401, { error: 'no' });
    if (path === '/api/admin/tokens' && method === 'POST') return auth === 'Bearer TEACHER' ? reply(201, { token: 'mds_throwaway', item: { id: 'tid1', slug: (lastSlug = JSON.parse(init.body).slug) } }) : reply(401, {});
    if (path === '/api/student/login') return JSON.parse(init.body).token === 'mds_throwaway' ? reply(200, { session: 'STUDENT' }) : reply(401, {});
    if (path === '/api/admin/tokens/tid1/revoke') return reply(200, {});
    return reply(404, {});
  };
  const publish = ({ token }) => { log.push(`publish with ${token}`); if (!sites) return ''; const url = `https://${lastSlug}${preview ? '-preview' : ''}.example.test/`; live.set(url, true); return url; };
  return { fetchImpl, publish, log };
}
const names = (r) => r.checks.map((c) => c.name);
const failedNames = (r) => r.checks.filter((c) => !c.ok).map((c) => c.name);

// ---------- a healthy install: every check passes, and the throwaway student is cleaned up ----------
{
  const p = fakePortal();
  const cleaned = [];
  const r = await runVerify({ portal: PORTAL, login: { username: 'teacher', password: 'right-password' }, features: ['backend', 'ai', 'gemini', 'storage', 'traces', 'worker', 'connector', 'leads', 'preview'], repo: '.', fetchImpl: p.fetchImpl, publish: p.publish, cleanup: async (slug) => cleaned.push(slug), sleep: async () => {} });
  assert.equal(r.ok, true, JSON.stringify(failedNames(r)));
  for (const expected of ['The portal home page opens', 'The student MCP package is published', 'The student kit is published', 'The student kit is signed by the platform key', 'The teacher list needs a login (401 without one)',
    'A student page needs a token (401 without one)', 'The teacher can sign in', 'A student token can be created', 'The student can sign in with the token',
    'The feature "gemini" is offered to students', 'The feature "traces" is offered to students', 'The feature "worker" is enabled for the teacher', 'The feature "connector" is enabled', 'The feature "leads" is offered to students', 'The feature "preview" is offered to students',
    'The student can publish a site', 'The published site is live and shows its page', 'A site that does not exist is refused']) {
    assert.ok(names(r).includes(expected), `missing check: ${expected}`);
  }
  assert.ok(p.log.includes('POST /api/admin/tokens/tid1/revoke'), 'the throwaway token is revoked');
  assert.equal(cleaned.length, 1);
  assert.match(cleaned[0], /^zz-verify-[a-z0-9]{5}$/, 'only a zz-verify name is ever cleaned up');
  assert.match(r.message, /Every check passed/);
  console.log(`  ok  a healthy install: ${r.checks.length} checks pass; the throwaway student is revoked and cleaned up`);
}

// ---------- each kind of failure is named, and cleanup still runs ----------
{
  const noSite = fakePortal({ sites: false });
  const cleaned = [];
  const r = await runVerify({ portal: PORTAL, login: { username: 'teacher', password: 'right-password' }, repo: '.', fetchImpl: noSite.fetchImpl, publish: noSite.publish, cleanup: async (s) => cleaned.push(s), sleep: async () => {} });
  assert.equal(r.ok, false);
  assert.deepEqual(failedNames(r), ['The student can publish a site']);
  assert.ok(noSite.log.includes('POST /api/admin/tokens/tid1/revoke') && cleaned.length === 1, 'cleanup runs after a failed publish');

  const noFeatures = fakePortal({ features: false });
  const f = await runVerify({ portal: PORTAL, login: { username: 'teacher', password: 'right-password' }, features: ['storage'], repo: '.', fetchImpl: noFeatures.fetchImpl, publish: noFeatures.publish, sleep: async () => {} });
  assert.deepEqual(failedNames(f), ['The feature "storage" is offered to students']);

  const noKit = fakePortal({ kit: false });
  const k = await runVerify({ portal: PORTAL, login: null, repo: '.', fetchImpl: noKit.fetchImpl });
  assert.ok(failedNames(k).includes('The student kit is published'));

  // an unsigned kit, or one signed by some other key, is named; students' computers would refuse it
  for (const signing of ['none', 'forged']) {
    const bad = fakePortal({ signing });
    const r = await runVerify({ portal: PORTAL, login: null, repo: '.', fetchImpl: bad.fetchImpl });
    assert.ok(failedNames(r).includes('The student kit is signed by the platform key'), signing);
    assert.ok(!failedNames(r).includes('The student kit is published'));
  }
  console.log('  ok  a missing site, feature or kit is named exactly; cleanup runs after a failure');
}

// ---------- the signed manifest lists every published file: a changed or missing one is named ----------
{
  const key = localSigner();
  const sha = (text) => createHash('sha256').update(text).digest('hex');
  const pages = { 'student.html': '<html>student</html>', 'class-platform-mcp-1.0.0.tgz': 'TARBALL-BYTES' };
  const manifest = Buffer.from(JSON.stringify({ kitVersion: '1.6.0', serial: 1, portalFiles: Object.fromEntries(Object.entries(pages).map(([name, text]) => [name, sha(text)])) }));
  const reply = (status, text) => ({ status, text: async () => text, json: async () => JSON.parse(text), arrayBuffer: async () => Buffer.from(text) });
  const audit = async (served, { forged = false, list = null } = {}) => {
    const rest = fakePortal();
    const body = list ? Buffer.from(JSON.stringify(list)) : manifest;
    const fetchImpl = async (url, init) => {
      const path = url.replace(PORTAL, '');
      if (path === '/kit-version.json') return reply(200, body.toString());
      if (path === '/kit-version.json.sig') return reply(200, forged ? localSigner().sign(body) : key.sign(body));
      if (path === '/signing-key.pub') return reply(200, key.publicKeyPem);
      if (path.slice(1) in served) {
        const file = served[path.slice(1)];
        if (file?.redirect) {
          assert.equal(init?.redirect, 'manual', 'a signed file is fetched without following redirects');
          return { ...reply(302, ''), headers: new Headers({ location: file.redirect }) };
        }
        return file === null ? reply(404, '') : reply(200, file);
      }
      return rest.fetchImpl(url, init);
    };
    const r = await runVerify({ portal: PORTAL, login: null, repo: '.', fetchImpl });
    return { r, check: r.checks.find((c) => /^The portal's \d+ published files/.test(c.name)) };
  };
  const good = await audit(pages);
  assert.ok(good.check?.ok, 'every listed file matches');
  assert.match(good.check.name, /^The portal's 2 published files are exactly the ones that were signed$/);
  const changed = await audit({ ...pages, 'student.html': '<html>EVIL</html>' });
  assert.equal(changed.check.ok, false);
  assert.match(changed.check.detail, /1 differ from the signed list: student\.html \(changed\)/);
  const missing = await audit({ ...pages, 'class-platform-mcp-1.0.0.tgz': null });
  assert.match(missing.check.detail, /class-platform-mcp-1\.0\.0\.tgz \(HTTP 404\)/);
  const swapped = await audit({ ...pages, 'class-platform-mcp-1.0.0.tgz': 'TARBALL-BYTES-WITH-A-BACKDOOR' });
  assert.match(swapped.check.detail, /class-platform-mcp-1\.0\.0\.tgz \(changed\)/);
  // the portal redirects /index.html to the new portal: that file is served to nobody, so it is left out of the comparison
  const withIndex = { ...pages, 'index.html': '<html>old address</html>' };
  const signed = JSON.parse(manifest.toString());
  signed.portalFiles['index.html'] = sha(withIndex['index.html']);
  const redirected = await audit({ ...withIndex, 'index.html': { redirect: '/app/' } }, { list: signed });
  assert.ok(redirected.check.ok, redirected.check.detail);
  assert.match(redirected.check.name, /^The portal's 2 published files/);
  const elsewhere = await audit({ ...withIndex, 'index.html': { redirect: 'https://elsewhere.example/' } }, { list: signed });
  assert.match(elsewhere.check.detail, /index\.html \(HTTP 302\)/);
  const otherName = await audit({ ...pages, 'student.html': { redirect: '/app/' } });
  assert.match(otherName.check.detail, /student\.html \(HTTP 302\)/);
  const forged = await audit(pages, { forged: true });
  assert.equal(forged.check, undefined, 'a forged signature is reported by the signature check and the list is not trusted at all');
  assert.ok(!(await runVerify({ portal: PORTAL, login: null, repo: '.', fetchImpl: fakePortal().fetchImpl })).checks.some((c) => /^The portal's \d+ published files/.test(c.name)), 'a portal published before the list existed has no such check');
  console.log('  ok  the signed file list: every published file is compared, a changed, swapped or missing one is named, a forged signature is not trusted, an older publish is not failed');
}

// ---------- the real portal answers 201 for a new token; a failure after creation still removes the student ----------
{
  const p = fakePortal();
  const cleaned = [];
  const brokenLogin = async (url, init) => (url.endsWith('/api/student/login') ? { status: 500, json: async () => ({}), text: async () => '' } : p.fetchImpl(url, init));
  const r = await runVerify({ portal: PORTAL, login: { username: 'teacher', password: 'right-password' }, repo: '.', fetchImpl: brokenLogin, publish: p.publish, cleanup: async (s) => cleaned.push(s), sleep: async () => {} });
  assert.deepEqual(failedNames(r), ['The student can sign in with the token']);
  assert.ok(p.log.includes('POST /api/admin/tokens/tid1/revoke') && cleaned.length === 1, 'the token made just before the failure is revoked and cleaned up');
  console.log('  ok  a token answered with 201 is accepted; a failure right after creating it still revokes and cleans the throwaway student');
}

// ---------- a wrong password creates nothing ----------
{
  const p = fakePortal();
  const cleaned = [];
  const r = await runVerify({ portal: PORTAL, login: { username: 'teacher', password: 'wrong' }, repo: '.', fetchImpl: p.fetchImpl, publish: p.publish, cleanup: async (s) => cleaned.push(s), sleep: async () => {} });
  assert.equal(r.ok, false);
  assert.ok(failedNames(r).includes('The teacher can sign in'));
  assert.ok(!p.log.includes('POST /api/admin/tokens'), 'no student is created without a valid login');
  assert.equal(cleaned.length, 0, 'and nothing needs cleaning');
  assert.ok(!p.log.some((l) => l.startsWith('publish')), 'nothing is published');
  console.log('  ok  a wrong teacher password creates and publishes nothing');
}

// ---------- public checks only (the IDE tool, or no login given) ----------
{
  const p = fakePortal();
  const r = await runVerify({ portal: PORTAL, login: null, repo: '.', fetchImpl: p.fetchImpl, publish: p.publish });
  assert.equal(r.ok, true, 'public checks pass; the signed-in part is reported as skipped, not failed');
  assert.equal(r.publicOnly, true);
  assert.match(r.message, /public checks passed/);
  assert.ok(!p.log.includes('POST /api/teacher/login'), 'no login attempt');
  console.log('  ok  without a login only the public checks run, and they say the rest was skipped');
}

// ---------- the portal is down ----------
{
  const r = await runVerify({ portal: PORTAL, login: null, repo: '.', fetchImpl: async () => { throw new Error('getaddrinfo ENOTFOUND'); } });
  assert.equal(r.ok, false);
  assert.ok(r.checks.find((c) => c.name === 'The portal home page opens').detail.includes('ENOTFOUND'));
  console.log('  ok  a portal that is down is reported, not thrown');
}

// ---------- preview-only publish: unknownSite checks the preview host ----------
{
  const p = fakePortal({ preview: true });
  const r = await runVerify({ portal: PORTAL, login: { username: 'teacher', password: 'right-password' }, features: ['preview'], repo: '.', fetchImpl: p.fetchImpl, publish: p.publish, cleanup: async () => {}, sleep: async () => {} });
  assert.equal(r.ok, true, JSON.stringify(failedNames(r)));
  console.log('  ok  preview mode: verify checks the preview host and refuses an unknown -preview host');
}

// ---------- helpers ----------
assert.equal(unknownSite('https://alice.example.test/', 'alice'), 'https://zz-no-such-site.example.test/');
assert.equal(unknownSite('https://alice-preview.example.test/', 'alice'), 'https://zz-no-such-site-preview.example.test/');
assert.equal(unknownSite('https://x.cloudfront.net/alice/', 'alice'), 'https://x.cloudfront.net/zz-no-such-site/');
assert.ok(sampleHtml().includes(SAMPLE_MARKER));
{
  const p = fakePortal();
  assert.equal(await checkTeacherLogin(PORTAL, 'teacher', 'right-password', { fetchImpl: p.fetchImpl }), 'ok');
  assert.equal(await checkTeacherLogin(PORTAL, 'teacher', 'nope', { fetchImpl: p.fetchImpl }), 'denied');
  assert.equal(await checkTeacherLogin(PORTAL, 'teacher', 'x', { fetchImpl: async () => { throw new Error('down'); } }), 'unreachable');
  assert.equal(await checkTeacherLogin(PORTAL, 'teacher', 'x', { fetchImpl: async () => ({ status: 503 }) }), 'unreachable');
}
console.log('  ok  unknown-site address, sample page, and the teacher-login check (ok / denied / unreachable)');
// ---------- the Chatwoot adapter from outside ----------
{
  const HOOK = 'https://cw.example.test/hooks/chatwoot';
  const seen = [];
  const answers = (bot, admin) => async (url, init) => { seen.push([init?.method, url]); return { status: url.endsWith('/admin/agents') ? admin : bot }; };
  let checks = await chatwootChecks({ webhook: HOOK, fetchImpl: answers(401, 401) });
  assert.ok(checks.length === 2 && checks.every((c) => c.ok), JSON.stringify(checks));
  assert.deepEqual(seen, [['POST', `${HOOK}/zz-verify-no-such-agent`], ['GET', 'https://cw.example.test/admin/agents']], 'one made-up agent and the admin list, nothing else');
  checks = await chatwootChecks({ webhook: `${HOOK}/`, fetchImpl: answers(500, 200) });
  assert.ok(checks.every((c) => !c.ok));
  assert.match(checks[0].detail, /secret prefix/, 'a 500 points at the secrets');
  assert.match(checks[1].detail, /without a key/);
  checks = await chatwootChecks({ webhook: HOOK, fetchImpl: async () => { throw new Error('down'); } });
  assert.ok(checks.every((c) => !c.ok && c.detail.includes('HTTP 0')));
  console.log('  ok  Chatwoot: the bot receiver refuses an unknown agent, the admin API refuses no key, a 500 points at the secrets');
}
console.log('test_verify.mjs: all passed');
