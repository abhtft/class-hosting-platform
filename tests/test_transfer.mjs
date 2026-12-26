// Moving a class to another AWS account (installer/transfer.mjs) with two fake accounts: the DNS file, the refusals (same account, wrong account numbers,
// a used target), the steps in order (install the target, copy the data, check it, write the file), resuming after the certificate's DNS record, the
// final attach of the domain, and that the old account is never changed.
import { localSigner } from '../starter/publish-files.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addressPairs, buildDnsRows, carriedParameters, CSV_COLUMNS, dnsCsv, followUps, saveBackendEnv, todoLines, transfer } from '../installer/transfer.mjs';
import { sampleHtml } from '../installer/verify.mjs';

const work = mkdtempSync(join(tmpdir(), 'transfer-'));
const repo = join(work, 'repo');
mkdirSync(repo);
writeFileSync(join(repo, 'template.yaml'), 'Resources: {}\n');
writeFileSync(join(repo, 'VERSION'), '1.1.0\n');
const S = (v) => ({ S: v });

// ---------- the DNS file ----------
{
  const source = { outputs: { PortalDistributionDomain: 'old-portal.cloudfront.net', DistributionDomain: 'old-sites.cloudfront.net', PortalUrl: 'https://old/' }, parameters: { RoutingEndpoint: 'old-routing.cloudfront.net' } };
  const target = { outputs: { PortalDistributionDomain: 'new-portal.cloudfront.net', DistributionDomain: 'new-sites.cloudfront.net', PortalUrl: 'https://new/' }, parameters: {} };
  const rows = buildDnsRows({ domain: 'apps.example.com', source, target, certificateRecord: { type: 'CNAME', name: '_abc.apps.example.com.', value: '_xyz.acm.aws.' }, domains: [{ slug: 'alice', domain: 'www.alice.example', state: 'active' }] });
  assert.deepEqual(rows.map((r) => r.who), ['teacher', 'teacher', 'teacher', 'student alice']);
  assert.deepEqual(rows.map((r) => r.name), ['_abc.apps.example.com.', 'deploy.apps.example.com', '*.apps.example.com', 'www.alice.example']);
  assert.match(rows[0].note, /^Step 1/);
  assert.equal(rows[1].old_value, 'old-portal.cloudfront.net');
  assert.equal(rows[1].new_value, 'new-portal.cloudfront.net');
  assert.equal(rows[2].new_value, 'new-sites.cloudfront.net');
  assert.equal(rows[3].new_value, '', 'a student custom domain has no automatic new value in this release');
  assert.match(rows[3].note, /not moved automatically/);
  const none = buildDnsRows({ domain: '', source, target });
  assert.equal(none.length, 1);
  assert.match(none[0].note, /no DNS to change/);
  const csv = dnsCsv([{ who: 'teacher', name: 'a,b', type: 'CNAME', old_value: 'x', new_value: 'say "hi"', note: 'two\nlines' }]);
  assert.ok(csv.startsWith('﻿who,name,type,old_value,new_value,note\r\n'));
  assert.ok(csv.includes('"a,b"') && csv.includes('"say ""hi"""') && csv.includes('"two\nlines"'), 'commas, quotes and line breaks are quoted');
  assert.equal(csv.split('\r\n')[0].replace('﻿', '').split(',').length, CSV_COLUMNS.length);
  console.log('  ok  the DNS file: certificate record first, then the portal and wildcard switch, one row per student domain, spreadsheet-safe CSV');
}

// ---------- the move never rewrites addresses on the class's own domain, and the template can hold the wildcard back ----------
{
  assert.deepEqual(addressPairs({ PortalUrl: 'https://deploy.apps.example.com/', Api: 'https://old.example/' }, { PortalUrl: 'https://d1.cloudfront.net/', Api: 'https://new.example/' }, 'apps.example.com'), [['https://old.example', 'https://new.example']]);
  const template = readFileSync(new URL('../template.yaml', import.meta.url), 'utf8');
  assert.ok(/Aliases: !If\r?\n\s+- UseSiteAlias\r?\n\s+- \[!Sub '\*\.\$\{RootDomain\}'\]/.test(template), 'the wildcard follows SiteAlias');
  console.log('  ok  addresses on the class domain are left as they are; the wildcard can be held back');
}

