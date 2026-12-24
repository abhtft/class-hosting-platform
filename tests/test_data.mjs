// Export and import (installer/data.mjs) with a fake AWS CLI: a backup folder with everything a class made, an import that adds it to a target and
// repeats safely, the transfer variant that drops what only exists in the old account, secrets that never appear on a command line, and a dry run.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportData, importData, keepChatwootItem, transformForTransfer, writeItems } from '../installer/data.mjs';

const work = mkdtempSync(join(tmpdir(), 'data-'));
const repo = join(work, 'repo');
mkdirSync(repo);
writeFileSync(join(repo, 'VERSION'), '1.1.0\n');
const S = (v) => ({ S: v });
const TEACHER_SECRET = 'teacher-hash-and-secret-value';

const tokenItems = [
  { pk: S('tok#aaa'), slug: S('alice'), ai: { M: { enabled: { BOOL: true }, key: S('sk-or-student-key'), provider: S('openrouter') } },
    backend: { M: { enabled: { BOOL: true }, runs_limit: { N: '25' }, runs_period: S('month'), state: S('ready'), function_name: S('sd-alice'), env_names: { L: [S('A')] } } },
    domain: S('www.alice.example'), domain_state: S('active'), tenant_id: S('t-1'), domain_enabled: { BOOL: true } },
  { pk: S('slug#alice'), token: S('aaa') },
  { pk: S('tok#bbb'), slug: S('bob'), backend: { M: { state: S('failed'), function_name: S('sd-bob') } } },
  { pk: S('domain#www.alice.example'), token: S('aaa') },
  { pk: S('sbytes#alice'), count: { N: '1234' } },
];
const stored = [{ s: S('alice#notes'), id: S('n1'), n: { N: '10' } }];

function fakeAws({ outputs = {}, status = 'CREATE_COMPLETE', parameters = {}, unprocessedOnce = false, tokens = tokenItems, secure = null } = {}) {
  const calls = [];
  const writes = [];
  const putValues = [];
  let retried = false;
  const out = { PortalUrl: 'https://p.example/', BucketName: 'bkt', TokensTableName: 'TokTable', DistributionId: 'DIST', KeysParameterName: '/k', TeacherParameterName: '/t', StudentDataTableName: 'DataTable', ...outputs };
  const fn = (args) => {
    calls.push(args);
    const [svc, op] = args;
    const opt = (n) => args[args.indexOf(n) + 1];
    if (svc === 'sts') return JSON.stringify({ Account: '111122223333' });
    if (svc === 'cloudformation' && op === 'describe-stacks') {
      if (!status) throw new Error('does not exist');
      return JSON.stringify({ Stacks: [{ StackStatus: status, Outputs: Object.entries(out).filter(([, v]) => v).map(([OutputKey, OutputValue]) => ({ OutputKey, OutputValue })), Parameters: Object.entries(parameters).map(([ParameterKey, ParameterValue]) => ({ ParameterKey, ParameterValue })) }] });
    }
    if (svc === 'dynamodb' && op === 'scan') return JSON.stringify({ Items: opt('--table-name') === 'TokTable' ? tokens : stored });
    if (svc === 'dynamodb' && op === 'batch-write-item') {
      const body = JSON.parse(readFileSync(opt('--request-items').replace('file://', ''), 'utf8'));
      const [table, requests] = Object.entries(body)[0];
      if (unprocessedOnce && !retried) { retried = true; writes.push({ table, items: requests.slice(0, 1).map((r) => r.PutRequest.Item) }); return JSON.stringify({ UnprocessedItems: { [table]: requests.slice(1) } }); }
      writes.push({ table, items: requests.map((r) => r.PutRequest.Item) });
      return JSON.stringify({ UnprocessedItems: {} });
    }
    if (svc === 'ssm' && op === 'get-parameter' && opt('--name') === '/t-secure') { if (secure === null) throw new Error('An error occurred (ParameterNotFound)'); return `${secure}\n`; }
    if (svc === 'ssm' && op === 'get-parameter') return `${opt('--name') === '/t' ? TEACHER_SECRET : '{"alice":"key"}'}\n`;
    if (svc === 'ssm' && op === 'put-parameter') { putValues.push(JSON.parse(readFileSync(opt('--cli-input-json').replace('file://', ''), 'utf8'))); return ''; }
    if (svc === 's3' && op === 'sync') { if (args[2].startsWith('s3://')) { mkdirSync(args[3], { recursive: true }); writeFileSync(join(args[3], 'index.html'), '<h1>site</h1>'); } return ''; }
    if (svc === 'cloudfront' && op === 'create-invalidation') return '{}';
    throw new Error(`fake aws: unexpected ${args.join(' ')}`);
  };
  return { fn, calls, writes, putValues };
}
const context = (fake, extra = {}) => ({ repo, profile: 'p', stack: 'student-hosting', dryRun: false, would: [], now: () => '2026-01-01T00:00:00Z', sleep: async () => {}, aws: fake.fn, ...extra });

