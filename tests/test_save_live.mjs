// `node setup.mjs save-live` (admin.mjs): asks the platform which live sites no version holds and saves them one by one, through a direct call of the
// deploy function; a project that can't be saved is named and the rest still get done. A small stand-in for the aws command answers.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strict as assert } from 'node:assert';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
if (process.platform === 'win32') { console.log('  ok  skipped on Windows (the stand-in for aws is a shell script)'); process.exit(0); }
const dir = mkdtempSync(join(tmpdir(), 'save-live-test-'));
const bin = join(dir, 'bin');
mkdirSync(bin);
const log = join(dir, 'calls.log');
writeFileSync(join(bin, 'aws'), `#!/usr/bin/env node
const fs = require('fs');
const a = process.argv.slice(2);
if (a.includes('describe-stacks')) {
  const outputs = [{ OutputKey: 'DeployFunctionName', OutputValue: 'fn' }, { OutputKey: 'BucketName', OutputValue: 'b' }, { OutputKey: 'TokensTableName', OutputValue: 't' }, { OutputKey: 'KeysParameterName', OutputValue: '/k' }];
  console.log(JSON.stringify(a.includes('--query') ? outputs : { Stacks: [{ Outputs: outputs }] }));
} else if (a[0] === 'lambda' && a[1] === 'invoke') {
  const ask = JSON.parse(a[a.indexOf('--payload') + 1]).releases;
  fs.appendFileSync(${JSON.stringify(log)}, ask.action + ' ' + (ask.slug || '') + '\\n');
  const mode = process.env.FAKE_MODE;
  const answer = mode === 'off' ? { ok: false, error: 'Preview sites are off on this platform.' } : mode === 'old' ? { statusCode: 401, body: '{}' }
    : ask.action === 'list' ? { ok: true, projects: 3, waiting: mode === 'done' ? [] : ['asha', 'bob', 'chitra'] }
    : ask.slug === 'bob' && mode !== 'fine' ? { errorMessage: '2026 Task timed out after 29.00 seconds' } : { ok: true, slug: ask.slug, version: ask.slug === 'chitra' ? null : 1 };
  fs.writeFileSync(a.find((x) => x.endsWith('out.json')), JSON.stringify(answer));
} else console.log(JSON.stringify({ Parameter: { Value: '{}' } }));
`);
chmodSync(join(bin, 'aws'), 0o755);
const run = (args, mode = '') => {
  writeFileSync(log, '');
  const r = spawnSync(process.execPath, [join(root, 'admin.mjs'), 'save-live', ...args], { encoding: 'utf8', cwd: root, env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, STACK_NAME: 's', FAKE_MODE: mode } });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, calls: readFileSync(log, 'utf8').trim().split('\n').map((l) => l.trim()) };
};
try {
  let r = run(['list']);
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.includes('asha') && r.out.includes('3 live site(s) not saved yet'));
  assert.deepEqual(r.calls, ['list'], 'list saves nothing');
  r = run([], 'fine');
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.calls, ['list', 'save asha', 'save bob', 'save chitra']);
  assert.match(r.out, /asha: saved as version 1[\s\S]*chitra: nothing published[\s\S]*3 of 3 done\./);
  r = run([]);
  assert.equal(r.code, 1);
  assert.match(r.out, /bob: NOT saved\. It took too long[\s\S]*chitra[\s\S]*2 of 3 done\. Run it again for: bob/);
  r = run([], 'done');
  assert.ok(r.code === 0 && r.out.includes('Nothing to save'), r.out);
  r = run([], 'off');
  assert.ok(r.code === 1 && r.out.includes('Preview sites are off'), r.out);
  r = run([], 'old');
  assert.ok(r.code === 1 && r.out.includes('Update it first'), r.out);
  console.log('  ok  save-live lists, saves one project per call, names what failed and is safe to repeat');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