// ---------- two fake accounts ----------
function account(id, { stack = null, parameters = {}, tokens = [], stored = [], portal = '', siteDomain = '', portalDomain = '' } = {}) {
  const calls = [];
  const log = [];
  const w = { moved: [], refuseMove: false, id, stack, parameters, tokens, stored, buckets: new Set(), certs: [], deployed: Boolean(stack), written: [], ssm: { '/k': '{"alice":"k"}', '/t': 'teacher-secret' }, ssmTypes: {}, secrets: {} };
  const outputs = () => ({ PortalUrl: w.parameters.PortalAlias === 'true' ? `https://deploy.${w.parameters.RootDomain}/` : portal, PortalDistributionDomain: portalDomain, DistributionDomain: siteDomain, BucketName: `bucket-${id}`,
    TokensTableName: `tokens-${id}`, ...(w.parameters.StorageEnabled === 'true' ? { StudentDataTableName: `data-${id}` } : {}), DistributionId: `DIST${id}`, KeysParameterName: '/k', TeacherParameterName: '/t' });
  const fn = (args) => {
    calls.push(args);
    const [svc, op] = args;
    const opt = (n) => args[args.indexOf(n) + 1];
    if (svc === 'sts') return JSON.stringify({ Account: id, Arn: `arn:aws:iam::${id}:user/t` });
    if (svc === 'cloudfront' && op === 'list-distributions') return '{}';
    if (svc === 'cloudformation' && op === 'list-stack-resources') return JSON.stringify({ StackResourceSummaries: ['Distribution', 'PortalDistribution'].map((l) => ({ LogicalResourceId: l, PhysicalResourceId: `${l}-${id}` })) });
    if (svc === 'cloudfront' && op === 'get-distribution') return JSON.stringify({ ETag: 'E1', Distribution: { DomainName: 'x.cloudfront.net', DistributionConfig: { Aliases: { Items: w.moved.filter((m) => m.id === opt('--id')).map((m) => m.domain) } } } });
    if (svc === 'cloudfront' && op === 'update-domain-association') {
      if (w.refuseMove) throw new Error('An error occurred (InvalidArgument): Invalid or missing alias DNS TXT records');
      w.moved.push({ domain: opt('--domain'), id: opt('--target-resource').replace('DistributionId=', ''), parametersThen: { ...w.parameters } });
      return '{}';
    }
    if (svc === 'cloudfront' && op === 'wait') return '';
    if (svc === 'cloudformation' && op === 'describe-stacks') {
      if (!w.stack) throw new Error('does not exist');
      return JSON.stringify({ Stacks: [{ StackStatus: w.stack, Outputs: Object.entries(outputs()).map(([OutputKey, OutputValue]) => ({ OutputKey, OutputValue })), Parameters: Object.entries(w.parameters).map(([ParameterKey, ParameterValue]) => ({ ParameterKey, ParameterValue })) }] });
    }
    if (svc === 's3api' && op === 'head-bucket') { if (!w.buckets.has(opt('--bucket'))) throw new Error('404'); return ''; }
    if (svc === 's3api' && op === 'create-bucket') { w.buckets.add(opt('--bucket')); return ''; }
    if (svc === 's3api') return '';
    if (svc === 'cloudformation' && op === 'package') return '';
    if (svc === 'cloudformation' && op === 'deploy') {
      w.stack = 'CREATE_COMPLETE';
      w.parameters = Object.fromEntries(args.slice(args.indexOf('--parameter-overrides') + 1).filter((a) => a.includes('=') && !a.startsWith('--')).map((a) => a.split(/=(.*)/s).slice(0, 2)));
      return '';
    }
    if (svc === 'acm' && op === 'list-certificates') return JSON.stringify({ CertificateSummaryList: w.certs.map((c) => ({ DomainName: c.name, CertificateArn: c.arn })) });
    if (svc === 'acm' && op === 'request-certificate') { w.certs.push({ name: opt('--domain-name'), arn: 'arn:cert', status: 'PENDING_VALIDATION' }); return JSON.stringify({ CertificateArn: 'arn:cert' }); }
    if (svc === 'acm' && op === 'describe-certificate') return JSON.stringify({ Certificate: { Status: w.certs[0].status, DomainValidationOptions: [{ ResourceRecord: { Type: 'CNAME', Name: '_v.apps.example.com.', Value: '_w.acm.aws.' } }] } });
    if (svc === 'dynamodb' && op === 'scan') return JSON.stringify({ Items: opt('--table-name').startsWith('tokens') ? w.tokens : w.stored });
    if (svc === 'dynamodb' && op === 'batch-write-item') { const body = JSON.parse(readFileSync(opt('--request-items').replace('file://', ''), 'utf8')); const [table, reqs] = Object.entries(body)[0]; w.written.push({ table, items: reqs.map((r) => r.PutRequest.Item) }); return '{"UnprocessedItems":{}}'; }
    if (svc === 'ssm' && op === 'get-parameter') {
      if (!(opt('--name') in w.ssm)) throw new Error('ParameterNotFound');
      const value = w.ssm[opt('--name')];
      if (args.includes('--query')) return opt('--output') === 'json' ? JSON.stringify(value) : `${value}\n`;
      return JSON.stringify({ Parameter: { Name: opt('--name'), Type: 'String' } });
    }
    if (svc === 'secretsmanager' && op === 'list-secrets') { const prefix = opt('--filters').split('Values=')[1]; return JSON.stringify({ SecretList: Object.keys(w.secrets).filter((n) => n.startsWith(prefix)).map((Name) => ({ Name })) }); }
    if (svc === 'secretsmanager' && op === 'describe-secret') { if (!(opt('--secret-id') in w.secrets)) throw new Error('ResourceNotFoundException'); return JSON.stringify({ Name: opt('--secret-id') }); }
    if (svc === 'secretsmanager' && op === 'get-secret-value') return JSON.stringify(w.secrets[opt('--secret-id')]);
    if (svc === 'secretsmanager' && op === 'create-secret') { w.secrets[opt('--name')] = readFileSync(opt('--secret-string').replace('file://', ''), 'utf8'); return '{}'; }
    if (svc === 'ssm' && op === 'put-parameter') { const b = JSON.parse(readFileSync(opt('--cli-input-json').replace('file://', ''), 'utf8')); if (b.Name in w.ssm && !b.Overwrite) throw new Error('ParameterAlreadyExists'); w.ssm[b.Name] = b.Value; w.ssmTypes[b.Name] = b.Type; return ''; }
    if (svc === 's3' && op === 'sync') { if (args[2].startsWith('s3://')) { mkdirSync(args[3], { recursive: true }); writeFileSync(join(args[3], 'index.html'), 'x'); } return ''; }
    if (svc === 'cloudfront' && op === 'create-invalidation') return '{}';
    if (svc === 'lambda' && op === 'get-function-configuration') { const env = w.lambdaEnv?.[opt('--function-name')]; if (!env) throw new Error('ResourceNotFoundException'); return JSON.stringify(env); }
    throw new Error(`fake aws (${id}): unexpected ${args.join(' ')}`);
  };
  return { fn, calls, w, log };
}
const kitSigner = localSigner(); // the fake portal publishes a kit signed by its own key, like a real one
const KIT = Buffer.from(JSON.stringify({ v: 1 }));
const shared = { slug: '' }; // the throwaway student's name, so the sample site address contains it like a real one
function portalFetch(url) {
  return async (u, init = {}) => {
    const path = u.replace(url, '');
    const method = init.method ?? 'GET';
    const auth = init.headers?.authorization;
    const reply = (status, body, text) => ({ status, json: async () => body, text: async () => text ?? '', arrayBuffer: async () => Buffer.from(text ?? JSON.stringify(body ?? {})) });
    if (path === '/kit-version.json.sig') return reply(200, null, kitSigner.sign(KIT));
    if (path === '/signing-key.pub') return reply(200, null, kitSigner.publicKeyPem);
    // the class's domain still points at the old platform until the DNS switch; the new sites distribution serves sites by path
    if (u.startsWith('https://new-sites.cloudfront.net/zz-verify')) return reply(200, null, sampleHtml());
    if (u.startsWith('https://new-sites.cloudfront.net/') || /^https:\/\/zz-[^/]*\.apps\.example\.com/.test(u)) return reply(404, null, 'no');
    if (u.startsWith('https://zz-verify')) return reply(200, null, sampleHtml());
    if (u.startsWith('https://zz-')) return reply(404, null, 'no');
    if (path === '' || path === '/') return reply(200, null, 'x');
    if (path === '/mcp-version.json') return reply(200, { v: 1 });
    if (path === '/kit-version.json') return reply(200, { v: 1 }, KIT.toString());
    if (path === '/api/admin/tokens' && method === 'GET') return reply(auth ? 200 : 401, {});
    if (path === '/api/student/me') return auth === 'Bearer ST' ? reply(200, { token: { backend: { available: true }, storage: { available: true } } }) : reply(401, {});
    if (path === '/api/teacher/login') return JSON.parse(init.body).password === 'pw' ? reply(200, { session: 'T' }) : reply(401, {});
    if (path === '/api/admin/tokens' && method === 'POST') { shared.slug = JSON.parse(init.body).slug; return reply(201, { token: 'mds_x', item: { id: 'i1' } }); }
    if (path === '/api/student/login') return reply(200, { session: 'ST' });
    if (path.endsWith('/revoke')) return reply(200, {});
    return reply(404, {});
  };
}
const tokenItems = [
  { pk: S('tok#aaa'), slug: S('alice'), backend: { M: { enabled: { BOOL: true }, state: S('ready'), function_name: S('sd-alice') } }, domain: S('www.alice.example'), domain_state: S('active') },
  { pk: S('slug#alice'), token: S('aaa') }];