// ---------- transfer transform ----------
{
  const { items, domains } = transformForTransfer(tokenItems);
  assert.ok(!items.some((i) => i.pk.S.startsWith('domain#')), 'custom-domain locks are dropped');
  const alice = items.find((i) => i.pk.S === 'tok#aaa');
  assert.deepEqual(Object.keys(alice.backend.M).sort(), ['enabled', 'runs_limit', 'runs_period'], 'what the teacher chose stays; the old account\'s function and state go');
  assert.ok(!alice.domain && !alice.domain_state && !alice.tenant_id, 'the old tenant and domain state go');
  assert.equal(alice.domain_enabled.BOOL, true, 'the teacher\'s switch stays');
  assert.equal(alice.ai.M.key.S, 'sk-or-student-key', 'the student AI key stays (it belongs to the AI provider, not to the old AWS account)');
  assert.ok(!items.find((i) => i.pk.S === 'tok#bbb').backend, 'a backend with only platform state disappears entirely');
  assert.deepEqual(domains, [{ slug: 'alice', domain: 'www.alice.example', state: 'active' }]);
  assert.ok(tokenItems[0].backend.M.function_name, 'the input is not modified');
  console.log('  ok  transfer transform: old-account functions, tenants and domain locks dropped; teacher settings and AI keys kept; domains listed');
}

// ---------- export ----------
const backup = join(work, 'backup');
{
  const fake = fakeAws({ parameters: { RootDomain: 'apps.example.com', BackendEnabled: 'true', StorageEnabled: 'true', AiEnabled: 'false' } });
  const said = [];
  const result = exportData(context(fake), backup, { say: (t) => said.push(t) });
  assert.equal(result.ok, true);
  assert.deepEqual(result.counts, { tokens: 5, storedItems: 1 });
  for (const f of ['manifest.json', 'tokens.json', 'studentdata.json', 'ssm.json', 's3/sites/index.html', 's3/archive/index.html', 's3/userdata/index.html', 's3/knowledge/index.html']) assert.ok(existsSync(join(backup, f)), f);
  const manifest = JSON.parse(readFileSync(join(backup, 'manifest.json'), 'utf8'));
  assert.deepEqual([manifest.format, manifest.platformVersion, manifest.domain, manifest.features.sort()], [1, '1.1.0', 'apps.example.com', ['BackendEnabled', 'StorageEnabled']]);
  assert.equal(JSON.parse(readFileSync(join(backup, 'ssm.json'), 'utf8')).teacher, TEACHER_SECRET);
  assert.ok(!result.message.includes(TEACHER_SECRET) && !JSON.stringify(manifest).includes(TEACHER_SECRET), 'the secret is in its file only, never in messages or the manifest');
  assert.match(result.message, /keep it private/);
  assert.match(result.message, /class knowledge \(books and the class library\)/, 'the books are in the backup');
  assert.match(result.message, /Traces are not included/, 'traces are said to be left out');
  assert.ok(manifest.folders.includes('knowledge'));
  assert.ok(said.length >= 3, 'progress is reported');
  try { if (process.platform !== 'win32') assert.equal(statSync(backup).mode & 0o077, 0, 'the folder is private'); } catch (e) { throw e; }
  assert.throws(() => exportData(context(fakeAws()), backup), /not empty/, 'an old backup is never mixed with a new one');
  assert.throws(() => exportData(context(fakeAws({ status: null })), join(work, 'x')), /no stack/);
  console.log('  ok  export: tokens, stored data, files, teacher login and key map in a private folder; secrets stay in their file; a used folder is refused');
}

