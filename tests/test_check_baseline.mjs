// `npm run check` and the app baseline (kit 2.20.0): a fresh kit passes; the core items block a deploy (the shell, the not-found page); the starter's own name and a
// broken site.json only warn; an app that never asked for the baseline (no appBaseline in platform.json) is not checked at all, so no older app breaks.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const say = (m) => console.log(`  ok  ${m}`);
const { buildKit } = await import(pathToFileURL(join(repo, 'starter', 'build-kit.mjs')).href);
const work = mkdtempSync(join(tmpdir(), 'check-baseline-'));

function check(kit) {
  const r = spawnSync(process.execPath, [join('tools', 'check.mjs'), '--json'], { cwd: kit, encoding: 'utf8' });
  const data = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
  return data.results ?? data;
}
const find = (results, id) => results.find((x) => x.id === id);
const edit = (kit, rel, change) => { const f = join(kit, rel); writeFileSync(f, change(readFileSync(f, 'utf8'))); };

try {
  const fresh = join(work, 'fresh');
  buildKit(fresh);
  let results = check(fresh);
  assert.equal(JSON.parse(readFileSync(join(fresh, 'platform.json'), 'utf8')).appBaseline, true);
  assert.ok(JSON.parse(readFileSync(join(fresh, 'platform.json'), 'utf8')).managed.includes('frontend/src/platform/'), 'the shell folder follows the teacher\'s kit version');
  assert.ok(!results.some((x) => x.id.startsWith('baseline-') && x.level === 'error'));
  assert.equal(find(results, 'baseline-site-name')?.level, 'warn', 'the starter\'s own app name is only a warning');
  say('a fresh kit has the shell, the not-found page and site.json; the unchanged app name is a warning, not an error');

  // an app that renamed itself has nothing to warn about
  edit(fresh, 'frontend/src/site.json', (t) => t.replace('My class project', 'Robot Club'));
  results = check(fresh);
  assert.ok(!find(results, 'baseline-site-name'));
  assert.equal(find(results, 'baseline-ok')?.level, 'ok');
  say('a renamed app has no baseline warning and the check says the baseline is in place');

  // the kind of app (kit 2.22): the starter says "other"; a known word is reported, an unknown one only warns, and leaving it out says nothing
  assert.equal(find(results, 'site-kind')?.level, 'ok');
  edit(fresh, 'frontend/src/site.json', (t) => t.replace('"kind": "other"', '"kind": "school"'));
  results = check(fresh);
  assert.equal(find(results, 'site-kind-unknown')?.level, 'warn');
  assert.match(find(results, 'site-kind-unknown').fix, /coaching, portfolio, shop, community, tool, event, other/);
  edit(fresh, 'frontend/src/site.json', (t) => t.replace('  "kind": "school",\n', ''));
  results = check(fresh);
  assert.ok(!find(results, 'site-kind') && !find(results, 'site-kind-unknown'));
  edit(fresh, 'frontend/src/site.json', (t) => t.replace('"language": "en",', '"language": "en",\n  "kind": "coaching",'));
  results = check(fresh);
  assert.equal(find(results, 'site-kind')?.text, 'Kind of app: coaching.');
  say('the kind of app: a known word is shown, an unknown word only warns, and an app without one is not checked');

  // kit 2.21: the old one-box feedback form is a warning (with the fix); the kit's wrapper and an app's own form are not
  assert.ok(!find(results, 'feedback-old-form'), 'the kit\'s FeedbackButton.tsx uses the platform form');
  writeFileSync(join(fresh, 'frontend', 'src', 'FeedbackButton.tsx'), readFileSync(join(here, 'fixtures', 'old-feedback-button.tsx'), 'utf8'));
  results = check(fresh);
  assert.equal(find(results, 'feedback-old-form')?.level, 'warn');
  assert.match(find(results, 'feedback-old-form').fix, /from '\.\/platform'/);
  writeFileSync(join(fresh, 'frontend', 'src', 'FeedbackButton.tsx'), "// my own designed form\nexport default function FeedbackButton() { return null }\n");
  assert.ok(!find(check(fresh), 'feedback-old-form'), 'an app\'s own feedback button is left alone');
  writeFileSync(join(fresh, 'frontend', 'src', 'FeedbackButton.tsx'), readFileSync(join(repo, 'starter', 'template', 'frontend', 'src', 'FeedbackButton.tsx'), 'utf8'));
  say('the old one-box feedback form is a warning that says how to switch; the kit\'s wrapper and an app\'s own form are not');

  // the shell removed: a core error
  const noShell = join(work, 'no-shell');
  buildKit(noShell);
  edit(noShell, 'frontend/src/App.tsx', (t) => t.replace(/<AppShell[\s\S]*<\/AppShell>/, '<main />').replace(/import \{[^}]*\} from '\.\/platform'/, ''));
  results = check(noShell);
  assert.equal(find(results, 'baseline-shell')?.level, 'error');
  assert.match(find(results, 'baseline-shell').fix, /AppShell/);
  say('an app that leaves the shell fails the check with the way back');

  // no not-found page: a core error
  const noRoutes = join(work, 'no-routes');
  buildKit(noRoutes);
  edit(noRoutes, 'frontend/src/App.tsx', (t) => t.replace(/<Routes [^>]*\/>/, '<Home />').replace('Routes, ', ''));
  results = check(noRoutes);
  assert.equal(find(results, 'baseline-404')?.level, 'error');
  assert.ok(!find(results, 'baseline-shell'));
  say('an app with no not-found page fails the check');

  // the other core items: the page language, the description and title, the privacy page
  const noLang = join(work, 'no-lang');
  buildKit(noLang);
  edit(noLang, 'frontend/index.html', (t) => t.replace(/<html lang="en">/, '<html>'));
  results = check(noLang);
  assert.equal(find(results, 'baseline-lang')?.level, 'error');
  const noDescription = join(work, 'no-description');
  buildKit(noDescription);
  edit(noDescription, 'frontend/src/site.json', (t) => t.replace('"description": "A project built in class."', '"description": ""'));
  assert.equal(find(check(noDescription), 'baseline-meta')?.level, 'error');
  const noTitle = join(work, 'no-title');
  buildKit(noTitle);
  edit(noTitle, 'frontend/index.html', (t) => t.replace(/<title>[\s\S]*?<\/title>/, '<title></title>'));
  assert.equal(find(check(noTitle), 'baseline-meta')?.level, 'error');
  const noPrivacy = join(work, 'no-privacy');
  buildKit(noPrivacy);
  edit(noPrivacy, 'frontend/src/App.tsx', (t) => t.replace(/\s*\.\.\.legalRoutes\(site\),[^\n]*/, '').replace("import { legalRoutes } from './LegalPages'\n", ''));
  assert.equal(find(check(noPrivacy), 'baseline-privacy')?.level, 'error');
  assert.ok(!find(check(noPrivacy), 'baseline-shell'));
  say('a missing page language, description, title or privacy page each fail the check, with advice');

  // warnings: share picture, image without alt text, clickable div
  results = check(fresh);
  assert.equal(find(results, 'baseline-share-image')?.level, 'warn', 'a kit without a made logo has no share picture');
  writeFileSync(join(fresh, 'frontend', 'src', 'Gallery.tsx'), 'export default function G() { return <div onClick={() => 1}><img src="/a.png" /></div> }\n');
  results = check(fresh);
  assert.equal(find(results, 'baseline-img-alt')?.level, 'warn');
  assert.equal(find(results, 'baseline-clickable-div')?.level, 'warn');
  assert.ok(!results.some((x) => x.id.startsWith('baseline-') && x.level === 'error'));
  say('a missing share picture, an image without alt text and a clickable div only warn');

  // a broken site.json only warns
  const broken = join(work, 'broken');
  buildKit(broken);
  writeFileSync(join(broken, 'frontend', 'src', 'site.json'), '{ not json');
  results = check(broken);
  assert.equal(find(results, 'baseline-site-json')?.level, 'warn');
  assert.ok(!results.some((x) => x.id.startsWith('baseline-') && x.level === 'error'));
  say('a site.json that is not valid JSON only warns');

  // the account helper: the under-18 flag must agree, and a visitor's records should go through save_for
  assert.ok(!find(check(fresh), 'baseline-under18-mismatch') && !find(check(fresh), 'baseline-save-for'), 'a fresh kit has neither warning');
  const kids = join(work, 'kids');
  buildKit(kids);
  edit(kids, 'backend/app.py', (t) => t.replace('class_account.configure(under_18=False)', 'class_account.configure(under_18=True)'));
  assert.equal(find(check(kids), 'baseline-under18-mismatch')?.level, 'warn');
  edit(kids, 'frontend/src/site.json', (t) => t.replace(/"audience":\s*\{[^}]*\}/, '"audience": { "under18": true }'));
  assert.ok(!find(check(kids), 'baseline-under18-mismatch'), 'saying the same thing in both places is fine');
  const loose = join(work, 'loose');
  buildKit(loose);
  edit(loose, 'backend/app.py', (t) => t + '\n\ndef keep(event):\n    user = class_auth.require_user(event)\n    storage.put("notes", user["id"], {"a": 1})\n');
  assert.equal(find(check(loose), 'baseline-save-for')?.level, 'warn');
  edit(loose, 'backend/app.py', (t) => t + '\n# class_account.save_for(user, "notes", "n1", {})\n_ = class_account.save_for\n');
  assert.ok(!find(check(loose), 'baseline-save-for'));
  say('the under-18 flag must match in the page and the backend, and records for signed-in visitors should use save_for (warnings only)');

  // speed warnings and the score
  const heavy = join(work, 'heavy');
  buildKit(heavy);
  assert.deepEqual(JSON.parse(spawnSync(process.execPath, [join('tools', 'check.mjs'), '--json'], { cwd: heavy, encoding: 'utf8' }).stdout).baselineScore, { points: 7, of: 9 }, 'a fresh kit: the starter name and the missing share picture are the two open items');
  mkdirSync(join(heavy, 'frontend', 'public'), { recursive: true });
  writeFileSync(join(heavy, 'frontend', 'public', 'photo.jpg'), Buffer.alloc(600 * 1024));
  mkdirSync(join(heavy, 'frontend', 'dist', 'assets'), { recursive: true });
  writeFileSync(join(heavy, 'frontend', 'dist', 'assets', 'index-abc.js'), Buffer.alloc(900 * 1024));
  results = check(heavy);
  assert.equal(find(results, 'baseline-big-image')?.level, 'warn');
  assert.match(find(results, 'baseline-big-image').text, /photo\.jpg/);
  assert.equal(find(results, 'baseline-big-bundle')?.level, 'warn');
  assert.ok(!results.some((x) => x.level === 'error' && x.id.startsWith('baseline-')), 'speed only warns');
  assert.equal(JSON.parse(spawnSync(process.execPath, [join('tools', 'check.mjs'), '--json'], { cwd: heavy, encoding: 'utf8' }).stdout).baselineScore.points, 6);
  say('a picture over 500 KB or a bundle over 800 KB warns, and the baseline score counts what is in place');

  // the security policy (EU16): a fresh kit is fine, a page or code it would block warns, the opt-out warns
  const secure = join(work, 'secure');
  buildKit(secure);
  results = check(secure);
  assert.equal(find(results, 'security-ok')?.level, 'ok');
  edit(secure, 'frontend/index.html', (t) => t.replace('</head>', '<script src="https://cdn.example.com/x.js"></script></head>'));
  writeFileSync(join(secure, 'frontend', 'src', 'Embed.tsx'), 'export const Embed = () => <iframe src="https://www.youtube.com/embed/x" title="x" />;\n');
  results = check(secure);
  const blocked = results.filter((x) => x.id === 'security-blocked');
  assert.ok(blocked.length >= 2 && blocked.every((x) => x.level === 'warn'), JSON.stringify(blocked));
  assert.ok(blocked.some((x) => x.text.includes('frontend/index.html') && x.text.includes('cdn.example.com')), JSON.stringify(blocked));
  assert.ok(blocked.some((x) => x.text.includes('Embed.tsx')), JSON.stringify(blocked));
  assert.ok(!find(results, 'security-ok'));
  edit(secure, 'frontend/src/site.json', (t) => t.replace('{', '{\n  "strictSecurity": false,'));
  results = check(secure);
  assert.equal(find(results, 'security-off')?.level, 'warn');
  assert.ok(!results.some((x) => x.id.startsWith('security-') && x.level === 'error'), 'the security policy never blocks a deploy');
  say('the security policy: a fresh kit passes, a script or frame it would block warns, and "strictSecurity": false warns');

  // an older app (no appBaseline marker) is not checked
  const old = join(work, 'old');
  buildKit(old);
  edit(old, 'platform.json', (t) => t.replace('"appBaseline": true,', ''));
  edit(old, 'frontend/src/App.tsx', (t) => '// old app\nexport default function App() { return <main>hi</main> }\n');
  results = check(old);
  assert.ok(!results.some((x) => x.id.startsWith('baseline-')), 'no baseline result for an app that did not ask for it');
  say('an app without the appBaseline marker is not checked, so older apps keep deploying');
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log('check baseline: all checks passed');