const sourceParams = { RootDomain: 'apps.example.com', CertificateArn: 'arn:old-cert', PortalAlias: 'true', BackendEnabled: 'true', StorageEnabled: 'true', AiEnabled: 'false', AiGeminiEnabled: 'false', RoutingEndpoint: 'old-routing.cloudfront.net' };
const make = (srcExtra = {}) => ({
  src: account('111111111111', { stack: 'UPDATE_COMPLETE', parameters: sourceParams, tokens: tokenItems, stored: [{ s: S('alice#n'), id: S('1') }], portal: 'https://old-portal.cloudfront.net/', siteDomain: 'old-sites.cloudfront.net', portalDomain: 'old-portal.cloudfront.net', ...srcExtra }),
  dst: account('222222222222', { portal: 'https://new-portal.cloudfront.net/', siteDomain: 'new-sites.cloudfront.net', portalDomain: 'new-portal.cloudfront.net' }),
});
const ctxFor = (acct, extra = {}) => ({ repo, profile: acct.w.id, stack: 'student-hosting', dryRun: false, would: [], now: () => '2026-01-01T00:00:00Z', sleep: async () => {}, aws: acct.fn,
  node: () => '', fetch: portalFetch('https://new-portal.cloudfront.net'), publish: () => `https://${shared.slug}.example/`, ...extra });