// ---------- books: a backup made where class knowledge was on tells a target without it how to switch it on ----------
{
  const kb = join(work, 'kb');
  exportData(context(fakeAws({ parameters: { BackendEnabled: 'true', KnowledgeEnabled: 'true' } })), kb);
  assert.ok(existsSync(join(kb, 's3', 'knowledge', 'index.html')), 'the books are copied');
  const without = importData(context(fakeAws({ tokens: [], parameters: { BackendEnabled: 'true' } })), kb);
  assert.match(without.message, /class knowledge \(books\), but it is not switched on/);
  assert.match(without.message, /plan --enable knowledge/);
  const withIt = importData(context(fakeAws({ tokens: [], parameters: { BackendEnabled: 'true', KnowledgeEnabled: 'true' } })), kb);
  assert.doesNotMatch(withIt.message, /not switched on/);
  console.log('  ok  books are exported and imported; a target without class knowledge is told how to switch it on');
}

// ---------- import: a faithful restore, repeatable, secrets off the command line ----------
{
  const many = Array.from({ length: 60 }, (_, i) => ({ pk: S(`tok#${i}`), slug: S(`s${i}`) }));
  const big = join(work, 'big');
  const src = fakeAws({ tokens: many });
  exportData(context(src), big);
  const fake = fakeAws({ unprocessedOnce: true, tokens: [] }); // a freshly installed platform: no students yet
  const result = importData(context(fake), big);
  const tokenWrites = fake.writes.filter((w) => w.table === 'TokTable');
  assert.equal(tokenWrites.reduce((n, w) => n + w.items.length, 0), 60 + 0, 'every item written exactly once (the unprocessed one was retried)');
  assert.ok(tokenWrites.every((w) => w.items.length <= 25), 'batches of at most 25');
  assert.ok(fake.writes.some((w) => w.table === 'DataTable'), 'stored student data is restored');
  assert.deepEqual(fake.putValues.map((v) => v.Name).sort(), ['/k', '/t']);
  assert.ok(fake.putValues.every((v) => v.Overwrite === true));
  assert.ok(!fake.calls.flat().join(' ').includes(TEACHER_SECRET), 'the teacher secret never appears on a command line');
  assert.ok(fake.calls.some((a) => a[1] === 'create-invalidation'), 'the CDN is refreshed');
  assert.ok(fake.calls.filter((a) => a[1] === 'sync').every((a) => !a.join(' ').includes('--delete')), 'import never deletes anything');
  assert.deepEqual(result.counts, { tokens: 60, storedItems: 1 });
  console.log('  ok  import: all 60 items written once in batches of 25 (unprocessed ones retried); no secret on a command line; nothing deleted');
}

