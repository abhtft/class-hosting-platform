// End to end for the preview side of student/portal-deploy.mjs (kit 2.23.0): the real CLI -> the dev server with PreviewEnabled on.
// A deploy publishes to the preview address only and never changes the live site. "Preview first" is a rule of the platform: always on there.
// An older kit, which publishes live, is refused with a message that says what to do.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const python = spawnSync('python', ['--version']).status === 0 ? 'python' : 'python3';
const PORT = 8783;
const URL = `http://127.0.0.1:${PORT}`;

const server = spawn(python, [join(here, 'dev_server.py'), String(PORT)], { env: { ...process.env, AWS_DEFAULT_REGION: 'us-east-1', PREVIEW_ENABLED: 'true' } });
let out = '';
server.stdout.on('data', (d) => (out += d));
server.stderr.on('data', (d) => (out += d));
const work = mkdtempSync(join(tmpdir(), 'portal-cli-preview-'));

try {
  for (let i = 0; i < 300 && !out.includes('Backend demo:'); i++) await new Promise((r) => setTimeout(r, 100));
  const tokens = Object.fromEntries([...out.matchAll(/^\s+(\w+)\s+(mds_\S+)\s+\(expires/gm)].map((m) => [m[1], m[2]]));
  assert.ok(tokens.Alice, `demo tokens not found in:\n${out}`);

  const dir = join(work, 'alice');
  mkdirSync(join(dir, 'frontend', 'dist'), { recursive: true });
  writeFileSync(join(dir, 'frontend', 'dist', 'index.html'), '<p>preview</p>');
  mkdirSync(join(dir, 'backend'), { recursive: true });
  copyFileSync(join(root, 'student', 'backend-template', 'python', 'app.py'), join(dir, 'backend', 'app.py'));
  const run = (...args) => spawnSync('node', [join(root, 'student', 'portal-deploy.mjs'), ...args], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, PORTAL_URL: URL, PORTAL_TOKEN: tokens.Alice, CLASS_PLATFORM_HOME: join(work, 'no-home'), PORTAL_READY_TIMEOUT_MS: '30000' },
  });
  const me = async () => {
    const login = await (await fetch(`${URL}/api/student/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: tokens.Alice }) })).json();
    return (await (await fetch(`${URL}/api/student/me`, { headers: { authorization: `Bearer ${login.session}` } })).json()).token;
  };
  const check = (name, fn) => { try { fn(); console.log(`  ok  ${name}`); } catch (e) { console.log(`  FAIL ${name}`); throw e; } };

  const before = await me();
  check('the platform offers the preview side, and preview first is on from the start', () => {
    assert.equal(before.release.available, true);
    assert.equal(before.release.preview_first, true);
  });

  const first = run('--skip-build');
  check('a deploy publishes the backend and the site to the preview, not live', () => {
    assert.equal(first.status, 0, first.stdout + first.stderr);
    assert.match(first.stdout, /Preview backend ready \(python3\.12\)/);
    assert.match(first.stdout, /Frontend preview at https:\/\/alice\.preview\.example\.edu\//);
    assert.doesNotMatch(first.stdout, /Frontend live at|✔ Backend ready/);
    assert.match(first.stdout, /The live site has NOT changed/);
    assert.match(first.stdout, /Make live/);
  });

  const after = await me();
  check('the portal shows a preview that is newer than live, and nothing was made live', () => {
    assert.equal(after.release.preview_first, true);
    assert.equal(after.release.preview_is_newer, true);
    assert.deepEqual(after.release.history, []);
    assert.equal(after.backend.state, 'none', 'the live backend was not created');
  });

  const again = run('--skip-build', '--only', 'frontend');
  check('a second deploy goes to the preview again', () => {
    assert.equal(again.status, 0, again.stdout + again.stderr);
    assert.match(again.stdout, /Frontend preview at/);
  });

  const status = run('status');
  check('status says that a deploy goes to the preview and that the preview has changes', () => {
    assert.equal(status.status, 0, status.stdout + status.stderr);
    assert.match(status.stdout, /a deploy publishes to the preview \(https:\/\/alice\.preview\.example\.edu\/\)/);
    assert.match(status.stdout, /changes that are not live yet/);
  });

  // an older kit doesn't know the preview side: the same command with that part taken out stands in for one
  const source = readFileSync(join(root, 'student', 'portal-deploy.mjs'), 'utf8');
  const line = "const side = token.release?.available ? 'preview' : 'live';";
  assert.ok(source.includes(line), 'the command decides the side in one place');
  writeFileSync(join(dir, 'old-deploy.mjs'), source.replace(line, "const side = 'live';"));
  const old = spawnSync('node', [join(dir, 'old-deploy.mjs'), '--skip-build', '--only', 'frontend'], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, PORTAL_URL: URL, PORTAL_TOKEN: tokens.Alice, CLASS_PLATFORM_HOME: join(work, 'no-home') },
  });
  check('an older kit is refused, and told that nothing changed and what to do', () => {
    assert.notEqual(old.status, 0, old.stdout);
    assert.match(old.stdout + old.stderr, /the live site did not change/);
    assert.match(old.stdout + old.stderr, /npm run kit update/);
    assert.match(old.stdout + old.stderr, /Make live/);
  });
  const end = await me();
  check('after all of it, nothing was made live', () => assert.deepEqual(end.release.history, []));
  console.log('portal-deploy CLI (preview side): all passed');
} finally {
  server.kill();
  rmSync(work, { recursive: true, force: true });
}