const confirmBoth = { source: '111111111111', target: '222222222222' };
const stateDir = () => join(work, `state-${Math.random().toString(36).slice(2, 7)}`);

// ---------- refusals before anything changes ----------
{
  const { src, dst } = make();
  const base = { source: ctxFor(src), target: ctxFor(dst), stateFolder: stateDir() };
  await assert.rejects(() => transfer({ ...base, confirm: { source: '111111111111', target: '999999999999' } }), /do not match the two accounts/);
  await assert.rejects(() => transfer({ ...base, confirm: { source: '1', target: '2' } }), /do not match/);
  await assert.rejects(() => transfer({ source: ctxFor(src), target: ctxFor(src), confirm: { source: '111111111111', target: '111111111111' }, stateFolder: stateDir() }), /same AWS account/);
  const empty = account('333333333333');
  await assert.rejects(() => transfer({ source: ctxFor(empty), target: ctxFor(dst), confirm: { source: '333333333333', target: '222222222222' }, stateFolder: stateDir() }), /no working platform/);
  assert.equal(dst.w.stack, null, 'nothing was created in the target by a refused transfer');
  assert.equal(src.calls.filter((a) => /^(put|delete|create|update|batch)/.test(a[1])).length, 0, 'and the source was never written to');
  console.log('  ok  wrong account numbers, the same account, or a source with no platform: refused before anything changes');
}

