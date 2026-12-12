// "New version" bar (update plan U1, U2): the script's behaviour in a tiny fake browser, the build stamp and version.json of the kit's vite config,
// the portal's copy, the portal publish, and the no-store header at publish.
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(repo, p), 'utf8');
const say = (m) => console.log(`✔ ${m}`);
const script = read('starter/template/frontend/public/app-update.js');

assert.equal(read('web/app-update.js'), script, 'web/app-update.js must equal the kit copy');
for (const page of ['web/teacher.html', 'web/student.html']) assert.ok(read(page).includes('<script src="app-update.js" defer></script>'), `${page} loads app-update.js`);
say('the portal copy equals the kit script and both portal pages load it');
assert.ok(!/localStorage|sessionStorage|document\.cookie|indexedDB|caches\.|serviceWorker|innerHTML|eval\(/.test(script), 'stores nothing, no service worker, no HTML from text');
assert.ok(script.includes("cache: 'no-store'"), 'the check is never answered from a cache');
say('the script stores nothing, registers no service worker, writes no HTML from text and never reads a cached answer');

/** Runs the script in a fake page. `answers` are the /version.json bodies, one per fetch. Returns what the page shows and does. */
async function run({ meta, answers, hidden = [] }) {
  const calls = [];
  const added = [];
  const listeners = {};
  const node = (tag) => ({ tag, style: {}, children: [], attrs: {}, listeners: {}, set textContent(v) { this.text = v; }, setAttribute(k, v) { this.attrs[k] = v; }, appendChild(c) { this.children.push(c); }, addEventListener(e, f) { this.listeners[e] = f; }, remove() {} });
  let reloads = 0;
  const document = {
    visibilityState: 'visible',
    querySelector: (q) => (meta && q.includes('app-version') ? { getAttribute: () => meta } : null),
    getElementById: () => null,
    createElement: node,
    body: { appendChild: (c) => added.push(c) },
    addEventListener: (e, f) => { listeners[e] = f; },
  };
  const fetch = async (url, opts) => { calls.push({ url, opts }); const body = answers.shift(); return { ok: body !== undefined, json: async () => body }; };
  const clock = { now: 1_000_000 };
  vm.runInNewContext(script, { document, fetch, window: { location: { reload: () => { reloads += 1; } } }, Date: { now: () => clock.now } });
  await new Promise((r) => setTimeout(r, 5));
  for (const t of hidden) { clock.now += t; await listeners.visibilitychange?.(); await new Promise((r) => setTimeout(r, 5)); }
  const texts = (c) => [c.text, ...c.children.flatMap(texts)].filter(Boolean);
  return { calls, bars: added.map((b) => ({ role: b.attrs.role, text: texts(b).join(' | '), click: b.children.at(-1).listeners.click })), reloads: () => reloads };
}

let r = await run({ meta: '20260101000000', answers: [{ version: '20260101000000', minVersion: '' }] });
assert.equal(r.bars.length, 0, 'same version: nothing shown');
assert.equal(r.calls[0].url, '/version.json');
r = await run({ meta: '20260101000000', answers: [{ version: '20260102000000', minVersion: '' }] });
assert.equal(r.bars.length, 1);
assert.equal(r.bars[0].role, 'status');
assert.match(r.bars[0].text, /new version is ready/i);
r.bars[0].click();
assert.equal(r.reloads(), 1, 'a tap reloads');
say('a different version shows the "new version" bar, and only a tap reloads');

r = await run({ meta: '20260101000000', answers: [{ version: '20260103000000', minVersion: '20260103000000' }] });
assert.equal(r.bars[0].role, 'alertdialog');
assert.match(r.bars[0].text, /updated/i);
r = await run({ meta: '20260103000000', answers: [{ version: '20260103000000', minVersion: '20260103000000' }] });
assert.equal(r.bars.length, 0, 'a copy at the minimum version is left alone');
say('minVersion above the running version shows the blocking screen; a current copy is not blocked');

r = await run({ meta: '', answers: [{ version: 'A' }, { version: 'B' }], hidden: [31 * 60 * 1000] });
assert.equal(r.calls.length, 2);
assert.equal(r.bars.length, 1, 'no meta line: the first answer is the baseline, the next different one shows the bar');
r = await run({ meta: 'A', answers: [{ version: 'A' }, { version: 'A' }], hidden: [60 * 1000] });
assert.equal(r.calls.length, 1, 'coming back within 30 minutes does not ask again');
r = await run({ meta: 'A', answers: [undefined] });
assert.equal(r.bars.length, 0, 'an answer that is not OK shows nothing');
say('the baseline without a meta line, the 30-minute gap and a failed check all behave');

// ---- kit build stamp
const vite = read('starter/template/frontend/vite.config.ts');
for (const needle of ['appUpdate()', "name: 'app-version'", "src: '/app-update.js'", "fileName: 'version.json'", 'process.env.FORCE_REFRESH']) assert.ok(vite.includes(needle), `vite.config.ts has ${needle}`);
say('the kit build stamps the page, writes version.json and honours FORCE_REFRESH');

// ---- portal publish writes version.json (stamp = publish time; minVersion only when forced)
const { buildPublishFiles, portalPageFiles } = await import(join(repo, 'starter', 'publish-files.mjs').replace(/^/, 'file://'));
const work = mkdtempSync(join(tmpdir(), 'app-update-'));
try {
  const now = () => Date.UTC(2026, 11, 12, 4, 30, 5) / 1000;
  const a = buildPublishFiles(join(work, 'a'), 'https://p.example', { pages: portalPageFiles(repo), now });
  assert.deepEqual(JSON.parse(readFileSync(join(work, 'a', 'version.json'), 'utf8')), { version: '20261212043005', minVersion: '' });
  assert.ok(a.files.includes('version.json') && 'version.json' in a.portalFiles, 'version.json is published and listed in the signed file hashes');
  buildPublishFiles(join(work, 'b'), 'https://p.example', { pages: portalPageFiles(repo), now, forceRefresh: true });
  assert.equal(JSON.parse(readFileSync(join(work, 'b', 'version.json'), 'utf8')).minVersion, '20261212043005');
  say('the portal publish writes version.json (minVersion only when forced) and lists it in the signed hashes');
} finally { rmSync(work, { recursive: true, force: true }); }

// ---- the site publish never keeps version.json in a cache
const py = spawnSync(process.env.PYTHON ?? 'python3', ['-c', `
import sys, types
sys.path.insert(0, ${JSON.stringify(join(repo, 'lambda'))})
import re
src = open(${JSON.stringify(join(repo, 'lambda', 'app.py'))}).read()
body = re.search(r'def cache_control\\(path\\):.*?\\n\\n\\n', src, re.S).group(0)
CDN_SECONDS = 86400
exec(body)
assert cache_control('version.json') == 'no-store'
assert cache_control('sub/version.json') == 'no-store'
assert cache_control('index.html').startswith('public, max-age=0, must-revalidate')
assert cache_control('assets/a.js').startswith('public, max-age=300')
print('ok')
`], { encoding: 'utf8' });
assert.equal(py.stdout.trim(), 'ok', py.stderr);
say('publish serves version.json as no-store, pages and assets as before');

// ---- the rule is written where the student's AI editor and the platform's readers look
assert.ok(read('starter/rules/AGENTS.md').includes('at least 7 days') && read('starter/rules/AGENTS.md').includes('FORCE_REFRESH=1'));
assert.ok(read('docs/API_REFERENCE.md').includes('expand, then contract'));
say('the API compatibility rule is in AGENTS.md and API_REFERENCE.md');
console.log('app update bar: all checks passed');