// ---------- import: one platform, one class ----------
{
  const target = (tokens) => fakeAws({ tokens });
  const otherStudent = [{ pk: S('tok#zzz'), slug: S('carol') }];
  // the same backup again, into the platform it was restored to, is a safe repeat
  const repeat = target(tokenItems);
  assert.equal(importData(context(repeat), backup).ok, true, 'repeating the same backup is allowed');
  // a freshly installed and verified platform only holds the revoked throwaway student of `verify`
  const verified = target([{ pk: S('tok#vvv'), slug: S('zz-verify-4821'), revoked: { BOOL: true } }]);
  assert.equal(importData(context(verified), backup).ok, true, 'the throwaway student of verify does not count');
  // another class in the target: refused, nothing written, the reason and the way out are named
  const live = target(otherStudent);
  assert.throws(() => importData(context(live), backup), (e) => /already has 1 student that is not in this backup \(carol\)/.test(e.message) && /--merge/.test(e.hint) && /fresh/.test(e.hint));
  assert.equal(live.writes.length + live.putValues.length, 0, 'a refused import writes nothing');
  // the same site name for a different student: refused even with --merge
  const clash = target([{ pk: S('tok#new'), slug: S('alice') }]);
  assert.throws(() => importData(context(clash), backup, { merge: true }), /same site name.*alice/);
  assert.equal(clash.writes.length + clash.putValues.length, 0);
  // --merge adds the class and keeps the platform's own teacher login and key map
  const merged = target(otherStudent);
  const said = [];
  const result = importData(context(merged), backup, { merge: true, say: (m) => said.push(m) });
  assert.equal(result.ok, true);
  assert.ok(merged.writes.some((w) => w.table === 'TokTable'), 'the backup students are written');
  assert.equal(merged.putValues.length, 0, 'the teacher login and the key map of the existing platform are not replaced');
  assert.ok(said.some((m) => /Keeping the teacher login/.test(m)));
  // a transfer goes into a platform that was just installed for it and is not checked this way
  assert.equal(importData(context(target(otherStudent)), backup, { forTransfer: true }).ok, true);
  console.log('  ok  import is for a freshly installed platform: a repeat and a verified install pass; other students are refused; a name clash is refused even with --merge; --merge keeps the existing teacher login');
}

// ---------- import for a transfer, and its refusals ----------
{
  const fake = fakeAws();
  const result = importData(context(fake), backup, { forTransfer: true });
  const written = fake.writes.find((w) => w.table === 'TokTable').items;
  assert.ok(!written.some((i) => i.pk.S.startsWith('domain#')) && !written.find((i) => i.pk.S === 'tok#aaa').domain);
  assert.deepEqual(result.domains.map((d) => d.domain), ['www.alice.example']);
  assert.match(result.message, /1 student custom domain must be added again/);
  assert.throws(() => importData(context(fakeAws()), join(work, 'nothing')), /not a backup/);
  assert.throws(() => importData(context(fakeAws({ status: null })), backup), /no stack/);
  assert.throws(() => importData(context(fakeAws({ outputs: { StudentDataTableName: '' } })), backup), /class storage is not switched on/);
  const future = join(work, 'future');
  mkdirSync(future);
  writeFileSync(join(future, 'manifest.json'), JSON.stringify({ format: 99 }));
  assert.throws(() => importData(context(fakeAws()), future), /format 99/);
  console.log('  ok  transfer import drops old-account state and lists the domains; a missing, empty-target or newer-format backup is refused with the reason');
}