// ---------- the whole move: a domain install needs the certificate record first, then continues ----------
{
  const { src, dst } = make();
  const folder = stateDir();
  const said = [];
  const published = [];
  const node = (_exe, args) => { published.push(args.slice(1).join(' ')); return ''; };
  const run = (extra = {}) => transfer({ source: ctxFor(src), target: ctxFor(dst, { node, publish: () => `https://${shared.slug}.apps.example.com/` }), confirm: confirmBoth, login: { username: 'teacher', password: 'pw' }, csvPath: join(work, 'dns.csv'), say: (t) => said.push(t), stateFolder: folder, ...extra });
  const first = await run();
  assert.equal(first.needs, 'certificate');
  assert.equal(first.rows[0].name, '_v.apps.example.com.', 'the certificate record is the first row');
  assert.equal(dst.w.written.length, 0, 'no data is copied before the target exists');
  dst.w.certs[0].status = 'ISSUED'; // the teacher added the record and AWS issued the certificate
  const second = await run();
  assert.ok(second.ok, JSON.stringify(second));
  assert.deepEqual(second.steps, ['target installed', 'data copied', 'target verified'], JSON.stringify(second.verified?.checks?.filter((c) => !c.ok)));
  assert.equal(second.verified.ok, true, JSON.stringify(second.verified.checks.filter((c) => !c.ok)));
  assert.equal(dst.w.parameters.PortalAlias, 'false', 'the domain is not attached to the new platform before the DNS switch');
  assert.equal(dst.w.parameters.SiteAlias, 'false', 'the wildcard is not asked for while the old account holds it');
  assert.ok(published.includes('portal-publish'), 'the pages and the kit are on the new platform before it is checked');
  assert.equal(dst.w.moved.length, 0, 'no name is moved before --finish');
  assert.equal(dst.w.parameters.StorageEnabled, 'true', 'the same features are switched on in the target');
  const tokens = dst.w.written.find((x) => x.table.startsWith('tokens')).items;
  assert.equal(tokens.length, 2);
  assert.ok(!tokens.find((i) => i.pk.S === 'tok#aaa').domain, 'the old account\'s custom-domain state was dropped');
  assert.ok(dst.w.written.some((x) => x.table.startsWith('data')), 'stored student data was copied');
  assert.equal(dst.w.ssm['/t'], 'teacher-secret', 'the teacher login was copied');
  const csv = readFileSync(join(work, 'dns.csv'), 'utf8');
  assert.ok(csv.includes('deploy.apps.example.com,CNAME,old-portal.cloudfront.net,new-portal.cloudfront.net') && csv.includes('www.alice.example'));
  assert.ok(src.calls.every((a) => !/^(put|delete|create|update|batch|execute|request)/.test(a[1])), 'the source account was only read');
  assert.match(second.message, /The old account is untouched/);
  console.log('  ok  full move: certificate record first, resumes, target installed with the same features, data copied, target checked, DNS file written, source only read');

  // a move CloudFront refuses (the DNS record is not there yet) stops before the stack is touched, and can be run again
  dst.w.refuseMove = true;
  await assert.rejects(() => run({ finish: true }), (e) => /did not move deploy\.apps\.example\.com/.test(e.message) && /_deploy\.apps\.example\.com/.test(e.hint));
  assert.equal(dst.w.parameters.SiteAlias, 'false');
  dst.w.refuseMove = false;

  // after the DNS switch: the new platform takes over the domain
  const third = await run({ finish: true });
  assert.ok(third.steps.includes('domain attached to the new platform'));
  assert.equal(dst.w.parameters.PortalAlias, 'true');
  assert.equal(dst.w.parameters.SiteAlias, 'true');
  assert.deepEqual(dst.w.moved.map((m) => [m.domain, m.id]), [['deploy.apps.example.com', 'PortalDistribution-222222222222'], ['*.apps.example.com', 'Distribution-222222222222']]);
  assert.ok(dst.w.moved.every((m) => m.parametersThen.SiteAlias === 'false'), 'the names are moved before the stack update that records them');
  assert.ok(src.calls.every((a) => a[1] !== 'update-domain-association'), 'only the new account is asked');
  console.log('  ok  after the DNS switch the final run attaches the domain to the new platform');
}

// ---------- preview addresses use the same wildcard certificate: carried with a domain, off without one ----------
{
  const { src, dst } = make();
  src.w.parameters = { ...sourceParams, RootDomain: '', CertificateArn: '', PortalAlias: 'false', PreviewEnabled: 'true' };
  const result = await transfer({ source: ctxFor(src), target: ctxFor(dst), confirm: confirmBoth, login: { username: 'teacher', password: 'pw' }, stateFolder: stateDir() });
  assert.equal(dst.w.parameters.PreviewEnabled, 'false');
  assert.ok(!result.todo.some((line) => /Preview addresses are off/.test(line)), result.todo.join('\n'));
  console.log('  ok  preview addresses stay off when there is no domain');
}

{
  const { src, dst } = make();
  src.w.parameters = { ...sourceParams, PreviewEnabled: 'true' };
  dst.w.certs = [{ name: '*.apps.example.com', arn: 'arn:cert-new', status: 'ISSUED' }];
  const result = await transfer({ source: ctxFor(src), target: ctxFor(dst), confirm: confirmBoth, login: { username: 'teacher', password: 'pw' }, stateFolder: stateDir() });
  assert.equal(dst.w.parameters.PreviewEnabled, 'true');
  assert.ok(!result.todo.some((line) => /Preview addresses are off/.test(line)), result.todo.join('\n'));
  console.log('  ok  preview addresses carry across when the platform has a domain');
}

// ---------- no domain: nothing to switch ----------
{
  const { src, dst } = make();
  src.w.parameters = { ...sourceParams, RootDomain: '', CertificateArn: '', PortalAlias: 'false' };
  const result = await transfer({ source: ctxFor(src), target: ctxFor(dst), confirm: confirmBoth, login: { username: 'teacher', password: 'pw' }, csvPath: join(work, 'nodns.csv'), stateFolder: stateDir() });
  assert.deepEqual(result.steps, ['target installed', 'data copied', 'target verified'], JSON.stringify(result.verified?.checks?.filter((c) => !c.ok)));
  assert.match(readFileSync(join(work, 'nodns.csv'), 'utf8'), /no DNS to change/);
  console.log('  ok  without a domain the file says there is no DNS to change');
}

