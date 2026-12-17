// Update cards (update plan "Update button for teacher and student installs", read-only part): the pure rules in web/updates.js, the platform
// fields the publish writes into version.json (starter/publish-files.mjs), the installer passing the notice choice, and the page wiring.
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(repo, p), 'utf8');
const say = (m) => console.log(`✔ ${m}`);
const u = await import(pathToFileURL(join(repo, 'web', 'updates.js')));

// ---- versions
assert.equal(u.compareVersions('2.10.0', '2.9.0'), 1);
assert.equal(u.compareVersions('2.9.0', '2.10.0'), -1);
assert.equal(u.compareVersions('2.23.0', '2.23.0-dev'), 1, 'a release is newer than its development build');
assert.equal(u.compareVersions('1.2.3', '1.2.3'), 0);
assert.ok(u.isNewer('1.4.0', '1.3.9'));
assert.ok(!u.isNewer('1.3.9', '1.3.9'));
assert.ok(!u.isNewer('not a version', '1.0.0'));
say('versions compare by number, and a release beats its development build');

// ---- version.json platform fields
assert.equal(u.portalVersion({ version: '20261212043005', minVersion: '' }), null, 'a portal published before the fields shows no card');
assert.deepEqual(u.portalVersion({ platform: '1.3.0', repo: 'owner/repo', notices: false, previous: '1.2.0' }), { platform: '1.3.0', repo: 'owner/repo', notices: false, previous: '1.2.0' });
assert.deepEqual(u.portalVersion({ platform: '1.3.0', repo: 'javascript:alert(1)', previous: '1.3.0' }), { platform: '1.3.0', repo: '', notices: true, previous: '' });
say('the portal version file is checked field by field; a bad repository or a same-version "previous" is dropped');

// ---- GitHub release answer and the once-a-day cache
const gh = { tag_name: 'v1.4.0', name: 'v1.4.0', body: '## Changes\n- faster publish', html_url: 'https://github.com/owner/repo/releases/tag/v1.4.0' };
const release = u.parseRelease(gh);
assert.deepEqual(release, { version: '1.4.0', name: 'v1.4.0', notes: '## Changes\n- faster publish', url: 'https://github.com/owner/repo/releases/tag/v1.4.0' });
assert.equal(u.parseRelease({ tag_name: 'v1.4.0-rc1' }), null, 'only x.y.z releases count');
assert.equal(u.parseRelease({ tag_name: 'v1.4.0', html_url: 'https://evil.example/x' }).url, '', 'only a github.com link is kept');
const now = Date.UTC(2026, 11, 18, 10);
const saved = JSON.stringify({ repo: 'owner/repo', at: now - 3600000, release });
assert.deepEqual(u.cachedRelease(saved, 'owner/repo', now), release, 'an answer from an hour ago is reused');
assert.equal(u.cachedRelease(saved, 'other/repo', now), null, 'another repository asks again');
assert.equal(u.cachedRelease(saved, 'owner/repo', now + u.DAY_MS), null, 'a day later it asks again');
assert.deepEqual(u.cachedRelease(JSON.stringify({ repo: 'owner/repo', at: now, release: null }), 'owner/repo', now), { none: true }, 'no release yet is remembered too');
assert.equal(u.cachedRelease('{not json', 'owner/repo', now), null);
say('the GitHub answer is cut to version, name, notes and a github.com link, and reused for one day per repository');

// ---- security releases (decision 12B)
assert.ok(u.isSecurity({ name: 'v1.4.1', notes: 'Security: the teacher sign-in now locks after 5 wrong passwords' }));
assert.ok(u.isSecurity({ name: 'Security fix 1.4.1', notes: '' }));
assert.ok(u.isSecurity({ name: 'v1.4.1', notes: '## Security\n- fix' }));
assert.ok(!u.isSecurity(release));
assert.ok(!u.isSecurity({ name: 'v1.4.1', notes: 'Faster publish. Security of the kit is unchanged.' }));
say('a release whose notes start with "Security" is a security release; a mention later is not');

