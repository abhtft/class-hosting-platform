// The enforced security policy for student apps (end user plan EU16): the deploy step adds it to built pages, refuses to add it to a page it
// would break, honours "strictSecurity": false in site.json, and npm run check warns about the same things (it imports the same function).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
process.env.PORTAL_DEPLOY_NO_MAIN = '1';
const { SECURITY_POLICY, policyBlockers, withPolicy, securityOverrides } = await import(pathToFileURL(join(here, '..', 'student', 'portal-deploy.mjs')).href);

// ---- the policy text: today's report-only header, plus blob:/media for files the app shows (Google Fonts styles left out since kit 2.23.0) ----
for (const part of ["default-src 'self'", "script-src 'self';", "style-src 'self' 'unsafe-inline';", "object-src 'none'", "base-uri 'self'"]) {
  assert.ok(SECURITY_POLICY.includes(part), part);
}
assert.ok(!SECURITY_POLICY.includes('googleapis'), 'no font site: fonts ship with the app');
assert.ok(!SECURITY_POLICY.includes('unsafe-eval') && !/script-src[^;]*unsafe-inline/.test(SECURITY_POLICY), 'scripts stay strict');
console.log('  ok  the policy lets only the app\'s own scripts run');

// ---- what it would block ----
const built = `<!doctype html><html lang="en"><head><meta charset="UTF-8" /><title>App</title>
<script type="module" crossorigin src="/assets/index-abc.js"></script><link rel="stylesheet" href="/assets/index.css">
<script src="/app-update.js" defer></script>
<script type="application/ld+json">{"@type":"WebSite"}</script><!-- <script>old()</script> --></head><body><div id="root"></div></body></html>`;
assert.deepEqual(policyBlockers(built), [], 'a normal Vite build is safe');
assert.deepEqual(policyBlockers('<script>alert(1)</script>'), ['an inline <script>']);
assert.deepEqual(policyBlockers('<script src="https://cdn.example.com/x.js"></script>'), ['a script from https://cdn.example.com/x.js']);
assert.deepEqual(policyBlockers('<script src="//cdn.example.com/x.js"></script>'), ['a script from //cdn.example.com/x.js']);
assert.deepEqual(policyBlockers('<link rel="stylesheet" href="https://cdn.example.com/x.css">'), ['a stylesheet from https://cdn.example.com/x.css']);
assert.deepEqual(policyBlockers('<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">'), ['a stylesheet from https://fonts.googleapis.com/css2?family=Inter'], 'a Google Fonts link is named too (kit 2.23.0)');
assert.deepEqual(policyBlockers('<iframe src="https://www.youtube.com/embed/x"></iframe>'), ['a frame from https://www.youtube.com/embed/x']);
assert.deepEqual(policyBlockers('<button onclick="go()">Go</button>'), ['an on...="" attribute (inline JavaScript)']);
assert.deepEqual(policyBlockers('<a href="javascript:void(0)">x</a>'), ['a javascript: link']);
console.log('  ok  inline scripts, scripts, styles and frames from other sites, onclick and javascript: links are named');

// ---- adding it ----
const once = withPolicy(built);
assert.ok(once.includes(`<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${SECURITY_POLICY}" />`), 'right after the charset line');
assert.equal(withPolicy(once), once, 'added once');
const own = '<head><meta http-equiv="content-security-policy" content="default-src *"></head>';
assert.equal(withPolicy(own), own, 'a page with its own policy keeps it');
assert.ok(withPolicy('<html><head><title>x</title></head></html>').startsWith('<html><head>\n    <meta http-equiv'), 'no charset line: first in <head>');
console.log('  ok  added once, after the charset line; a page\'s own policy is kept');

// ---- the deploy step's choice ----
const work = mkdtempSync(join(tmpdir(), 'eu16-'));
const log = [];
const [origLog, origWarn] = [console.log, console.warn];
const quiet = (fn) => { console.log = console.warn = (...a) => log.push(a.join(' ')); try { return fn(); } finally { console.log = origLog; console.warn = origWarn; } };
try {
  const project = join(work, 'frontend');
  const dist = join(project, 'dist');
  mkdirSync(join(project, 'src'), { recursive: true });
  mkdirSync(join(dist, 'about'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), built);
  writeFileSync(join(dist, 'about', 'index.html'), built);
  writeFileSync(join(dist, 'app.js'), 'console.log(1)');
  const files = ['index.html', join('about', 'index.html'), 'app.js'].map((f) => join(dist, f));

  assert.equal(quiet(() => securityOverrides(project, dist, files)).size, 0, 'no site.json (an app without the baseline): unchanged');

  writeFileSync(join(project, 'src', 'site.json'), JSON.stringify({ name: 'Demo' }));
  const pages = quiet(() => securityOverrides(project, dist, files));
  assert.deepEqual([...pages.keys()].sort(), files.slice(0, 2).sort(), 'every HTML page, nothing else');
  assert.ok([...pages.values()].every((b) => b.toString().includes('Content-Security-Policy')));
  assert.ok(log.at(-1).includes('Security policy: added to 2 pages'), log.at(-1));

  writeFileSync(join(dist, 'about', 'index.html'), built.replace('</body>', '<script>track()</script></body>'));
  assert.equal(quiet(() => securityOverrides(project, dist, files)).size, 0, 'a page it would break: published without it');
  assert.ok(log.some((l) => l.includes('NOT added this time: about/index.html has an inline <script>')), log.join('\n'));

  writeFileSync(join(project, 'src', 'site.json'), JSON.stringify({ name: 'Demo', strictSecurity: false }));
  assert.equal(quiet(() => securityOverrides(project, dist, files)).size, 0);
  assert.ok(log.at(-1).includes('Security policy: off'), log.at(-1));
  console.log('  ok  the deploy adds it with the baseline, skips a page it would break (with a warning), and honours "strictSecurity": false');
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log('test_security_policy.mjs: the enforced security policy is added, skipped and switched off as documented');