// ---------- the old platform's settings go with it ----------
{
  const known = new Set(['ChatwootEnabled', 'ChatwootBaseUrl', 'WorkerInstanceType', 'BackendInflightGlobal', 'AlertEmailParameter', 'KeysParameterName', 'BackendEnabled']);
  const picked = carriedParameters({ ChatwootEnabled: 'true', ChatwootBaseUrl: 'https://chat.example', WorkerInstanceType: 't3.small', BackendInflightGlobal: '9', AlertEmailParameter: '/old/alert',
    KeysParameterName: '/student-deploy/keys', BackendEnabled: 'true', RootDomain: 'apps.example.com', CertificateArn: 'arn:old', GoneParameter: 'x' }, known);
  assert.deepEqual(picked.carry, { ChatwootEnabled: 'true', ChatwootBaseUrl: 'https://chat.example', WorkerInstanceType: 't3.small' }, 'settings are copied; capacity, alert address, names, switches, domain and certificate are not');
  assert.deepEqual(picked.skipped, ['GoneParameter'], 'a setting the new template does not have is skipped and named');

  // end to end: the target's first deploy carries them, and they are not kept for later updates
  const repo2 = join(work, 'repo2');
  mkdirSync(repo2);
  writeFileSync(join(repo2, 'VERSION'), '1.1.0\n');
  writeFileSync(join(repo2, 'template.yaml'), ['Transform: AWS::Serverless-2016-10-31', 'Parameters:', ...[...known, 'RootDomain', 'StorageEnabled', 'AiEnabled'].map((n) => `  ${n}:\n    Type: String`), 'Rules:', '  Nothing:', '    Assertions: []', 'Resources: {}', ''].join('\n'));
  const { src, dst } = make();
  src.w.parameters = { ...sourceParams, RootDomain: '', CertificateArn: '', PortalAlias: 'false', ChatwootEnabled: 'true', ChatwootBaseUrl: 'https://chat.example', BackendInflightGlobal: '9', AlertEmailParameter: '/old/alert', GoneParameter: 'x' };
  const folder = stateDir();
  const result = await transfer({ source: ctxFor(src, { repo: repo2 }), target: ctxFor(dst, { repo: repo2 }), confirm: confirmBoth, login: { username: 'teacher', password: 'pw' }, stateFolder: folder });
  assert.equal(dst.w.parameters.ChatwootEnabled, 'true', 'the Chatwoot adapter is switched on in the target too');
  assert.equal(dst.w.parameters.ChatwootBaseUrl, 'https://chat.example');
  assert.notEqual(dst.w.parameters.BackendInflightGlobal, '9', 'capacity is worked out again for the new account');
  assert.equal(dst.w.parameters.AlertEmailParameter, undefined, 'the old alert address is not carried');
  assert.ok(!('GoneParameter' in dst.w.parameters));
  assert.deepEqual(result.skippedSettings, ['GoneParameter'], 'skipped settings are reported');
  const kept = readdirSync(join(folder, 'target-install'), { recursive: true }).map((f) => { try { return readFileSync(join(folder, 'target-install', String(f)), 'utf8'); } catch { return ''; } }).join('\n');
  assert.ok(!kept.includes('chat.example'), 'the carried settings are not saved in the install state, so an update never puts them back');
  console.log('  ok  the old platform\'s settings are copied to the new one (Chatwoot included); capacity, alert address, names and certificate are not; a setting the new template lacks is skipped and named; nothing carried is kept for later updates');
}