// ---- the teacher Home card (6A, 11A, 12B, 10A)
const info = { platform: '1.3.0', repo: 'owner/repo', notices: true, previous: '1.2.0' };
const card = u.homeCard({ info, release, today: '2026-12-18' });
assert.equal(card.version, '1.4.0');
assert.equal(card.current, '1.3.0');
assert.equal(card.security, false);
assert.equal(card.hideKey, '1.4.0');
assert.equal(card.commands.upgrade, 'npx -y https://github.com/owner/repo/releases/download/v1.4.0/class-platform-teacher-1.4.0.tgz upgrade');
assert.equal(card.commands.goBack, 'npx -y https://github.com/owner/repo/releases/download/v1.3.0/class-platform-teacher-1.3.0.tgz publish');
assert.equal(u.homeCard({ info, release: { ...release, version: '1.3.0' } }), null, 'up to date: no card');
assert.equal(u.homeCard({ info: { ...info, notices: false }, release }), null, 'notices off at install: no Home card');
assert.equal(u.homeCard({ info, release, hidden: '1.4.0' }), null, 'hidden until the next version');
assert.ok(u.homeCard({ info, release: { ...release, version: '1.5.0' }, hidden: '1.4.0' }), 'the next version shows again');
const sec = { ...release, version: '1.4.1', notes: 'Security: sign-in fix' };
const secCard = u.homeCard({ info, release: sec, today: '2026-12-18' });
assert.equal(secCard.security, true);
assert.equal(secCard.hideKey, '1.4.1@2026-12-18');
assert.equal(u.homeCard({ info, release: sec, hidden: '1.4.1@2026-12-18', today: '2026-12-18' }), null, 'a hidden security card stays hidden today');
assert.ok(u.homeCard({ info, release: sec, hidden: '1.4.1@2026-12-18', today: '2026-12-19' }), 'and comes back the next day');
assert.deepEqual(u.teacherCommands('bad repo', { latest: '1.4.0' }), { upgrade: '', goBack: '' });
assert.equal(u.teacherCommands('owner/repo', { latest: '1.4.0-rc1' }).upgrade, '', 'no command for a pre-release');
say('the Home card: only when newer and notices are on, hidden until the next version, a security card once a day, with the update and go-back commands');

// ---- notes text
assert.equal(u.notesText('## Changes\r\n- one\n\n\n\n- two'), 'Changes\n- one\n\n- two');
assert.ok(u.notesText('word '.repeat(400), 100).length <= 100);
say('the notes lose their heading marks and are cut at a word');

// ---- kits (7A, 8A)
assert.equal(u.newestKit({ released: [{ version: '2.21.0' }, { version: '2.23.0' }, { version: '2.9.0' }, { version: '2.24.0-dev' }, null] }), '2.23.0');
assert.equal(u.newestKit(null), '');
assert.equal(u.kitStatus(null, '2.23.0').state, 'unknown');
assert.equal(u.kitStatus({ version: '2.22.0', released: true }, '2.23.0').state, 'behind');
assert.equal(u.kitStatus({ version: '2.22.0', released: true }, '2.23.0').text, '2.22.0, behind (newest 2.23.0)');
assert.equal(u.kitStatus({ version: '2.23.0', released: true }, '2.23.0').state, 'current');
assert.equal(u.kitStatus({ version: '2.24.0-dev', released: false }, '2.23.0').state, 'development');
assert.equal(u.kitStatus({ version: '2.24.0-dev', released: false }, '').state, 'development', 'a development kit shows as one even with no release yet');
assert.equal(u.kitStatus({ version: '2.23.0', released: true }, '').state, 'unknown');
assert.equal(u.kitPullRequests('https://github.com/alice/site'), 'https://github.com/alice/site/pulls?q=is%3Apr%20is%3Aopen%20head%3Akit-update%2F');
assert.equal(u.kitPullRequests('https://evil.example/x'), '');
assert.match(u.dayOf(new Date(2026, 0, 5)), /^2026-01-05$/);
say('kits: the newest release, behind/current/development badges, and the link to the open Update kit pull request');

// ---- the publish writes the platform fields
const pf = await import(pathToFileURL(join(repo, 'starter', 'publish-files.mjs')));
const ssh = (path) => ['git', 'github.com:'].join('@') + path; // an SSH remote, built so the repo holds no address-like text
assert.equal(pf.repoFromRemote('https://github.com/owner/repo.git'), 'owner/repo');
assert.equal(pf.repoFromRemote(`https://${['x-access-token:abc', 'github.com'].join('@')}/owner/repo`), 'owner/repo', 'a token in the remote is never kept');
assert.equal(pf.repoFromRemote(ssh('owner/repo.git')), 'owner/repo');
assert.equal(pf.repoFromRemote('https://gitlab.com/owner/repo'), '');
assert.equal(pf.platformInfo({ version: 'nope' }), null);
assert.deepEqual(pf.platformInfo({ version: '1.4.0', releaseRepo: 'owner/repo' }), { version: '1.4.0', repo: 'owner/repo', notices: true, previous: '' });
assert.deepEqual(pf.platformInfo({ version: '1.4.0', remote: ssh('a/b.git'), previousFile: { platform: '1.3.0', repo: 'c/d', notices: false } }),
  { version: '1.4.0', repo: 'a/b', notices: false, previous: '1.3.0' }, 'the earlier notice choice and version carry over');
