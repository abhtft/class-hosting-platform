// `node admin.mjs leads-import` (installer/leads-import.mjs, docs/LEADS.md): reads JSON and CSV files, a dry run unless --write is given, prints counts and
// never a name or a number, and sends the rows in a private file. A small stand-in for the aws command answers.
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importPlan, parseCsv, readRows, reportLines } from '../installer/leads-import.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PHONE = ['98', '7654', '3210'].join('');
const mail = ['riya', 'mail.test'].join('@');
const say = (m) => console.log(`  ok  ${m}`);

assert.deepEqual(parseCsv('\uFEFFName,Note\r\n"Rao, Riya","Said ""hi""\nand more"\r\n\r\nSam,\r\n'), [{ Name: 'Rao, Riya', Note: 'Said "hi"\nand more' }, { Name: 'Sam', Note: '' }]);
let rows = readRows('old.csv', `Submitted At,Full Name,Mobile,Course,Status\n2026-12-02,Sam,'+91${PHONE},Maths,Won\n2026-12-01,Riya,${PHONE},,odd\n`);
assert.equal(rows[0].date, '', 'a column with an unknown name is not guessed');
rows = readRows('old.csv', `submitted_at,Full Name,Mobile,Course,Status\n2026-12-02,Sam,'+91${PHONE},Maths,Won\n2026-12-01,Riya,${PHONE},,odd\n`);
assert.deepEqual(rows.map((r) => [r.name, r.phone, r.interest, r.status]), [['Riya', PHONE, '', 'new'], ['Sam', `+91${PHONE}`, 'Maths', 'won']], 'oldest first');
rows = readRows('forms.json', JSON.stringify({ items: [{ id: 'x', value: { created_at: 1790000000, fields: { name: 'Riya', reply: mail, message: 'Hi' } } }, { created_at: 1780000000, fields: { reply: PHONE } }] }), 'contacted');
assert.deepEqual(rows.map((r) => [r.email, r.phone, r.note, r.date, r.status]), [['', PHONE, '', '1780000000', 'contacted'], [mail, '', 'Hi', '1790000000', 'contacted']]);
assert.throws(() => readRows('x.json', `{"name": "Riya" ${PHONE}`), (e) => !e.message.includes('Riya') && !e.message.includes(PHONE), 'a broken file is not quoted');
assert.throws(() => readRows('x.json', '{"a":1}'));
say('JSON and CSV files, the saved entries of class_forms, and only column names it knows');

const answers = [{ ok: true, rows: [...Array(49).fill(['old', '']), ['new', 'p1']] }, { ok: true, rows: [['new', 'p1'], ['new', 'p2'], ['contact', '']] }];
let result = importPlan(Array(53).fill({}), () => answers.shift());
assert.deepEqual([result.counts.new, result.counts.merged, result.counts.old, result.counts.contact, result.sent], [2, 1, 49, 1, 53], 'one person in two parts counts once');
result = importPlan(Array(60).fill({}), (part) => (part.length === 50 ? { ok: true, rows: Array(50).fill(['repeat', 'p']) } : { ok: false, error: 'No.' }));
assert.match(reportLines(result, { site: 'asha', write: true }).at(-1), /Stopped after 50 of 60 rows\. No\. Running it again is safe/);
say('the counts are right across parts, and a stop says how far it came');

if (process.platform === 'win32') { console.log('  ok  the command itself is skipped on Windows (the stand-in for aws is a shell script)'); process.exit(0); }
const dir = mkdtempSync(join(tmpdir(), 'leads-import-test-'));
const bin = join(dir, 'bin');
mkdirSync(bin);
const log = join(dir, 'calls.log');
writeFileSync(join(bin, 'aws'), `#!/usr/bin/env node
const fs = require('fs');
const a = process.argv.slice(2);
if (a.includes('describe-stacks')) {
  const outputs = [{ OutputKey: 'KeysParameterName', OutputValue: '/k' }, ...(process.env.FAKE_MODE === 'old' ? [] : [{ OutputKey: 'LeadsFunctionName', OutputValue: 'leads-fn' }])];
  console.log(JSON.stringify({ Stacks: [{ Outputs: outputs }] }));
} else if (a[0] === 'lambda' && a[1] === 'invoke') {
  if (process.env.FAKE_MODE === 'down') { console.error('refused'); process.exit(255); }
  const file = a[a.indexOf('--payload') + 1].replace('file://', '');
  const ask = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args: a.join(' '), mode: (fs.statSync(file).mode & 0o777).toString(8), file, ask }) + '\\n');
  fs.writeFileSync(a.find((x) => x.endsWith('out.json')), JSON.stringify(ask.site === 'nobody' ? { ok: false, error: 'No project has that site name.' } : { ok: true, rows: ask.rows.map((r, i) => ['new', 'p' + i]) }));
} else console.log(JSON.stringify({ Parameter: { Value: '{}' } }));
`);
chmodSync(join(bin, 'aws'), 0o755);
const file = join(dir, 'old.json');
writeFileSync(file, JSON.stringify([{ date: '2026-12-01', name: 'Riya', phone: PHONE }, { date: '2026-12-02', name: 'Sam', email: mail }]));
const run = (args, mode = '') => {
  writeFileSync(log, '');
  const r = spawnSync(process.execPath, [join(root, 'admin.mjs'), 'leads-import', ...args], { encoding: 'utf8', cwd: root, env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, STACK_NAME: 's', FAKE_MODE: mode } });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, calls: readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
};
try {
  let r = run([file, '--site', 'asha']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Dry run for asha: 2 rows in the file\.[\s\S]*2 new leads[\s\S]*Nothing was kept\. Add --write/);
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].ask.write, false);
  assert.equal(r.calls[0].mode, '600');
  assert.ok(!r.calls[0].args.includes(PHONE) && !r.calls[0].args.includes('Riya'), 'no person in a command line');
  assert.throws(() => readFileSync(r.calls[0].file), 'the private file is gone afterwards');
  for (const secret of ['Riya', 'Sam', PHONE, mail]) assert.ok(!r.out.includes(secret), 'only counts are printed');
  r = run(['--write', '--site', 'asha', '--status', 'contacted', file]);
  assert.ok(r.code === 0 && r.calls[0].ask.write === true && r.calls[0].ask.rows.every((x) => x.status === 'contacted'), r.out);
  for (const args of [[file], ['--site', 'asha'], [file, '--site', 'Bad Name'], [file, '--site', 'asha', '--status', 'x'], [file, '--site', 'asha', '--wrte']]) {
    r = run(args);
    assert.ok(r.code === 1 && r.out.includes('Usage:') && !r.calls.length, r.out);
  }
  assert.ok(run([file, '--site', 'nobody']).out.includes('No project has that site name.'));
  r = run([file, '--site', 'asha', '--write'], 'down');
  assert.ok(r.code === 1 && r.out.includes('Stopped after 0 of 2 rows') && !r.out.includes('Riya'), r.out);
  assert.ok(run([file, '--site', 'asha'], 'old').out.includes('no LeadsFunctionName output'));
  assert.ok(run([join(dir, 'missing.json'), '--site', 'asha']).out.includes('ENOENT'));
  say('the command: a dry run without --write, a private file, only counts printed, plain words when something is missing');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('test_leads_import.mjs: the import command passes');