// ---------- the Chatwoot table, the leads table, the new folders and sign-in ----------
{
  const N = (v) => ({ N: String(v) });
  const now = Math.floor(Date.parse('2026-01-01T00:00:00Z') / 1000);
  const chatwoot = [
    { pk: S('tenant#shop') }, { pk: S('agent#shop#bot') }, { pk: S('usage#shop#2026-01'), ttl: N(now + 86400) },
    { pk: S('msg#bot#42'), ttl: N(now + 86400) }, // a per-message record: never moved
    { pk: S('tcache#old'), ttl: N(now - 10) }, // already expired: never moved
  ];
  const leads = [{ pk: S('lead#alice#1#x'), ttl: N(now + 3600) }, { pk: S('lead#alice#0#y'), ttl: N(now - 1) }];
  // the Chatwoot table has a stack output; the leads table is found as a stack resource (older stacks have no output for it)
  const withTables = ({ chatwootOn = true, leadsOn = true, ...rest } = {}) => {
    const fake = fakeAws({ ...rest, outputs: { ChatwootTableName: chatwootOn ? 'CwTable' : '', ...(rest.outputs ?? {}) } });
    const inner = fake.fn;
    fake.fn = (args) => {
      const opt = (n) => args[args.indexOf(n) + 1];
      if (args[0] === 'cloudformation' && args[1] === 'describe-stack-resource') {
        fake.calls.push(args);
        if (opt('--logical-resource-id') === 'LeadsTable' && leadsOn) return JSON.stringify({ StackResourceDetail: { PhysicalResourceId: 'LeadTable' } });
        throw new Error('Resource not found');
      }
      if (args[0] === 'dynamodb' && args[1] === 'scan' && opt('--table-name') === 'CwTable') { fake.calls.push(args); return JSON.stringify({ Items: chatwoot }); }
      if (args[0] === 'dynamodb' && args[1] === 'scan' && opt('--table-name') === 'LeadTable') { fake.calls.push(args); return JSON.stringify({ Items: leads }); }
      return inner(args);
    };
    return fake;
  };
  assert.equal(keepChatwootItem({ pk: S('agent#a') }, now), true);
  assert.equal(keepChatwootItem({ pk: S('msg#a#1') }, now), false);
  assert.equal(keepChatwootItem({ pk: S('chatrate#shop#abc') }, now), false); // Studio chat's counters stay behind
  assert.equal(keepChatwootItem({ pk: S('chatday#shop#2026-12-14') }, now), false);
  assert.equal(keepChatwootItem({ pk: S('site#shop') }, now), true); // which agent answers a site moves with the business
  const folder = join(work, 'with-tables');
  const result = exportData(context(withTables()), folder);
  assert.deepEqual(JSON.parse(readFileSync(join(folder, 'chatwoot.json'), 'utf8')).map((i) => i.pk.S), ['tenant#shop', 'agent#shop#bot', 'usage#shop#2026-01'], 'no msg# record and nothing expired');
  assert.equal(JSON.parse(readFileSync(join(folder, 'chatwoot.json'), 'utf8'))[2].ttl.N, String(now + 86400), 'the expiry is kept');
  assert.deepEqual(JSON.parse(readFileSync(join(folder, 'leads.json'), 'utf8')).map((i) => i.pk.S), ['lead#alice#1#x'], 'expired leads are left behind');
  assert.equal(result.counts.chatwootItems, 3);
  assert.equal(result.counts.leadsItems, 1);
  for (const f of ['s3/chatwoot-media/index.html', 's3/feedback/index.html', 's3/releases/index.html']) assert.ok(existsSync(join(folder, f)), f);
  // import: both tables written; a target with the switch off is refused before anything is written
  const target = withTables({ tokens: [] });
  const imported = importData(context(target), folder);
  assert.deepEqual(target.writes.filter((w) => w.table === 'CwTable').flatMap((w) => w.items).map((i) => i.pk.S), ['tenant#shop', 'agent#shop#bot', 'usage#shop#2026-01']);
  assert.equal(target.writes.filter((w) => w.table === 'LeadTable').flatMap((w) => w.items).length, 1);
  assert.equal(imported.counts.chatwootItems, 3);
  assert.ok(target.calls.some((a) => a[1] === 'sync' && a[3] === 's3://bkt/chatwoot-media') && target.calls.some((a) => a[1] === 'sync' && a[3] === 's3://bkt/feedback') && target.calls.some((a) => a[1] === 'sync' && a[3] === 's3://bkt/releases'), 'the new folders are restored');
  const off = withTables({ tokens: [], chatwootOn: false });
  assert.throws(() => importData(context(off), folder), (e) => /Chatwoot items, but that switch is off/.test(e.message) && /ChatwootEnabled/.test(e.hint));
  assert.equal(off.writes.length + off.putValues.length, 0, 'nothing is written when a table is missing');
  // a backup made before this change (no table files, no new folders) still imports
  assert.equal(importData(context(withTables({ tokens: [] })), backup).ok, true, 'an older backup still imports');
  // an export where both switches are off writes no table files
  const plain = join(work, 'no-tables');
  exportData(context(withTables({ chatwootOn: false, leadsOn: false })), plain);
  assert.ok(!existsSync(join(plain, 'chatwoot.json')) && !existsSync(join(plain, 'leads.json')));
  // sign-in: the shared pool and every app's client live in the old account's Cognito
  const auth = [
    { pk: S('authpool#platform'), pool_id: S('pool-1') },
    { pk: S('tok#ccc'), slug: S('carol'), auth: { M: { enabled: { BOOL: true }, client_id: S('c1') } } },
    { pk: S('tok#ddd'), slug: S('dan'), auth: { M: { enabled: { BOOL: false } } } },
  ];
  const moved = transformForTransfer(auth);
  assert.ok(!moved.items.some((i) => i.pk.S.startsWith('authpool#')), 'the old pool record is dropped');
  assert.ok(moved.items.every((i) => !i.auth), 'every app\'s old sign-in client is dropped');
  assert.deepEqual(moved.signin, ['carol'], 'apps that had sign-in on are listed for the report');
  console.log('  ok  Chatwoot and leads tables, Chatwoot media, feedback and kept versions: exported without per-message or expired items, imported, refused when the switch is off; older backups still import; sign-in pool and clients dropped on a transfer');
}