assert.deepEqual(pf.platformInfo({ version: '1.4.0', previousFile: { platform: '1.4.0', previous: '1.3.0', repo: 'c/d', notices: false }, notices: 'true' }),
  { version: '1.4.0', repo: 'c/d', notices: true, previous: '1.3.0' }, 'publishing the same version again keeps the one before it; the installer choice wins');
const work = mkdtempSync(join(tmpdir(), 'updates-'));
try {
  const stamp = () => Date.UTC(2026, 11, 12, 4, 30, 5) / 1000;
  pf.buildPublishFiles(join(work, 'a'), 'https://p.example', { pages: pf.portalPageFiles(repo), now: stamp, platform: { version: '1.4.0', repo: 'owner/repo', notices: false, previous: '1.3.0' } });
  const file = JSON.parse(readFileSync(join(work, 'a', 'version.json'), 'utf8'));
  assert.deepEqual(file, { version: '20261212043005', minVersion: '', platform: '1.4.0', repo: 'owner/repo', notices: false, previous: '1.3.0' });
  assert.deepEqual(u.portalVersion(file), { platform: '1.4.0', repo: 'owner/repo', notices: false, previous: '1.3.0' }, 'the page reads what the publish writes');
} finally { rmSync(work, { recursive: true, force: true }); }
say('the publish writes platform, repo, notices and previous into version.json, never a token from the git remote');

// ---- the installer and admin script pass the pieces
const engine = await import(pathToFileURL(join(repo, 'installer', 'engine.mjs')));
assert.deepEqual(engine.publishEnv({ updateNotices: false }), { PORTAL_UPDATE_NOTICES: 'false' });
assert.deepEqual(engine.publishEnv({ updateNotices: true }), { PORTAL_UPDATE_NOTICES: 'true' });
assert.deepEqual(engine.publishEnv(null), { PORTAL_UPDATE_NOTICES: 'true' });
const engineText = read('installer/engine.mjs');
assert.equal((engineText.match(/adminScript\([^\n]*\['portal-publish'\], \{ env: publishEnv\(/g) || []).length, 2, 'install and apply both pass the notice choice');
assert.ok(read('setup.mjs').includes("engine.adminScript(ctx, ['portal-publish'], { env: engine.publishEnv("), 'publish passes it too');
const admin = read('admin.mjs');
for (const needle of ['platformInfo(', 'PORTAL_UPDATE_NOTICES', '/version.json', 'platform })', "'remote', 'get-url', 'origin'"]) assert.ok(admin.includes(needle), `admin.mjs portal-publish has ${needle}`);
say('the installer passes the install-time notice choice to every publish, and portal-publish fills the platform fields');

// ---- the pages: read-only, no HTML from text, and wired in
const view = read('web/updates_view.js');
const pure = read('web/updates.js');
for (const [name, text] of [['web/updates.js', pure], ['web/updates_view.js', view]]) {
  assert.ok(!/innerHTML|insertAdjacentHTML|eval\(|new Function/.test(text), `${name} writes no HTML from text`);
  assert.ok(!/method:\s*'(POST|PUT|PATCH|DELETE)'/.test(text), `${name} changes nothing on any server`);
  assert.ok(!/\bapi\(|\/api\//.test(text), `${name} never calls the platform API (a portal token can never start an update)`);
}
assert.ok(view.includes("credentials: 'omit'"), 'GitHub and the version files are fetched without cookies');
assert.ok(!/#[0-9a-f]{3,6}\b|rgb\(|blue/i.test(view), 'no colour of its own (shared classes only, no blue)');
const teacherHtml = read('web/teacher.html');
const teacherJs = read('web/teacher.js');
assert.ok(teacherHtml.includes('<div id="updates" class="hidden"') && teacherHtml.includes('id="tab-version"'), 'the teacher page has the Home card box and the Version tab');
for (const needle of ["tab === 'version'", 'versionSection(', 'homeUpdateCard(', 'kitBadge(t.kit)', "$('tab-version').onclick", 'EMBED ? null : homeUpdateCard']) assert.ok(teacherJs.includes(needle), `teacher.js has ${needle}`);
const studentHtml = read('web/student.html');
const studentJs = read('web/student.js');
assert.ok(studentHtml.includes('<div id="kit" class="card stack hidden"></div>'), 'the student page has the kit card box');
for (const needle of ['studentKitCard(', 'renderKit();', 'previewMode ? null : savedRepo()']) assert.ok(studentJs.includes(needle), `student.js has ${needle}`);
say('the cards write no HTML, call no platform API, carry no colour of their own, and are wired into the teacher Home, Version tab, project badges and the student page');