// ---------- secrets go account to account, never through a file, a command line or the report ----------
{
  const SECRETS = ['CW-SECRET-1', 'OR-SECRET-2', 'GOOGLE-SECRET-3', 'GH-SECRET-4', 'OLD-KEPT-5'];
  const { src, dst } = make();
  src.w.parameters = { ...sourceParams, RootDomain: '', CertificateArn: '', PortalAlias: 'false' }; // an older stack: no name parameters, so the first platform's names
  src.w.secrets = { 'chatwoot/shop-bot': '{"api_token":"CW-SECRET-1"}', 'chatwoot/cafe': '{"api_token":"x"}', openrouter: '{"OPENROUTER_MANAGEMENT_KEY":"OR-SECRET-2"}', 'other/thing': 'nope' };
  Object.assign(src.w.ssm, { '/student-deploy/auth-google': 'GOOGLE-SECRET-3', '/student-deploy/github-app': 'GH-SECRET-4' });
  dst.w.secrets = { 'chatwoot-rehearsal/cafe': 'OLD-KEPT-5' }; // already in the new account: left as it is
  const folder = stateDir();
  const csvPath = join(work, 'secrets.csv');
  const said = [];
  const result = await transfer({ source: ctxFor(src), target: ctxFor(dst, { stack: 'student-hosting-rehearsal' }), confirm: confirmBoth, login: { username: 'teacher', password: 'pw' }, stateFolder: folder, csvPath, say: (t) => said.push(t) });
  assert.equal(dst.w.secrets['chatwoot-rehearsal/shop-bot'], '{"api_token":"CW-SECRET-1"}', 'a Chatwoot agent\'s connection is copied under the new stack\'s prefix');
  assert.equal(dst.w.secrets['openrouter-rehearsal'], '{"OPENROUTER_MANAGEMENT_KEY":"OR-SECRET-2"}', 'the AI keys are copied to the new stack\'s AI secret');
  assert.equal(dst.w.secrets['chatwoot-rehearsal/cafe'], 'OLD-KEPT-5', 'an existing secret is not overwritten');
  assert.ok(!Object.keys(dst.w.secrets).some((n) => n.includes('other')), 'only the platform\'s own secrets are copied');
  assert.equal(dst.w.ssm['/student-deploy-rehearsal/auth-google'], 'GOOGLE-SECRET-3');
  assert.equal(dst.w.ssmTypes['/student-deploy-rehearsal/auth-google'], 'SecureString');
  assert.equal(dst.w.ssm['/student-deploy-rehearsal/github-app'], 'GH-SECRET-4');
  const report = JSON.parse(readFileSync(join(folder, 'transfer.json'), 'utf8')).secrets;
  assert.deepEqual(report.copied.sort(), ['/student-deploy-rehearsal/auth-google', '/student-deploy-rehearsal/github-app', 'chatwoot-rehearsal/shop-bot', 'openrouter-rehearsal']);
  assert.deepEqual(report.kept, ['chatwoot-rehearsal/cafe'], 'the one left as it is is named');
  const everything = [JSON.stringify(result), readFileSync(join(folder, 'transfer.json'), 'utf8'), readFileSync(csvPath, 'utf8'), said.join('\n'), ...[...src.calls, ...dst.calls].map((a) => a.join(' '))].join('\n');
  for (const secret of SECRETS) assert.ok(!everything.includes(secret), `${secret} never appears on a command line, in the state, the report, the messages or the DNS file`);
  assert.ok(src.calls.every((a) => !/^(put|delete|create|update|batch|execute|request)/.test(a[1])), 'the source account was only read');
  console.log('  ok  secrets: Chatwoot connections, AI keys, Google client and GitHub App copied under the new stack\'s names, an existing one left as it is and named; no value on a command line, in the state, the report or the DNS file; the old account only read');
}

// ---------- a student backend's own settings wait in the new account for its first publish there ----------
{
  assert.deepEqual(addressPairs({ PortalUrl: 'https://old.example/x', BucketName: 'b', Same: 'https://same/' }, { PortalUrl: 'https://new.example/', Same: 'https://same/' }), [['https://old.example', 'https://new.example']]);
  const { src, dst } = make();
  src.w.parameters = { ...sourceParams, RootDomain: '', CertificateArn: '', PortalAlias: 'false' };
  src.w.lambdaEnv = { 'sd-alice': { GREETING: 'BACKEND-SECRET-6', CALLBACK: 'https://old-portal.cloudfront.net/api/x', OPENAI_API_KEY: 'PLATFORM-KEY-7', AWS_LAMBDA_X: 'y' } };
  const folder = stateDir();
  const said = [];
  const result = await transfer({ source: ctxFor(src), target: ctxFor(dst, { stack: 'student-hosting-rehearsal' }), confirm: confirmBoth, login: { username: 'teacher', password: 'pw' }, stateFolder: folder, say: (t) => said.push(t) });
  const param = '/student-deploy-rehearsal/backend-env/alice';
  assert.equal(dst.w.ssmTypes[param], 'SecureString');
  assert.deepEqual(JSON.parse(dst.w.ssm[param]), { GREETING: 'BACKEND-SECRET-6', CALLBACK: 'https://new-portal.cloudfront.net/api/x' }, 'what the student set, with the old portal address changed to the new one; the platform\'s own values are left out');
  const state = JSON.parse(readFileSync(join(folder, 'transfer.json'), 'utf8'));
  assert.deepEqual(state.backends, { saved: ['alice'], rewritten: 1 });
  const everything = [JSON.stringify(result), JSON.stringify(state), said.join('\n'), ...[...src.calls, ...dst.calls].map((a) => a.join(' '))].join('\n');
  for (const secret of ['BACKEND-SECRET-6', 'PLATFORM-KEY-7']) assert.ok(!everything.includes(secret), `${secret} never appears on a command line, in the state, the report or the messages`);
  assert.ok(src.calls.every((a) => !/^(put|delete|create|update|batch|execute|request)/.test(a[1])), 'the source account was only read');
  const dry = make();
  dry.src.w.lambdaEnv = src.w.lambdaEnv;
  const target = ctxFor(dry.dst);
  assert.deepEqual(saveBackendEnv(ctxFor(dry.src), { ...target, dryRun: true }, tokenItems, '/student-deploy/backend-env/', [], {}), { saved: ['alice'], rewritten: 0 });
  assert.ok(!dry.src.calls.length && !dry.dst.calls.length, 'a dry run reads and writes nothing');
  assert.ok(result.todo.some((l) => l.includes('publish their backend again') && l.includes('alice') && l.includes('come back by themselves')), result.todo.join('\n'));
  assert.ok(result.message.includes('After the move:'));
  console.log('  ok  student backends: the settings the student set wait in the new account (one SecureString per site), old addresses changed, platform values left out, no value anywhere else');
}

