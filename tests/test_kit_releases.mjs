// Kit versioning V2: the portal keeps every RELEASED kit in kits/<version>/ and lists them in kits/index.json (starter/publish-files.mjs),
// and `npm run kit` (tools/platform.mjs) takes the newest release by default, never a development kit, or an exact one with --to.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const load = (p) => import(pathToFileURL(join(repo, p)).href);
const { buildKit } = await load('starter/build-kit.mjs');
const { buildPublishFiles, changeNotes, localSigner, releaseIndex } = await load('starter/publish-files.mjs');
const say = (m) => console.log(`  ok  ${m}`);
const read = (p) => readFileSync(p, 'utf8');
const work = mkdtempSync(join(tmpdir(), 'kit-releases-'));
const servers = [];

try {
  // ---------- publishing: change notes, the release list, kits/<version>/ ----------
  const changelog = '# Changelog\n\n## Unreleased (2.22.0-dev)\n\n- dev work\n\n## 2.21.0\n\n- **New:** npm run kit\n- deploy no longer changes the kit\n\n## 2.20.0\n\n- older\n';
  assert.equal(changeNotes(changelog, '2.21.0'), '- **New:** npm run kit\n- deploy no longer changes the kit');
  assert.equal(changeNotes(changelog, '2.22.0-dev'), '- dev work');
  assert.equal(changeNotes(changelog, '9.9.9'), '');
  assert.ok(changeNotes(`## 1.0.0\n\n${'x'.repeat(9000)}\n`, '1.0.0').length <= 4000, 'notes are capped');
  const idx = releaseIndex({ released: [{ version: '2.20.0', publishedAt: 1 }, { version: '2.21.0', publishedAt: 2 }] }, '2.21.0', true, 9);
  assert.deepEqual(idx.released.map((r) => r.version), ['2.21.0', '2.20.0'], 'newest first, a republished release is listed once');
  assert.equal(idx.released[0].publishedAt, 9);
  assert.deepEqual(releaseIndex({ released: [{ version: '2.20.0', publishedAt: 1 }] }, '2.22.0-dev', false, 9).released.map((r) => r.version), ['2.20.0'], 'a development publish adds nothing');
  assert.deepEqual(releaseIndex(null, '2.21.0', true, 9).released.map((r) => r.version), ['2.21.0']);
  say('change notes come from the CHANGELOG section of the version; kits/index.json lists each release once, newest first; a dev publish adds nothing');

  const signer = localSigner();
  const releasedDir = join(work, 'pub-release');
  const pub = buildPublishFiles(releasedDir, 'https://portal.example.test', { signer, now: () => 5000, source: { gitCommit: 'abc', dirty: false, tag: 'vX', release: true }, notes: 'the notes', previousIndex: { released: [{ version: '1.0.0', publishedAt: 1 }] } });
  const v = pub.kitVersion;
  assert.equal(pub.release, true);
  for (const name of ['starter-kit.zip', 'kit-version.json', 'kit-version.json.sig']) {
    assert.ok(pub.files.includes(`kits/${v}/${name}`), `published: kits/${v}/${name}`);
    assert.deepEqual(readFileSync(join(releasedDir, 'kits', v, name)), readFileSync(join(releasedDir, name)), `kits/${v}/${name} is the same bytes as the root copy`);
  }
  assert.equal(JSON.parse(read(join(releasedDir, 'kit-version.json'))).notes, 'the notes', 'the change notes are inside the signed manifest');
  assert.deepEqual(JSON.parse(read(join(releasedDir, 'kits', 'index.json'))).released.map((r) => r.version), [v, '1.0.0']);
  const devDir = join(work, 'pub-dev');
  const dev = buildPublishFiles(devDir, 'https://portal.example.test', { signer, now: () => 6000, source: { gitCommit: 'def', dirty: true, tag: '', release: false }, previousIndex: { released: [{ version: '1.0.0', publishedAt: 1 }] } });
  assert.ok(!dev.files.some((f) => f.startsWith(`kits/${v}/`)) && !existsSync(join(devDir, 'kits', v)), 'a development kit is not kept as a release');
  assert.deepEqual(JSON.parse(read(join(devDir, 'kits', 'index.json'))).released.map((r) => r.version), ['1.0.0'], 'a development publish keeps the list as it was');
  assert.ok(!existsSync(join(work, 'pub-none', 'kits')) && !buildPublishFiles(join(work, 'pub-none'), 'https://portal.example.test', {}).files.some((f) => f.startsWith('kits/')), 'with no source and no list, nothing under kits/');
  say('a release is also kept in kits/<version>/ (same signed bytes, notes inside); a development publish keeps the release list and adds nothing');

  // ---------- npm run kit against a portal with a development kit at its root and two releases ----------
  const zip = readFileSync(join(releasedDir, 'starter-kit.zip'));
  const base = JSON.parse(read(join(releasedDir, 'kit-version.json')));
  const manifest = (kitVersion, serial, extra = {}) => {
    const bytes = Buffer.from(`${JSON.stringify({ ...base, kitVersion, serial, notes: `notes for ${kitVersion}`, ...extra }, null, 2)}\n`);
    return { bytes, sig: Buffer.from(`${signer.sign(bytes)}\n`) };
  };
  const site = (map) => {
    const s = createServer((req, res) => { const body = map[req.url]; res.writeHead(body ? 200 : 404); res.end(body ?? ''); });
    servers.push(s);
    return new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${s.address().port}`)));
  };
  const kitAt = (prefix, m) => ({ [`${prefix}/kit-version.json`]: m.bytes, [`${prefix}/kit-version.json.sig`]: m.sig, [`${prefix}/starter-kit.zip`]: zip });
  const rootDev = manifest('3.0.0-dev', 3000);
  const portal = await site({
    ...kitAt('', rootDev), '/signing-key.pub': Buffer.from(signer.publicKeyPem),
    '/kits/index.json': Buffer.from(JSON.stringify({ released: [{ version: '1.5.0' }, { version: '2.0.0' }, { version: 'junk' }] })),
    ...kitAt('/kits/2.0.0', manifest('2.0.0', 2000)), ...kitAt('/kits/1.5.0', manifest('1.5.0', 1500)), ...kitAt('/kits/1.4.0', manifest('2.0.0', 1400)),
  });
  const run = (dir, ...args) => new Promise((resolve) => {
    const env = { ...process.env };
    delete env.PLATFORM_KIT_CHANNEL;
    const child = spawn(process.execPath, [join(dir, 'tools', 'platform.mjs'), ...args, '--portal', portal], { cwd: dir, env });
    let text = '';
    child.stdout.on('data', (d) => (text += d));
    child.stderr.on('data', (d) => (text += d));
    child.on('close', (status) => resolve({ status, text }));
  });
  let n = 0;
  const project = (version = '1.0.0') => {
    const dir = join(work, `p${n++}`);
    buildKit(dir, { portalUrl: portal });
    const p = JSON.parse(read(join(dir, 'platform.json')));
    writeFileSync(join(dir, 'platform.json'), JSON.stringify({ ...p, kitVersion: version, signingKey: signer.publicKeyPem }, null, 2));
    return dir;
  };
  const kitVersion = (dir) => JSON.parse(read(join(dir, 'platform.json'))).kitVersion;

  const a = project();
  let r = await run(a, 'status');
  assert.equal(r.status, 0, r.text);
  assert.match(r.text, /Your kit: 1\.0\.0   Newest released kit: 2\.0\.0   \(development kit on the portal: 3\.0\.0-dev\)/);
  assert.match(r.text, /Released kits you can choose:  2\.0\.0, 1\.5\.0/);
  assert.match(r.text, /A newer kit is available \(2\.0\.0\): run  npm run kit update/);
  say('status: your kit, the newest RELEASED kit, the development kit beside it, and the releases you can choose');

  r = await run(a, 'update', '--dry-run');
  assert.match(r.text, /Kit to install: 2\.0\.0/);
  assert.equal(kitVersion(a), '1.0.0', '--dry-run writes nothing');
  r = await run(a, 'update', '--notes', join(work, 'notes.md'));
  assert.equal(r.status, 0, r.text);
  assert.match(r.text, /What is new in kit 2\.0\.0:\nnotes for 2\.0\.0/);
  assert.equal(kitVersion(a), '2.0.0', 'update takes the newest release, not the development kit');
  assert.equal(JSON.parse(read(join(a, 'platform.json'))).serial, 2000);
  assert.equal(read(join(work, 'notes.md')), 'notes for 2.0.0', '--notes writes the change notes (the Update kit pull request uses them)');
  assert.match((await run(a, 'update')).text, /Nothing to do/);
  say('update takes the newest release (with its change notes), never the development kit; a second run has nothing to do');

  r = await run(a, 'update', '--to', '1.5.0');
  assert.equal(r.status, 0, r.text);
  assert.equal(kitVersion(a), '1.5.0', '--to goes to an exact release, older ones included (a teacher can roll a class back)');
  r = await run(a, 'update', '--to', '9.9.9');
  assert.notEqual(r.status, 0);
  assert.match(r.text, /no released kit 9\.9\.9.*Released kits: 2\.0\.0, 1\.5\.0/s);
  r = await run(a, 'update', '--to', '1.4.0');
  assert.notEqual(r.status, 0, 'a version that is not in the release list is refused');
  assert.equal(kitVersion(a), '1.5.0', 'a refused --to changes nothing');
  say('--to takes an exact released kit (older too); a version that is not released is refused with the list');

  const ahead = project('3.0.0-dev');
  r = await run(ahead, 'update');
  assert.match(r.text, /newer than the newest released kit 2\.0\.0\. Nothing to do/);
  assert.equal(kitVersion(ahead), '3.0.0-dev');
  const tester = project();
  r = await run(tester, 'update', '--dev');
  assert.equal(r.status, 0, r.text);
  assert.equal(kitVersion(tester), '3.0.0-dev', '--dev takes the development kit (testers)');
  say('a kit newer than the newest release is left alone; --dev takes the development kit');

  // a pin keeps a site on one kit line: --pin 1.5 (or KIT_PIN=1.5) takes the newest released 1.5.x and never crosses into 2.x
  const pinPortal = await site({
    ...kitAt('', rootDev), '/signing-key.pub': Buffer.from(signer.publicKeyPem),
    '/kits/index.json': Buffer.from(JSON.stringify({ released: [{ version: '1.5.0' }, { version: '1.5.1' }, { version: '2.0.0' }] })),
    ...kitAt('/kits/2.0.0', manifest('2.0.0', 2000)), ...kitAt('/kits/1.5.1', manifest('1.5.1', 1510)), ...kitAt('/kits/1.5.0', manifest('1.5.0', 1500)),
  });
  const runPin = (dir, env, ...args) => new Promise((resolve) => {
    const e = { ...process.env, ...env };
    delete e.PLATFORM_KIT_CHANNEL;
    const child = spawn(process.execPath, [join(dir, 'tools', 'platform.mjs'), ...args, '--portal', pinPortal], { cwd: dir, env: e });
    let text = '';
    child.stdout.on('data', (d) => (text += d));
    child.stderr.on('data', (d) => (text += d));
    child.on('close', (status) => resolve({ status, text }));
  });
  const pinned = project();
  r = await runPin(pinned, {}, 'status', '--pin', '1.5');
  assert.match(r.text, /Pinned to 1\.5: a plain update takes kit 1\.5\.1\./);
  assert.match(r.text, /Newest released kit: 2\.0\.0/);
  r = await runPin(pinned, {}, 'update', '--pin', '1.5');
  assert.equal(r.status, 0, r.text);
  assert.equal(kitVersion(pinned), '1.5.1', 'a 1.5 pin takes the newest 1.5.x, not 2.0.0');
  r = await runPin(pinned, { KIT_PIN: '1.5' }, 'update');
  assert.match(r.text, /Nothing to do/, 'KIT_PIN in the environment is the same as --pin (the Update kit workflow sets it from a repository variable)');
  const exact = project();
  r = await runPin(exact, { KIT_PIN: '1.5.0' }, 'update');
  assert.equal(kitVersion(exact), '1.5.0', 'an exact pin takes exactly that release');
  const major = project();
  assert.equal((await runPin(major, { KIT_PIN: '2' }, 'update')).status, 0);
  assert.equal(kitVersion(major), '2.0.0', 'a major pin takes the newest of that major');
  r = await runPin(project(), { KIT_PIN: '3' }, 'update');
  assert.notEqual(r.status, 0);
  assert.match(r.text, /Pinned to 3, but your teacher has no released kit in that line/);
  r = await runPin(project(), { KIT_PIN: 'two' }, 'update');
  assert.notEqual(r.status, 0);
  assert.match(r.text, /A kit pin looks like/);
  const override = project();
  await runPin(override, { KIT_PIN: '1.5' }, 'update', '--to', '2.0.0');
  assert.equal(kitVersion(override), '2.0.0', '--to is an explicit choice and wins over a pin');
  say('a pin (--pin or KIT_PIN) keeps a site on one kit line: 1.5 takes 1.5.1 not 2.0.0; exact and major pins work; a line with no release or a bad pin is refused; --to wins');

  // a portal from before releases were kept: only a released root kit counts
  const devOnly = await site({ ...kitAt('', rootDev) });
  const lone = project();
  const runAt = (dir, url, ...args) => new Promise((resolve) => {
    const env = { ...process.env };
    delete env.PLATFORM_KIT_CHANNEL;
    const child = spawn(process.execPath, [join(dir, 'tools', 'platform.mjs'), ...args, '--portal', url], { cwd: dir, env });
    let text = '';
    child.stdout.on('data', (d) => (text += d));
    child.stderr.on('data', (d) => (text += d));
    child.on('close', (status) => resolve({ status, text }));
  });
  r = await runAt(lone, devOnly, 'update');
  assert.equal(r.status, 0, r.text);
  assert.match(r.text, /has not released a kit yet/);
  assert.equal(kitVersion(lone), '1.0.0');
  const releasedRoot = await site({ ...kitAt('', manifest('2.5.0', 2500)) });
  r = await runAt(lone, releasedRoot, 'update');
  assert.equal(r.status, 0, r.text);
  assert.equal(kitVersion(lone), '2.5.0', 'with no kits/index.json a released root kit is still taken');
  say('a portal with only a development kit offers nothing; an older portal with a released kit at its root still works');

  console.log('test_kit_releases.mjs: all passed');
} finally {
  for (const s of servers) s.close();
  rmSync(work, { recursive: true, force: true });
}
process.exit(0);