// ---------- a dry run changes nothing ----------
{
  const fake = fakeAws();
  const dry = join(work, 'dry-export');
  exportData(context(fake, { dryRun: true }), dry);
  assert.ok(!existsSync(dry), 'a dry export writes no folder');
  const target = fakeAws();
  importData(context(target, { dryRun: true }), backup);
  assert.equal(target.writes.length, 0, 'a dry import writes no items');
  assert.equal(target.putValues.length, 0);
  console.log('  ok  dry run: no folder, no writes');
}

// ---------- the encrypted teacher login (F-teacher-signin) ----------
{
  const login = JSON.stringify({ username: 'ani', salt: 's', hash: 'h', secret: 'x' });
  const encrypted = join(work, 'encrypted');
  const src = fakeAws({ outputs: { TeacherSecureParameterName: '/t-secure' }, secure: login });
  exportData(context(src), encrypted);
  assert.equal(JSON.parse(readFileSync(join(encrypted, 'ssm.json'), 'utf8')).teacherSecure, login, 'the encrypted login is in the backup');
  assert.ok(src.calls.some((a) => a.includes('/t-secure') && a.includes('--with-decryption')));
  const dst = fakeAws({ tokens: [], outputs: { TeacherSecureParameterName: '/t-secure' } });
  importData(context(dst), encrypted);
  const written = dst.putValues.find((v) => v.Name === '/t-secure');
  assert.deepEqual([written?.Value, written?.Type], [login, 'SecureString'], 'it goes back encrypted');
  assert.ok(!dst.putValues.some((v) => v.Name === '/t'), 'the plain parameter is not written');
  assert.ok(!dst.calls.flat().join(' ').includes(login), 'never on a command line');

  // a backup from before (plain login only) is encrypted on its way into a platform that has the encrypted parameter
  const plainLogin = JSON.stringify({ username: 'ani', salt: 's', hash: 'h2', secret: 'y' });
  const older = join(work, 'older');
  mkdirSync(older, { recursive: true });
  for (const f of ['manifest.json', 'tokens.json', 'studentdata.json']) writeFileSync(join(older, f), readFileSync(join(encrypted, f)));
  writeFileSync(join(older, 'ssm.json'), JSON.stringify({ keys: '{}', teacher: plainLogin }));
  const dst2 = fakeAws({ tokens: [], outputs: { TeacherSecureParameterName: '/t-secure' } });
  importData(context(dst2), older);
  assert.deepEqual(dst2.putValues.filter((v) => v.Name === '/t-secure').map((v) => [v.Value, v.Type]), [[plainLogin, 'SecureString']]);
  // and a platform without the encrypted parameter still gets the plain one, as before
  const dst3 = fakeAws({ tokens: [] });
  importData(context(dst3), older);
  assert.deepEqual(dst3.putValues.filter((v) => v.Name === '/t').map((v) => [v.Value, v.Type]), [[plainLogin, 'String']]);
  console.log('  ok  the encrypted teacher login is exported and imported encrypted; an older plain backup is encrypted on the way in');
}

try { rmSync(work, { recursive: true, force: true }); } catch { /* Windows may hold the folder a moment */ }
console.log('test_data.mjs: all passed');