// ---------- after the move: who does what, and a row per Chatwoot bot ----------
{
  const tokens = [
    { pk: S('tok#a'), slug: S('alice'), backend: { M: { function_name: S('sd-alice') } }, leads: { M: { enabled: { BOOL: true } } } },
    { pk: S('tok#b'), slug: S('bob'), site_chat: { M: { enabled: { BOOL: true } } } },
    { pk: S('tok#c'), slug: S('carol'), leads: { M: { enabled: { BOOL: false } } } },
    { pk: S('slug#alice'), slug: S('alice'), backend: { M: { function_name: S('sd-alice') } } }];
  const chatwoot = [{ pk: S('agent#shop'), tenant_id: S('t1') }, { pk: S('agent#shop#v2'), tenant_id: S('t1') }, { pk: S('tenant#t1') }, { pk: S('site#bob'), tenant_id: S('t1') }, { pk: S('agent#cafe'), tenant_id: S('t0') }];
  const f = followUps(tokens, chatwoot);
  assert.deepEqual(f, { backends: ['alice'], pages: ['alice', 'bob'], agents: [{ business: 't0', agent: 'cafe' }, { business: 't1', agent: 'shop' }] });
  const src = { outputs: { PortalUrl: 'https://old/', ChatwootWebhookUrl: 'https://old-cw/hooks/chatwoot' }, parameters: {} };
  const dst = { outputs: { PortalUrl: 'https://new/', ChatwootWebhookUrl: 'https://new-cw/hooks/chatwoot' }, parameters: {} };
  const rows = buildDnsRows({ domain: '', source: src, target: dst, agents: f.agents });
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[2], { ...rows[2], who: 'business t1', name: 'shop', type: 'Chatwoot bot', old_value: 'https://old-cw/hooks/chatwoot/shop', new_value: 'https://new-cw/hooks/chatwoot/shop' });
  assert.equal(buildDnsRows({ domain: 'apps.example.com', source: src, target: dst, agents: f.agents }).filter((r) => r.type === 'Chatwoot bot').length, 2, 'with a domain too');
  assert.equal(buildDnsRows({ domain: '', source: { outputs: {}, parameters: {} }, target: dst, agents: f.agents }).length, 1, 'no Chatwoot on the old platform: no bot rows');
  const lines = todoLines({ followUps: f, backends: { saved: ['alice'] }, signin: ['dana'], secrets: { kept: ['chatwoot-x/cafe'] } }, ['GoneParameter']);
  assert.equal(lines.length, 6, lines.join('\n'));
  assert.ok(lines[1].includes('npm run signin -- on') && lines[1].includes('dana'));
  assert.ok(lines[2].includes('alice, bob') && lines[3].includes('2 webhook addresses'));
  assert.deepEqual(todoLines({}, []), [], 'nothing to do: no lines');
  console.log('  ok  after the move: backends to publish again (and whose settings wait), sign-in apps, pages with an old address, a DNS-file row per Chatwoot bot, skipped and kept items');
}

// ---------- a transfer between other accounts in the same folder is refused ----------
{
  const folder = stateDir();
  const a = make();
  a.src.w.parameters = { ...sourceParams, RootDomain: '', CertificateArn: '' };
  await transfer({ source: ctxFor(a.src), target: ctxFor(a.dst), confirm: confirmBoth, login: { username: 'teacher', password: 'pw' }, stateFolder: folder });
  const other = make();
  const third = account('444444444444');
  await assert.rejects(() => transfer({ source: ctxFor(other.src), target: ctxFor(third), confirm: { source: '111111111111', target: '444444444444' }, stateFolder: folder }), /already in progress/);
  console.log('  ok  a second transfer to a different account cannot mix its state with the first');
}

try { rmSync(work, { recursive: true, force: true }); } catch { /* Windows may hold the folder a moment */ }
console.log('test_transfer.mjs: all passed');
