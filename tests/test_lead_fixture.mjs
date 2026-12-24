// The owner's test page for lead capture (tests/fixtures/lead-capture-site): it is made with the owner's own numbers, holds every kind of contact link and a
// "made by" number, and its own form becomes a lead through class_leads.
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const make = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'lead-capture-site', 'make.mjs');
const dir = mkdtempSync(join(tmpdir(), 'lead-fixture-'));
const out = join(dir, 'a');
const phone = `91${'98'}${'7654'}${'3210'}`, other = `91${'98'}${'7654'}${'3211'}`, email = ['me', 'mail.test'].join('@');
const run = (...args) => spawnSync(process.execPath, [make, ...args], { encoding: 'utf8' });
try {
  assert.equal(run('--phone', phone, '--out', out).status, 1);
  const made = run('--phone', phone, '--made-by', other, '--email', email, '--out', out);
  assert.equal(made.status, 0, made.stderr);
  const page = readFileSync(join(out, 'site', 'index.html'), 'utf8');
  for (const link of [`tel:+${phone}`, `https://wa.me/${phone}?text=`, `mailto:${email}`, `tel:+${other}`]) assert.ok(page.includes(link), link);
  assert.ok(!page.includes('__'), 'nothing left to fill in');
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const event = JSON.stringify({ rawPath: '/enquiry', body: JSON.stringify({ name: 'Test 01', phone, message: 'Hi', extra: 'x' }) });
  const env = { ...process.env, CLASS_STORAGE_DIR: join(dir, 'store') };
  for (const name of ['CLASS_STORAGE_URL', 'CLASS_STORAGE_KEY', 'AWS_LAMBDA_FUNCTION_NAME']) delete env[name];
  const r = spawnSync(python, ['-c', 'import app, json, sys; print(app.handler(json.loads(sys.argv[1]))["statusCode"])', event], { cwd: join(out, 'backend'), env, encoding: 'utf8' });
  assert.equal(r.stdout.trim(), '200', r.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'store', 'leads.jsonl'), 'utf8')), { name: 'Test 01', phone, page: '/', note: 'Hi' });
  assert.ok(existsSync(join(dir, 'store', 'data', 'enquiries')), 'the site keeps its own entry too');
  assert.equal(run('--phone', phone, '--made-by', other, '--email', email, '--out', out).status, 1, 'it never writes over a folder');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('test_lead_fixture.mjs: the owner\'s test page works');
