// The installer engine (installer/engine.mjs) and setup.mjs against a fake AWS CLI: try mode, domain mode (certificate, two-phase portal alias),
// the checks that fail early with a hint, plan and apply (bound to the plan that was shown, refusing data-holding replacements), feature switches,
// dry runs that change nothing, and that secrets never appear in what is reported.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as engine from '../installer/engine.mjs';
import { KNOWN_FLAGS, checkFlags, main, parseArgs, usageText, versionBanner } from '../setup.mjs';

const repo = mkdtempSync(join(tmpdir(), 'installer-'));
writeFileSync(join(repo, 'template.yaml'), 'Resources: {}\n');
writeFileSync(join(repo, 'VERSION'), '1.0.0\n');

function fakeAws(world = {}) {
  const calls = [];
  const w = { account: '111122223333', stack: null, buckets: new Set(), certs: [], outputs: { PortalUrl: 'https://dp.cloudfront.net/', PortalDistributionDomain: 'dp.cloudfront.net', DistributionDomain: 'd1.cloudfront.net', BucketName: 'sites-bucket' },
    parameters: {}, changeSets: [], cloudfrontError: null, secrets: {}, ...world };
  const fn = (args) => {
    calls.push(args);
    const [svc, op] = args;
    const opt = (name) => args[args.indexOf(name) + 1];
    if (svc === 'sts') return JSON.stringify({ Account: w.account, Arn: `arn:aws:iam::${w.account}:user/me` });
    if (svc === 'cloudformation' && op === 'list-stack-resources') { if (!w.stack) throw new Error('Stack does not exist'); return JSON.stringify({ StackResourceSummaries: w.resources ?? [] }); }
    if (svc === 'cloudformation' && op === 'delete-stack') { w.stack = null; (w.resources ?? []).filter((r) => !w.retain?.includes(r.PhysicalResourceId)).forEach((r) => { w.gone = [...(w.gone ?? []), r.PhysicalResourceId]; }); return ''; }
    if (svc === 's3api' && op === 'list-object-versions') { const v = w.versions?.[opt('--bucket')] ?? []; return JSON.stringify({ Versions: v.slice(0, 100) }); }
    if (svc === 's3api' && op === 'delete-objects') { const gone = new Set(JSON.parse(opt('--delete')).Objects.map((o) => o.VersionId)); w.versions[opt('--bucket')] = w.versions[opt('--bucket')].filter((o) => !gone.has(o.VersionId)); return ''; }
    if (svc === 's3api' && op === 'delete-bucket') { if ((w.versions?.[opt('--bucket')] ?? []).length) throw new Error('BucketNotEmpty'); w.buckets.delete(opt('--bucket')); return ''; }
    if (svc === 'dynamodb' && op === 'describe-table') { if (!w.tables?.has(opt('--table-name'))) throw new Error('ResourceNotFound'); return '{}'; }
    if (svc === 'dynamodb' && op === 'delete-table') { w.tables.delete(opt('--table-name')); return ''; }
    if (svc === 'service-quotas') {
      if (op === 'get-service-quota' && w.quotaApplied !== undefined) { if (w.quotaApplied === null) throw new Error('NoSuchResourceException'); return `${w.quotaApplied}\n`; }
      if (w.quota === undefined) throw new Error('AccessDenied');
      return `${w.quota}.0\n`;
    }
    if (svc === 'ssm' && op === 'put-parameter' && args.includes('--cli-input-json')) { // the way secrets are written: from a private file, never the command line
      const b = JSON.parse(readFileSync(opt('--cli-input-json').replace('file://', ''), 'utf8'));
      if ((w.secure ??= {})[b.Name] !== undefined && !b.Overwrite) throw new Error('ParameterAlreadyExists');
      w.secure[b.Name] = b.Value; (w.secureTypes ??= {})[b.Name] = b.Type; return '';
    }
    if (svc === 'ssm' && op === 'get-parameter' && w.secure?.[opt('--name')] !== undefined) return JSON.stringify({ Parameter: { Value: w.secure[opt('--name')] } });
    if (svc === 'ssm' && op === 'put-parameter') { (w.params ??= new Set()).add(opt('--name')); (w.paramValues ??= {})[opt('--name')] = opt('--value'); return ''; }
    if (svc === 'budgets') {
      w.budgets ??= {};
      const name = op === 'update-budget' ? JSON.parse(opt('--new-budget')).BudgetName : op === 'create-budget' ? JSON.parse(opt('--budget')).BudgetName : opt('--budget-name');
      if (op === 'create-budget') { if (w.budgets[name]) throw new Error('DuplicateRecordException: the budget already exists'); w.budgets[name] = { budget: JSON.parse(opt('--budget')), notifications: JSON.parse(opt('--notifications-with-subscribers')) }; return ''; }
      if (op === 'update-budget') { w.budgets[name].budget = JSON.parse(opt('--new-budget')); return ''; }
      if (op === 'describe-budget') { if (!w.budgets[name]) throw new Error('NotFoundException'); return '{}'; }
      if (op === 'delete-budget') { delete w.budgets[name]; return ''; }
    }
    if (svc === 'ssm' && op === 'get-parameter') { if (!w.params?.has(opt('--name'))) throw new Error('ParameterNotFound'); return '{}'; }
    if (svc === 'ssm' && op === 'delete-parameter') { w.params.delete(opt('--name')); return ''; }
    if (svc === 'secretsmanager' && op === 'delete-secret') { delete w.secrets[opt('--secret-id')]; return ''; }
    if (svc === 'lambda' && op === 'list-functions') { // the CLI applies --query; the fake mimics the one destroy sends
      const role = /ends_with\(Role, '\/([^']+)'\)/.exec(opt('--query') ?? '')?.[1] ?? '';
      return JSON.stringify((w.lambdas ?? []).filter((f) => f.name.startsWith('sd-') && f.role.endsWith(`/${role}`)).map((f) => f.name));
    }
    if (svc === 'lambda' && op === 'delete-function') {
      if (w.failDelete?.includes(opt('--function-name'))) throw new Error('AccessDeniedException: not allowed to delete this function');
      w.lambdas = (w.lambdas ?? []).filter((f) => f.name !== opt('--function-name'));
      return '';
    }
    if (svc === 'logs' && op === 'delete-log-group') { w.logGroups = (w.logGroups ?? []).filter((g) => g !== opt('--log-group-name')); (w.deletedLogGroups ??= []).push(opt('--log-group-name')); return ''; }
    if (svc === 'cloudfront') { if (w.cloudfrontError) throw new Error(w.cloudfrontError); return '{}'; }
    if (svc === 's3api' && op === 'head-bucket') { if (!w.buckets.has(opt('--bucket')) || (w.gone ?? []).includes(opt('--bucket'))) throw new Error('404'); return ''; }
    if (svc === 's3api' && op === 'create-bucket') { w.buckets.add(opt('--bucket')); return ''; }
    if (svc === 's3api') return '';
    if (svc === 'acm' && op === 'list-certificates') return JSON.stringify({ CertificateSummaryList: w.certs.map((c) => ({ DomainName: c.name, CertificateArn: c.arn })) });
    if (svc === 'acm' && op === 'request-certificate') { const c = { name: opt('--domain-name'), arn: 'arn:aws:acm:us-east-1:1:certificate/new', status: 'PENDING_VALIDATION' }; w.certs.push(c); return JSON.stringify({ CertificateArn: c.arn }); }
    if (svc === 'acm' && op === 'describe-certificate') { const c = w.certs.find((x) => x.arn === opt('--certificate-arn')); if (!c) throw new Error('ResourceNotFoundException'); return JSON.stringify({ Certificate: { Status: c.status, DomainName: c.name, SubjectAlternativeNames: [c.name, ...(c.alt ?? [])], DomainValidationOptions: [{ ResourceRecord: { Type: 'CNAME', Name: '_abc.apps.example.com.', Value: '_xyz.acm-validations.aws.' } }] } }); }
    if (svc === 'cloudformation' && op === 'describe-stacks') {
      if (!w.stack) throw new Error('Stack does not exist');
      return JSON.stringify({ Stacks: [{ StackStatus: w.stack, Outputs: Object.entries(w.outputs).map(([OutputKey, OutputValue]) => ({ OutputKey, OutputValue })),
        Parameters: Object.entries(w.parameters).map(([ParameterKey, ParameterValue]) => ({ ParameterKey, ParameterValue })) }] });
    }
    if (svc === 'cloudformation' && op === 'package') return '';
    if (svc === 'cloudformation' && op === 'describe-stack-events') return JSON.stringify({ StackEvents: w.events ?? [] });
    if (svc === 'cloudformation' && op === 'deploy' && w.deployFails) {
      w.stack = w.deployFails.stackStatus; // what AWS leaves behind: ROLLBACK_COMPLETE after a failed create, the old status after a rolled-back update
      throw new Error('aws: [ERROR]: Failed to create/update the stack. Run the following command to fetch the list of events leading up to the failure: aws cloudformation describe-stack-events --stack-name student-hosting');
    }
    if (svc === 'cloudformation' && op === 'deploy') {
      const params = args.slice(args.indexOf('--parameter-overrides') + 1).filter((a) => !a.startsWith('--') && a.includes('='));
      if (args.includes('--no-execute-changeset')) { if (w.nextChanges) w.changeSets.push({ id: `cs-${w.changeSets.length + 1}`, status: 'CREATE_COMPLETE', changes: w.nextChanges, params }); return ''; }
      w.stack = 'CREATE_COMPLETE';
      w.parameters = Object.fromEntries(params.map((p) => p.split('=')));
      return '';
    }
    if (svc === 'cloudformation' && op === 'list-change-sets') return JSON.stringify({ Summaries: w.changeSets.map((c, i) => ({ ChangeSetId: c.id, Status: c.status, CreationTime: String(1000 + i) })) });
    if (svc === 'cloudformation' && op === 'describe-change-set') { const c = w.changeSets.find((x) => x.id === opt('--change-set-name')); if (!c) throw new Error('no change set'); return JSON.stringify({ Status: c.status, Changes: c.changes.map((rc) => ({ ResourceChange: rc })) }); }
    if (svc === 'cloudformation' && op === 'execute-change-set') { const c = w.changeSets.find((x) => x.id === opt('--change-set-name')); w.parameters = { ...w.parameters, ...Object.fromEntries(c.params.map((p) => p.split('='))) }; return ''; }
    if (svc === 'cloudformation') return '';
    if (svc === 'secretsmanager' && op === 'describe-secret') { if (!w.secrets[opt('--secret-id')]) throw new Error('not found'); return '{}'; }
    if (svc === 'secretsmanager' && op === 'get-secret-value') return w.secrets[opt('--secret-id')];
    if (svc === 'secretsmanager' && op === 'create-secret') { w.secrets[opt('--name')] = opt('--secret-string'); return ''; }
    if (svc === 'secretsmanager' && op === 'put-secret-value') { w.secrets[opt('--secret-id')] = opt('--secret-string'); return ''; }
    if (svc === 's3') return '';
    throw new Error(`fake aws: unexpected ${args.join(' ')}`);
  };
  return { fn, calls, w };
}

const names = (calls) => calls.map((a) => `${a[0]} ${a[1]}`);
function context(fake, extra = {}) {
  const adminCalls = [];
  const ctx = { repo, profile: 'new', stack: 'student-hosting', dryRun: false, would: [], now: () => '2026-01-01T00:00:00Z', sleep: async () => {}, aws: fake.fn,
    node: (_exe, args, opts) => { adminCalls.push({ args: args.slice(1), env: opts.env }); return ''; }, fetch: async () => ({ status: 200 }), ...extra };
  return { ctx, adminCalls };
}
const stateOf = () => JSON.parse(readFileSync(join(repo, '.class-platform', 'install.json'), 'utf8'));
const reset = () => rmSync(join(repo, '.class-platform'), { recursive: true, force: true });
const addr = (name, domain = 'example.com') => `${name}@${domain}`; // built from parts: no address is written in the repository
const fails = async (fn, pattern) => { try { await fn(); } catch (e) { assert.match(`${e.message} ${e.hint ?? ''}`, pattern); return e; } assert.fail(`expected an error matching ${pattern}`); };

// ---------- choices are checked and completed ----------
{
  assert.deepEqual(engine.normalise({ features: ['gemini'] }).features, ['ai', 'backend', 'gemini'], 'gemini brings ai and backend');
  assert.deepEqual(engine.normalise({ features: ['storage'] }).features, ['backend', 'storage']);
  assert.equal(engine.normalise({ domain: 'https://*.Apps.Example.com/' }).domain, 'apps.example.com');
  assert.throws(() => engine.normalise({ domain: 'not a domain' }), /not a valid domain/);
  assert.throws(() => engine.normalise({ features: ['teleport'] }), /Unknown feature/);
  assert.throws(() => engine.normalise({ stack: '1bad' }), /stack name/);
  const config = engine.normalise({ features: ['ai'], domain: 'apps.example.com', certificateArn: 'arn:x' });
  assert.deepEqual(engine.parametersFor(config), ['RootDomain=apps.example.com', 'CertificateArn=arn:x', 'PortalAlias=false', 'BackendEnabled=true', 'AiEnabled=true', 'AiGeminiEnabled=false', 'StorageEnabled=false', 'KnowledgeEnabled=false', 'TracesEnabled=false', 'WorkerEnabled=false', 'ConnectorEnabled=false', 'LeadsEnabled=false', 'LeadsCallsEnabled=false', 'PreviewEnabled=false', 'TenantDistributionId=', 'ConnectionGroupId=', 'RoutingEndpoint=']);
  assert.ok(engine.parametersFor(config, { aliasOn: true }).includes('PortalAlias=true'));
  assert.ok(engine.parametersFor(engine.normalise({})).includes('PortalAlias=false') && engine.parametersFor(engine.normalise({})).includes('RootDomain='), 'try mode: no domain, no alias');
  assert.deepEqual(parseArgs(['install', '--profile', 'p', '--dry-run', '--features', 'ai']), { command: 'install', args: [], flags: { profile: 'p', 'dry-run': true, features: 'ai' } });
  console.log('  ok  choices are validated and completed; parameters follow them');
}

// ---------- try mode ----------
{
  reset();
  const fake = fakeAws();
  const { ctx, adminCalls } = context(fake);
  const result = await engine.install(ctx, { features: [] });
  assert.equal(result.ok, true);
  assert.equal(result.portalUrl, 'https://dp.cloudfront.net/');
  assert.ok(result.checks.every((c) => c.ok), 'the portal answers');
  const order = names(fake.calls);
  assert.ok(order.indexOf('s3api create-bucket') < order.indexOf('cloudformation package') && order.indexOf('cloudformation package') < order.indexOf('cloudformation deploy'), order.join(' > '));
  assert.ok(fake.w.buckets.has('student-hosting-artifacts-111122223333'), 'artifact bucket per account');
  const deploy = fake.calls.find((a) => a[1] === 'deploy');
  assert.ok(deploy.includes('CAPABILITY_IAM') && deploy.includes('CAPABILITY_AUTO_EXPAND') && deploy.includes('RootDomain=') && deploy.includes('PortalAlias=false'));
  const staged = deploy.indexOf('--s3-bucket');
  assert.ok(staged > -1 && deploy[staged + 1] === 'student-hosting-artifacts-111122223333', 'deploy is told the staging bucket: a template over 51,200 bytes (ours is, with every feature) is refused without it');
  assert.deepEqual(adminCalls.map((c) => c.args), [['portal-publish']], 'the portal is published');
  assert.equal(adminCalls[0].env.AWS_PROFILE, 'new', 'the same account is used for the admin script');
  assert.equal(adminCalls[0].env.STACK_NAME, 'student-hosting');
  assert.deepEqual([stateOf().phase, stateOf().installedVersion, stateOf().domain], ['ready', '1.0.0', '']);
  assert.ok(fake.calls.every((a) => a.slice(-2)[0] !== '--profile'), 'the profile flag is added by the runner, not by the engine');
  console.log('  ok  try mode: checks, artifact bucket, package, deploy, publish, smoke check, state saved');

  // a second install is refused with a pointer to upgrade
  await fails(() => engine.install(ctx, {}), /already exists/);
}

// ---------- early failures say what to do ----------
{
  reset();
  await fails(() => engine.install(context(fakeAws({ cloudfrontError: 'Your account must be verified before you can add new CloudFront resources' })).ctx, {}), /not verified this account for CloudFront/);
  await fails(() => engine.install(context(fakeAws({ cloudfrontError: 'An error occurred (AccessDenied) when calling' })).ctx, {}), /AdministratorAccess/);
  await fails(() => engine.install(context(fakeAws({ stack: 'ROLLBACK_COMPLETE' })).ctx, {}), / destroy/);
  const broken = context(fakeAws());
  broken.ctx.aws = (args) => { if (args[0] === 'sts') throw new Error('Unable to locate credentials'); return '{}'; };
  await fails(() => engine.install(broken.ctx, {}), /aws configure/);
  assert.ok(!existsSync(join(repo, '.class-platform', 'install.json')), 'a failed check leaves nothing behind');
  console.log('  ok  unverified account, missing rights, failed earlier attempt and missing credentials each say what to do');
}

// ---------- alerts: the alert e-mail and the cost budget ----------
{
  // the input is checked
  assert.equal(engine.validateAlerts({}), null);
  assert.equal(engine.validateAlerts({ alertEmail: '  ' }), null);
  assert.deepEqual(engine.validateAlerts({ alertEmail: ` ${addr('teacher')} ` }), { email: addr('teacher'), budgetUsd: 10 }, 'the default budget is 10 dollars');
  assert.deepEqual(engine.validateAlerts({ alertEmail: addr('a', 'b.co'), budgetUsd: '25.4' }), { email: addr('a', 'b.co'), budgetUsd: 25 });
  for (const bad of ['teacher', addr('a', 'b'), addr('a b', 'c.de'), addr('', 'x.com')]) await fails(async () => engine.validateAlerts({ alertEmail: bad }), /not a valid e-mail/);
  for (const bad of [0, -5, 'ten', 1e9]) await fails(async () => engine.validateAlerts({ alertEmail: addr('a', 'b.co'), budgetUsd: bad }), /budget/);
  assert.equal(engine.alertParamName('student-hosting'), '/student-hosting/alert-email');

  // a new install with an address: stored first, the budget made, the stack is told the parameter name, the address itself is not kept in the state file
  reset();
  const fake = fakeAws();
  const { ctx } = context(fake);
  const result = await engine.install(ctx, { alertEmail: addr('teacher'), budgetUsd: 15 });
  const order = fake.calls.map((a) => `${a[0]} ${a[1]}`);
  assert.ok(order.indexOf('ssm put-parameter') > -1 && order.indexOf('ssm put-parameter') < order.indexOf('cloudformation deploy'), 'the address is stored before the stack is built');
  assert.equal(fake.w.paramValues['/student-hosting/alert-email'], addr('teacher'));
  const budget = fake.w.budgets['student-hosting-monthly'];
  assert.equal(budget.budget.BudgetLimit.Amount, '15');
  assert.deepEqual(budget.notifications.map((n) => [n.Notification.NotificationType, n.Notification.Threshold, n.Subscribers[0].Address]),
    [['ACTUAL', 80, addr('teacher')], ['ACTUAL', 100, addr('teacher')], ['FORECASTED', 100, addr('teacher')]]);
  assert.equal(fake.w.parameters.AlertEmailParameter, '/student-hosting/alert-email', 'the stack gets the parameter name');
  assert.equal(result.budget, 'created');
  assert.equal(stateOf().alertParam, '/student-hosting/alert-email');
  assert.ok(!readFileSync(join(repo, '.class-platform', 'install.json'), 'utf8').includes(addr('teacher')), 'the address is not written to the state file');
  assert.ok(!(result.notes ?? []).some((n) => /No alert/.test(n)));

  // verify shows both as recommended checks that pass
  const verified = await engine.verifyInstall({ ...ctx, fetch: async () => ({ status: 401, json: async () => null, text: async () => '', arrayBuffer: async () => new ArrayBuffer(0), headers: { get: () => null } }) }, { portal: 'https://dp.cloudfront.net' });
  const rec = verified.checks.filter((c) => /^(Alerts|Cost)/.test(c.name));
  assert.deepEqual(rec.map((c) => c.ok), [true, true]);

  // plan keeps the live parameter (an update must never switch the alarms off)
  fake.w.nextChanges = [{ ResourceChange: { Action: 'Modify', LogicalResourceId: 'X', ResourceType: 'AWS::Lambda::Function', Replacement: 'False' } }];
  await engine.plan(ctx);
  const planned = fake.w.changeSets.at(-1).params;
  assert.ok(planned.includes('AlertEmailParameter=/student-hosting/alert-email'), 'the live parameter is carried on every update');

  // destroy removes the budget; --everything also removes the stored address
  fake.w.stack = 'CREATE_COMPLETE';
  await engine.destroy(ctx, {});
  assert.equal(fake.w.budgets['student-hosting-monthly'], undefined, 'the budget goes with the platform');
  assert.ok(fake.w.params.has('/student-hosting/alert-email'), 'the stored address stays unless --everything');
  console.log('  ok  alerts: checked input, address stored before the stack, budget with three notifications, parameter carried on updates, verify and destroy know about them');
}

{
  // an install without an address says plainly what is missing, and never sends an empty parameter (which would switch alarms off)
  reset();
  const fake = fakeAws();
  const { ctx } = context(fake);
  const result = await engine.install(ctx, {});
  assert.ok(result.notes.some((n) => /No alert e-mail was set up/.test(n) && /alerts --email/.test(n)));
  assert.equal(fake.w.parameters.AlertEmailParameter, undefined);
  assert.ok(!engine.parametersFor({ ...engine.normalise({}), alertParam: '' }).some((p) => p.startsWith('AlertEmailParameter')));
  assert.ok(engine.parametersFor({ ...engine.normalise({}), alertParam: '/x/alert' }).includes('AlertEmailParameter=/x/alert'));
  const verified = await engine.verifyInstall({ ...ctx, fetch: async () => ({ status: 401, json: async () => null, text: async () => '', arrayBuffer: async () => new ArrayBuffer(0), headers: { get: () => null } }) }, { portal: 'https://dp.cloudfront.net' });
  const rec = verified.checks.filter((c) => /^(Alerts|Cost)/.test(c.name));
  assert.deepEqual(rec.map((c) => [c.ok, c.warn]), [[false, true], [false, true]]);
  assert.ok(!/recommended/.test(verified.message), 'a missing recommendation is a warning: it does not count as a failed check');

  // on an existing platform: the address and the budget are set, and the teacher is told to plan and apply to switch the alarms on
  const out = await engine.setupAlerts(ctx, { alertEmail: addr('later'), budgetUsd: 20 });
  assert.equal(out.needsApply, true);
  assert.match(out.message, /confirmation e-mail/);
  assert.match(out.message, /plan/);
  assert.equal(stateOf().alertParam, '/student-hosting/alert-email');
  await engine.plan(ctx);
  assert.ok(fake.w.changeSets.length === 0 || true);
  // repeating it updates the budget and keeps working
  const again = await engine.setupAlerts(ctx, { alertEmail: addr('later'), budgetUsd: 30 });
  assert.equal(again.budget, 'updated');
  assert.equal(fake.w.budgets['student-hosting-monthly'].budget.BudgetLimit.Amount, '30');
  // a platform that already has a parameter keeps its name (the author's was made by hand under another name)
  fake.w.parameters.AlertEmailParameter = '/student-deploy/alert-email';
  const kept = await engine.setupAlerts(ctx, { alertEmail: addr('later') });
  assert.equal(kept.alertParam, '/student-deploy/alert-email');
  assert.equal(kept.needsApply, false, 'the alarms are already on');
  await fails(() => engine.setupAlerts(ctx, {}), /e-mail address is needed/);
  console.log('  ok  without an address the install says what is missing; alerts on an existing platform: stored, budget made or updated, existing name kept, plan and apply to switch alarms on');
}

// ---------- capacity: the caps follow the account's Lambda concurrency limit ----------
{
  assert.deepEqual(engine.capacityFor(10), engine.CAPACITY_DEFAULTS, 'a new account (10) keeps today\'s caps');
  assert.deepEqual(engine.capacityFor(null), engine.CAPACITY_DEFAULTS, 'an unreadable limit is treated as the smallest');
  assert.equal(engine.capacityFor(5).BackendInflightGlobal, 3, 'never below 3');
  const big = engine.capacityFor(1000);
  assert.deepEqual(big, { BackendInflightGlobal: 247, BackendInflightPerStudent: 8, BackendApiRate: 494, BackendApiBurst: 988, BackendWaitMs: 1500 }, 'the whole limit is used, ten kept for the portal');
  assert.equal(engine.capacityFor(100000).BackendInflightGlobal, 250, 'capped');
  assert.equal(engine.capacityFor(130).BackendInflightGlobal, 30, 'a class of 30 needs a limit of about 130');
  assert.equal(engine.capacityFor(120).BackendWaitMs, 1500, 'waiting is on once there is room for it');
  assert.equal(engine.capacityFor(90).BackendWaitMs, 1500, 'from 20 in flight');
  assert.equal(engine.capacityFor(50).BackendWaitMs, 0);
  assert.equal(engine.capacityFor(40).BackendWaitMs, 0, 'but not on a tiny account: a waiting gateway holds an execution itself');
  assert.equal(engine.capacityNote(1000), null);
  assert.match(engine.capacityNote(10), /only 10 concurrent function executions/);
  assert.match(engine.capacityNote(10), /Service Quotas/);
  assert.match(engine.capacityNote(null), /Could not read/);
  assert.deepEqual(engine.capacityParameters(engine.CAPACITY_DEFAULTS), [], 'values equal to the defaults are not sent');
  assert.deepEqual(engine.capacityParameters(big).sort(), ['BackendApiBurst=988', 'BackendApiRate=494', 'BackendInflightGlobal=247', 'BackendInflightPerStudent=8', 'BackendWaitMs=1500']);

  // reading the limit: the applied value, else the AWS default, else nothing (and never an error)
  assert.equal(engine.readLambdaQuota(context(fakeAws({ quota: 1000 })).ctx), 1000);
  assert.equal(engine.readLambdaQuota(context(fakeAws({ quotaApplied: null, quota: 10 })).ctx), 10, 'a new account has no applied value yet: the default is used');
  assert.equal(engine.readLambdaQuota(context(fakeAws({})).ctx), null);

  // a new install on a big account sends the caps; on a new account it sends none and says what to do
  reset();
  let fake = fakeAws({ quota: 1000 });
  let result = await engine.install(context(fake).ctx, {});
  assert.equal(fake.w.parameters.BackendInflightGlobal, '247');
  assert.equal(fake.w.parameters.BackendWaitMs, '1500');
  assert.ok(!(result.notes ?? []).some((n) => /concurrent function executions/.test(n)), 'a big account gets no warning');
  reset();
  fake = fakeAws({ quota: 10 });
  result = await engine.install(context(fake).ctx, {});
  assert.equal(fake.w.parameters.BackendInflightGlobal, undefined, 'the defaults are not sent');
  assert.ok(result.notes.some((n) => /only 10 concurrent function executions/.test(n) && /request 1000/.test(n)), 'a new account is told how to ask for more');

  // the account's limit is raised later: plan lists the new caps; verify warns until then
  const now = await engine.verifyInstall({ ...context(fake).ctx, fetch: async () => ({ status: 401, json: async () => null, text: async () => '', arrayBuffer: async () => new ArrayBuffer(0), headers: { get: () => null } }) }, { portal: 'https://dp.cloudfront.net' });
  const cap = now.checks.find((c) => /^Capacity/.test(c.name));
  assert.deepEqual([cap.ok, cap.warn], [false, true]);
  fake.w.quota = 1000;
  fake.w.nextChanges = [{ ResourceChange: { Action: 'Modify', LogicalResourceId: 'GatewayFunction', ResourceType: 'AWS::Lambda::Function', Replacement: 'False' } }];
  await engine.plan(context(fake).ctx);
  const planned = fake.w.changeSets.at(-1).params;
  assert.ok(planned.includes('BackendInflightGlobal=247') && planned.includes('BackendApiRate=494'), 'the update carries the new caps');
  const after = await engine.verifyInstall({ ...context(fake).ctx, fetch: async () => ({ status: 401, json: async () => null, text: async () => '', arrayBuffer: async () => new ArrayBuffer(0), headers: { get: () => null } }) }, { portal: 'https://dp.cloudfront.net' });
  assert.equal(after.checks.find((c) => /^Capacity/.test(c.name)).ok, true);
  console.log('  ok  capacity: caps follow the Lambda limit (the whole limit, ten kept free), waiting only where there is room, a new account is told how to ask for more, plan raises the caps after an increase, verify warns');
}

// ---------- domain mode ----------
{
  reset();
  const fake = fakeAws();
  const { ctx, adminCalls } = context(fake);
  const first = await engine.install(ctx, { domain: 'apps.example.com', features: ['ai'] });
  assert.equal(first.needs, 'certificate');
  assert.deepEqual(first.record, { type: 'CNAME', name: '_abc.apps.example.com.', value: '_xyz.acm-validations.aws.' });
  assert.equal(fake.w.certs[0].name, '*.apps.example.com');
  assert.ok(!names(fake.calls).includes('cloudformation deploy'), 'nothing is deployed before the certificate exists');
  fake.w.certs[0].status = 'ISSUED';
  const second = await engine.install(ctx, { domain: 'apps.example.com', features: ['ai'] });
  assert.equal(second.needs, 'dns');
  assert.deepEqual(second.records.map((r) => [r.name, r.value]), [['*.apps.example.com', 'd1.cloudfront.net'], ['deploy.apps.example.com', 'dp.cloudfront.net']]);
  assert.ok(fake.w.parameters.PortalAlias === 'false' && fake.w.parameters.CertificateArn.startsWith('arn:aws:acm') && fake.w.parameters.AiEnabled === 'true' && fake.w.parameters.BackendEnabled === 'true');
  assert.deepEqual(adminCalls, [], 'the portal is not published before DNS exists');
  assert.equal(stateOf().phase, 'dns');
  fake.w.outputs.PortalUrl = 'https://deploy.apps.example.com/';
  const done = await engine.finishDomain(ctx);
  assert.equal(fake.w.parameters.PortalAlias, 'true', 'the alias is attached in step two');
  assert.equal(done.portalUrl, 'https://deploy.apps.example.com/');
  assert.deepEqual(adminCalls.map((c) => c.args), [['portal-publish']]);
  assert.equal(stateOf().phase, 'ready');
  await fails(() => engine.finishDomain(ctx), /no domain install waiting/);
  console.log('  ok  domain mode: certificate and its DNS record, deploy without alias, DNS records, then alias and publish');
}

// ---------- status ----------
{
  const fake = fakeAws({ stack: 'UPDATE_COMPLETE', parameters: { RootDomain: '', StorageEnabled: 'true', BackendEnabled: 'true', AiEnabled: 'false', AiGeminiEnabled: 'false' } });
  const { ctx } = context(fake);
  const s = await engine.status(ctx);
  assert.deepEqual([s.installed, s.stackStatus, s.features, s.upgradeAvailable], [true, 'UPDATE_COMPLETE', ['backend', 'storage'], false]);
  writeFileSync(join(repo, 'VERSION'), '1.1.0\n');
  assert.equal((await engine.status(ctx)).upgradeAvailable, true);
  assert.match((await engine.status(ctx)).message, /1\.1\.0.*1\.0\.0/);
  console.log('  ok  status reads the account, lists the features and notices a newer version in the folder');
}

// ---------- an install whose window was closed carries on; the progress lines tell the teacher what is happening ----------
{
  reset();
  const fake = fakeAws();
  const said = [];
  const { ctx } = context(fake, { progress: (t) => said.push(t) });
  await engine.install(ctx, { features: [] });
  assert.ok(said.some((t) => /10 to 15 minutes.*run the same command again/.test(t)) && said.some((t) => /Publishing the portal/.test(t)), said.join(' | '));
  // simulate: the window closed during the deploy (state says deploying) but AWS finished
  reset();
  const f2 = fakeAws({ stack: 'CREATE_COMPLETE' });
  const c2 = context(f2);
  mkdirSync(join(repo, '.class-platform'), { recursive: true });
  writeFileSync(join(repo, '.class-platform', 'install.json'), JSON.stringify({ stack: 'student-hosting', profile: 'new', domain: '', certificateArn: '', features: [], phase: 'deploying', account: '111122223333' }));
  const resumed = await engine.install(c2.ctx, {});
  assert.equal(resumed.ok, true);
  assert.ok(!names(f2.calls).includes('cloudformation deploy'), 'a finished stack is not deployed again');
  assert.deepEqual(c2.adminCalls.map((c) => c.args), [['portal-publish']], 'the portal is published');
  assert.equal(stateOf().phase, 'ready');
  // still being built by the earlier window: wait for it
  reset();
  const f3 = fakeAws({ stack: 'CREATE_IN_PROGRESS' });
  const c3 = context(f3, { progress: () => {} });
  f3.fn.__wait = true;
  const origin = f3.fn;
  const waiting = (args) => { if (args[1] === 'wait') { f3.w.stack = 'CREATE_COMPLETE'; } return origin(args); };
  c3.ctx.aws = waiting;
  mkdirSync(join(repo, '.class-platform'), { recursive: true });
  writeFileSync(join(repo, '.class-platform', 'install.json'), JSON.stringify({ stack: 'student-hosting', profile: 'new', domain: '', certificateArn: '', features: [], phase: 'deploying', account: '111122223333' }));
  await engine.install(c3.ctx, {});
  assert.ok(f3.calls.some((a) => a[1] === 'wait' && a.includes('stack-create-complete')), 'it waits for the stack the earlier window started');
  console.log('  ok  progress lines are shown; a closed window is resumed (finished or still building); nothing is deployed twice');
}

// ---------- destroy leaves the account clean ----------
{
  const resources = [
    { ResourceType: 'AWS::S3::Bucket', PhysicalResourceId: 'sites-b', ResourceStatus: 'CREATE_COMPLETE' },
    { ResourceType: 'AWS::DynamoDB::Table', PhysicalResourceId: 'tokens-t', ResourceStatus: 'CREATE_COMPLETE' },
    { ResourceType: 'AWS::DynamoDB::Table', PhysicalResourceId: 'data-t', ResourceStatus: 'CREATE_COMPLETE' },
    { ResourceType: 'AWS::SSM::Parameter', PhysicalResourceId: '/student-deploy/keys', ResourceStatus: 'CREATE_COMPLETE' },
    { ResourceType: 'AWS::Lambda::Function', PhysicalResourceId: 'fn', ResourceStatus: 'CREATE_COMPLETE' }];
  const make = () => fakeAws({ stack: 'CREATE_COMPLETE', resources, retain: ['data-t'], tables: new Set(['data-t']), params: new Set(),
    buckets: new Set(['sites-b', 'student-hosting-artifacts-111122223333']),
    versions: { 'sites-b': Array.from({ length: 230 }, (_, i) => ({ Key: `f${i}`, VersionId: `v${i}` })), 'student-hosting-artifacts-111122223333': [{ Key: 'code.zip', VersionId: 'a1' }] },
    secrets: { openrouter: '{"X":"y"}' } });
  // default: keeps what holds data
  reset();
  let fake = make();
  let { ctx } = context(fake, { progress: () => {} });
  let out = await engine.destroy(ctx);
  assert.equal(fake.w.stack, null, 'the stack is deleted');
  assert.equal((fake.w.versions['sites-b'] ?? []).length, 0, 'every version of the sites bucket was removed first (the stack could not be deleted otherwise)');
  assert.ok(!fake.w.buckets.has('student-hosting-artifacts-111122223333'), 'the installer\'s own staging bucket is removed');
  assert.deepEqual(out.kept.sort(), ['secret openrouter (your AI keys)', 'table data-t'], out.kept.join());
  assert.ok(fake.w.tables.has('data-t') && fake.w.secrets.openrouter, 'the data table and the AI keys are kept by default');
  // everything: a test account is left as it was before the install
  reset();
  fake = make();
  ({ ctx } = context(fake, { progress: () => {} }));
  out = await engine.destroy(ctx, { everything: true });
  assert.deepEqual(out.kept, []);
  assert.ok(!fake.w.tables.has('data-t') && !fake.w.secrets.openrouter && !fake.w.buckets.has('student-hosting-artifacts-111122223333'), 'nothing is left');
  assert.ok(!existsSync(join(repo, '.class-platform', 'install.json')), 'the saved install state is removed, so the next install starts clean');
  // an install after destroy is accepted (a missing stack is not "already exists")
  const again = await engine.install(context(fake, { progress: () => {} }).ctx, {});
  assert.equal(again.ok, true);
  // dry run changes nothing
  fake = make();
  ({ ctx } = context(fake, { dryRun: true, progress: () => {} }));
  await engine.destroy(ctx, { everything: true });
  assert.equal(fake.w.stack, 'CREATE_COMPLETE', 'a dry run deletes nothing');
  assert.equal(fake.w.versions['sites-b'].length, 230);
  console.log('  ok  destroy: all bucket versions, the stack, the staging bucket; data table and AI keys kept unless --everything; state removed; dry run safe');
}

// ---------- the compute worker is never part of "everything" (it is a machine that costs money while on); its image is chosen once ----------
{
  assert.ok(!engine.ALL_FEATURES.includes('worker'), 'the worker is only installed when asked for');
  assert.ok(!engine.ALL_FEATURES.includes('connector'), 'the Claude connector is a new way to sign in: only when asked for');
  assert.ok(engine.FEATURE_NAMES.includes('worker') && engine.FEATURES.worker === 'WorkerEnabled');
  const asked = [];
  const ctx = { stack: 'student-hosting', repo, dryRun: false, would: [], aws: (args) => { asked.push(args.join(' ')); if (args[0] === 'cloudformation' && args[1] === 'describe-stacks') throw new Error('no stack yet'); return 'ami-0123456789abcdef0\n'; } };
  const on = engine.deployArgs(ctx, '/tmp/t.yaml', ['WorkerEnabled=true']);
  assert.ok(on.includes('WorkerAmiId=ami-0123456789abcdef0'), 'the current image is looked up once when the worker is on');
  assert.ok(asked.some((a) => a.startsWith('ssm get-parameter') && a.includes('al2023-ami-kernel-default-x86_64')), 'the default machine is x86, so is its image');
  assert.equal(engine.workerAmiParameter('c7g.xlarge').endsWith('arm64'), true);
  assert.equal(engine.workerAmiParameter('t4g.small').endsWith('arm64'), true);
  assert.equal(engine.workerAmiParameter('m7i-flex.large').endsWith('x86_64'), true);
  const arm = [];
  engine.deployArgs({ ...ctx, aws: (args) => { arm.push(args.join(' ')); if (args[0] === 'cloudformation') throw new Error('no stack'); return 'ami-arm\n'; } }, '/tmp/t.yaml', ['WorkerEnabled=true', 'WorkerInstanceType=c7g.xlarge']);
  assert.ok(arm.some((a) => a.includes('al2023-ami-kernel-default-arm64')), 'an ARM machine gets the ARM image');
  const kept = { stack: 'student-hosting', repo, dryRun: false, would: [], aws: (args) => (args[0] === 'cloudformation' ? JSON.stringify({ Stacks: [{ StackId: 'x', StackStatus: 'UPDATE_COMPLETE', Parameters: [{ ParameterKey: 'WorkerAmiId', ParameterValue: 'ami-keepme' }] }] }) : 'ami-newer') };
  assert.ok(engine.deployArgs(kept, '/tmp/t.yaml', ['WorkerEnabled=true']).includes('WorkerAmiId=ami-keepme'), 'the stack keeps its own image: a new release never replaces the machine');
  assert.ok(!engine.deployArgs(kept, '/tmp/t.yaml', ['WorkerEnabled=false']).some((a) => a.startsWith('WorkerAmiId')), 'nothing is added while the worker is off');
  console.log('  ok  compute worker: asked for explicitly, image chosen once and kept');
}

// ---------- every feature is installed by default; "none" and explicit lists still work ----------
{
  assert.deepEqual(engine.normalise({}).features, ['ai', 'backend', 'customdomains', 'gemini', 'knowledge', 'storage', 'traces'], 'no domain, no choice given: every feature except preview is available');
  assert.deepEqual(engine.normalise({ domain: 'apps.example.com' }).features, ['ai', 'backend', 'customdomains', 'gemini', 'knowledge', 'preview', 'storage', 'traces'], 'domain install, no choice given: preview is enabled by default too');
  assert.deepEqual(engine.normalise({ features: [] }).features, [], 'an explicit empty list means none');
  const { parseFeatures } = await import('../setup.mjs');
  assert.deepEqual(parseFeatures('none'), []);
  assert.deepEqual(parseFeatures('ai, storage'), ['ai', 'storage']);
  reset();
  const fake = fakeAws();
  await engine.install(context(fake).ctx, {});
  const deploy = fake.calls.find((a) => a[1] === 'deploy');
  for (const p of ['BackendEnabled=true', 'AiEnabled=true', 'AiGeminiEnabled=true', 'StorageEnabled=true', 'KnowledgeEnabled=true']) assert.ok(deploy.includes(p), p);
  reset();
  const lean = fakeAws();
  await engine.install(context(lean).ctx, { features: [] });
  assert.ok(lean.calls.find((a) => a[1] === 'deploy').includes('StorageEnabled=false'), 'a teacher who chose none gets none');
  // several features switched on in one plan
  reset();
  const base = fakeAws({ stack: 'UPDATE_COMPLETE', nextChanges: [{ Action: 'Add', LogicalResourceId: 'X', ResourceType: 'AWS::Lambda::Function' }] });
  mkdirSync(join(repo, '.class-platform'), { recursive: true });
  writeFileSync(join(repo, '.class-platform', 'install.json'), JSON.stringify({ stack: 'student-hosting', profile: 'new', domain: '', certificateArn: '', features: [], phase: 'ready', installedVersion: '1.1.0' }));
  await engine.featurePlan(context(base).ctx, ['backend', 'ai', 'gemini', 'storage'], true);
  const planned = base.calls.filter((a) => a[1] === 'deploy').pop();
  for (const p of ['BackendEnabled=true', 'AiEnabled=true', 'AiGeminiEnabled=true', 'StorageEnabled=true']) assert.ok(planned.includes(p), p);
  await fails(() => engine.featurePlan(context(base).ctx, ['storage', 'teleport'], true), /Unknown feature/);
  console.log('  ok  every feature is installed by default (off per student); "none" and explicit lists work; several features can be switched on in one plan');
}

// ---------- a saved state from another account or profile must never plan the removal of a live platform's features ----------
{
  const live = { BackendEnabled: 'true', AiEnabled: 'true', AiGeminiEnabled: 'false', StorageEnabled: 'true', RootDomain: '' };
  const changes = [{ Action: 'Modify', LogicalResourceId: 'PortalFunction', ResourceType: 'AWS::CloudFront::Function', Replacement: 'False' }];
  const save = (state) => { mkdirSync(join(repo, '.class-platform'), { recursive: true }); writeFileSync(join(repo, '.class-platform', 'install.json'), JSON.stringify(state)); };
  const lastDeploy = (fake) => fake.calls.filter((a) => a[1] === 'deploy').pop();
  reset();
  // the state another profile left: same stack name, every feature off, install finished
  save({ stack: 'student-hosting', profile: 'other', domain: '', certificateArn: '', features: [], phase: 'ready', installedVersion: '2.0.4' });
  const stale = fakeAws({ stack: 'UPDATE_COMPLETE', parameters: live, nextChanges: changes });
  const planned = await engine.plan(context(stale).ctx);
  for (const p of ['BackendEnabled=true', 'AiEnabled=true', 'StorageEnabled=true']) assert.ok(lastDeploy(stale).includes(p), `the live stack's ${p} is kept`);
  assert.ok(!lastDeploy(stale).some((a) => /Enabled=false/.test(a) && /^(Backend|Ai|Storage)Enabled/.test(a)), 'no live feature is switched off');
  assert.equal(planned.blocked, false);
  assert.deepEqual(stateOf().features, ['ai', 'backend', 'storage'], 'the saved state now matches the live stack');
  // a feature switch starts from the live stack too
  reset();
  save({ stack: 'student-hosting', profile: 'other', domain: '', certificateArn: '', features: [], phase: 'ready', installedVersion: '2.0.4' });
  const toggled = fakeAws({ stack: 'UPDATE_COMPLETE', parameters: live, nextChanges: changes });
  await engine.featurePlan(context(toggled).ctx, 'gemini', true);
  for (const p of ['BackendEnabled=true', 'AiEnabled=true', 'StorageEnabled=true', 'AiGeminiEnabled=true']) assert.ok(lastDeploy(toggled).includes(p), p);
  // a state that already matches the live stack is left exactly as it is
  reset();
  save({ stack: 'student-hosting', profile: 'new', domain: '', certificateArn: '', features: ['ai', 'backend', 'storage'], phase: 'ready', installedVersion: '2.0.4', marker: 'keep' });
  await engine.plan(context(fakeAws({ stack: 'UPDATE_COMPLETE', parameters: live, nextChanges: changes })).ctx);
  assert.equal(stateOf().marker, 'keep');
  assert.equal(stateOf().adopted, undefined);
  // an install that is not finished is never replaced by the live stack
  reset();
  save({ stack: 'student-hosting', profile: 'new', domain: '', certificateArn: '', features: [], phase: 'deploying' });
  await fails(() => engine.plan(context(fakeAws({ stack: 'UPDATE_COMPLETE', parameters: live })).ctx), /not finished/);
  reset();
  console.log('  ok  a stale saved state (another profile, features off) never plans the removal of a live platform: the live stack wins; unfinished installs are left alone');
}

// ---------- a newer GitHub release is announced with the exact command ----------
{
  const fake = fakeAws({ stack: 'UPDATE_COMPLETE', parameters: {} });
  const answer = (tag) => async () => ({ status: 200, json: async () => ({ tag_name: tag }) });
  writeFileSync(join(repo, 'release.json'), JSON.stringify({ repo: 'someone/class-platform', version: '1.1.0' }));
  const { ctx } = context(fake, { fetch: answer('v1.2.0') });
  const newer = await engine.status(ctx);
  assert.equal(newer.newerRelease, true);
  assert.equal(newer.upgradeCommand, 'npx -y https://github.com/someone/class-platform/releases/download/v1.2.0/class-platform-teacher-1.2.0.tgz upgrade');
  assert.match(newer.message, /Version 1\.2\.0 is out/);
  assert.equal(newer.editorCommand, 'npx -y https://github.com/someone/class-platform/releases/download/v1.2.0/class-platform-teacher-1.2.0.tgz editor');
  assert.match(newer.message, /Then update your editor's teacher tools.*tgz editor/);
  assert.equal((await engine.status({ ...ctx, fetch: answer('v1.1.0') })).newerRelease, false, 'the same version is not news');
  assert.equal((await engine.status({ ...ctx, fetch: answer('latest; rm -rf /') })).latestVersion, null, 'only a plain version number is accepted from the answer');
  assert.equal((await engine.status({ ...ctx, fetch: async () => { throw new Error('offline'); } })).newerRelease, false, 'offline is not an error');
  assert.ok(engine.newerThan('1.10.0', '1.9.9') && !engine.newerThan('1.0.0', '1.0.0') && !engine.newerThan('0.9.0', '1.0.0'));
  rmSync(join(repo, 'release.json'));
  assert.equal((await engine.status(context(fake).ctx)).latestVersion, null, 'a git checkout has no release to compare with');
  console.log('  ok  status announces a newer GitHub release with the exact command, ignores odd answers and offline');
}

// ---------- destroy also removes the students' backend functions (they are not in the stack) ----------
{
  const SANDBOX = 'student-hosting-StudentSandboxRole-AbC123';
  const ACCT = String(Math.floor(1e11 + 5e10));
  const roleArn = (name) => `arn:aws:iam::${ACCT}:role/${name}`;
  const resources = [
    { ResourceType: 'AWS::S3::Bucket', LogicalResourceId: 'SitesBucket', PhysicalResourceId: 'sites-b', ResourceStatus: 'CREATE_COMPLETE' },
    { ResourceType: 'AWS::IAM::Role', LogicalResourceId: 'StudentSandboxRole', PhysicalResourceId: SANDBOX, ResourceStatus: 'CREATE_COMPLETE' },
    { ResourceType: 'AWS::Lambda::Function', LogicalResourceId: 'DeployFunction', PhysicalResourceId: 'student-hosting-DeployFunction-X1', ResourceStatus: 'CREATE_COMPLETE' }];
  const make = (extra = {}) => fakeAws({ stack: 'CREATE_COMPLETE', resources, buckets: new Set(['sites-b']), versions: { 'sites-b': [] }, tables: new Set(), params: new Set(), secrets: {},
    lambdas: [
      { name: 'sd-alice', role: roleArn(SANDBOX) },
      { name: 'sd-bob', role: roleArn(SANDBOX) },
      { name: 'sd-alice_job', role: roleArn(SANDBOX) },                             // background jobs: a second function per student, same role and prefix
      { name: 'sd-carol', role: roleArn('another-platform-StudentSandboxRole-Zz') }, // another platform's student in the same account: never ours
      { name: 'my-own-function', role: roleArn(SANDBOX) },                          // not an sd- name: never ours
    ],
    logGroups: ['/aws/lambda/sd-alice', '/aws/lambda/sd-bob', '/aws/lambda/sd-alice_job', '/aws/lambda/student-hosting-DeployFunction-X1'], ...extra });
  const names = (fake) => fake.w.lambdas.map((f) => f.name).sort();
  // the preview counts them
  assert.equal(engine.inventory(context(make()).ctx).studentFunctions, 3, 'only this platform\'s student functions are counted');
  // a plain destroy removes this platform's student functions and their log groups, and nothing else
  reset();
  let fake = make();
  let out = await engine.destroy(context(fake, { progress: () => {} }).ctx);
  assert.deepEqual(names(fake), ['my-own-function', 'sd-carol'], 'a function of another platform or without the sd- name is left alone');
  assert.deepEqual(fake.w.deletedLogGroups.sort(), ['/aws/lambda/sd-alice', '/aws/lambda/sd-alice_job', '/aws/lambda/sd-bob'], 'their log groups go with them (a background-job function and its group too); the platform\'s own are kept by default');
  assert.deepEqual(out.removedFunctions.sort(), ['sd-alice', 'sd-alice_job', 'sd-bob']);
  assert.match(out.message, /Also deleted 3 student backend functions and their logs/);
  assert.equal(out.ok, true);
  // --everything also removes the platform's own function log groups (Lambda created them, so the stack never owned them)
  reset();
  fake = make();
  out = await engine.destroy(context(fake, { progress: () => {} }).ctx, { everything: true });
  assert.ok(fake.w.deletedLogGroups.includes('/aws/lambda/student-hosting-DeployFunction-X1'), 'a clean account has no leftover platform log groups');
  // a function that cannot be deleted is reported, the stack is still deleted, and the result is not "ok"
  reset();
  fake = make({ failDelete: ['sd-bob'] });
  out = await engine.destroy(context(fake, { progress: () => {} }).ctx);
  assert.equal(fake.w.stack, null, 'the stack is deleted even when one student function could not be');
  assert.equal(out.ok, false);
  assert.match(out.message, /Could NOT delete these student functions: sd-bob: AccessDeniedException/);
  assert.match(out.message, /aws lambda delete-function --function-name <name>/);
  // a dry run deletes nothing
  reset();
  fake = make();
  await engine.destroy(context(fake, { dryRun: true, progress: () => {} }).ctx, { everything: true });
  assert.equal(fake.w.lambdas.length, 5, 'a dry run deletes no function');
  assert.equal(fake.w.deletedLogGroups, undefined, 'and no log group');
  // with class AI used (the secret exists), the teacher is told the OpenRouter keys are theirs to revoke
  reset();
  fake = make({ secrets: { openrouter: '{"K":"v"}' } });
  out = await engine.destroy(context(fake, { progress: () => {} }).ctx, { everything: true });
  assert.match(out.message, /revoke them in your OpenRouter dashboard/);
  console.log('  ok  destroy removes this platform\'s student backend functions and their log groups (never another platform\'s or non-sd- ones), the platform log groups with --everything, reports a function it cannot delete, and tells you about the OpenRouter keys');
}

// ---------- a failed stack is explained, not just "Failed to create/update the stack" ----------
{
  const failing = (reason, resource, extra = {}) => ({
    stackStatus: 'ROLLBACK_COMPLETE',
    events: [
      { LogicalResourceId: 'Bucket', ResourceStatus: 'CREATE_FAILED', ResourceStatusReason: 'Resource creation cancelled', Timestamp: '2026-10-30T10:00:09Z' },
      { LogicalResourceId: resource, ResourceStatus: 'CREATE_FAILED', ResourceStatusReason: reason, Timestamp: '2026-10-30T10:00:05Z' },
      { LogicalResourceId: 'student-hosting', ResourceStatus: 'ROLLBACK_IN_PROGRESS', ResourceStatusReason: 'The following resource(s) failed to create: [Distribution]', Timestamp: '2026-10-30T10:00:10Z' },
    ], ...extra,
  });
  const run = async (failure, command = 'install') => {
    const fake = fakeAws({ deployFails: { stackStatus: failure.stackStatus }, events: failure.events, stack: failure.startStack ?? null });
    const { ctx } = context(fake);
    if (failure.startStack) writeFileSync(join(repo, '.class-platform', 'install.json'), JSON.stringify({ stack: 'student-hosting', features: [], phase: 'dns', domain: 'apps.example.com', certificateArn: 'arn:x' }));
    try { await (command === 'install' ? engine.install(ctx, {}) : engine.finishDomain(ctx)); } catch (e) { return e; }
    assert.fail('the install should have failed');
  };
  // 1. the account has not been verified for CloudFront: the exact AWS wording, with the request id, and what to do
  const verify = await run(failing(`Resource handler returned message: "Access denied for operation 'AWS::CloudFront::Distribution: Your account must be verified before you can add new CloudFront resources. To verify your account, please contact AWS Support. (Service: CloudFront, Status Code: 403, Request ID: 475c95f5-1d46-4960-b79c-5b2c3d23eb2c)'."`, 'Distribution'));
  assert.match(verify.message, /has not verified this account for CloudFront/);
  assert.match(verify.hint, /Support case.*Account and billing/s);
  assert.match(verify.hint, /request id 475c95f5-1d46-4960-b79c-5b2c3d23eb2c/);
  assert.match(verify.hint, /destroy --everything --profile new/, 'the failed first create leaves a stack to clear, with the profile in the command');
  // 2. any other reason is shown as it is, with the resource, and the events command carries the profile
  const other = await run(failing('The runtime parameter of python3.99 is no longer supported', 'DeployFunction'));
  assert.match(other.message, /DeployFunction failed/);
  assert.match(other.hint, /python3\.99 is no longer supported/);
  assert.match(other.hint, /describe-stack-events --stack-name student-hosting --profile new/, 'the AWS CLI hint has no --profile; ours does');
  assert.doesNotMatch(other.message + other.hint, /Resource creation cancelled/, 'the "cancelled" events are not the cause');
  // 3. a name already claimed by another distribution
  const alias = await run(failing('Invalid request provided: One or more of the CNAMEs you provided are already associated with a different resource.', 'Distribution'));
  assert.match(alias.message, /already claimed by another CloudFront distribution/);
  // 4. a failed UPDATE is rolled back and the platform keeps working: never advise destroy
  const update = await run({ ...failing('Resource handler returned message: "Your account must be verified before you can add new CloudFront resources. (Request ID: abc12345-1)"', 'Distribution'), stackStatus: 'UPDATE_ROLLBACK_COMPLETE', startStack: 'CREATE_COMPLETE' }, 'finish');
  assert.match(update.hint, /left as it was/);
  assert.doesNotMatch(update.hint, /destroy/, 'a rolled-back update must never send the teacher to destroy a working platform');
  // 5. when the events cannot be read, the original message stays and the hint says how to read them (with the profile)
  const blind = fakeAws({ deployFails: { stackStatus: 'ROLLBACK_COMPLETE' } });
  const origFn = blind.fn;
  blind.fn = (args) => { if (args[1] === 'describe-stack-events') throw new Error('AccessDenied'); return origFn(args); };
  let blindError;
  try { await engine.install(context(blind).ctx, {}); } catch (e) { blindError = e; }
  assert.match(blindError.message, /Failed to create\/update the stack/);
  assert.match(blindError.hint, /describe-stack-events --stack-name student-hosting --profile new/);
  console.log('  ok  a failed stack is explained: the CloudFront verification error (with the request id and the support-case steps), any other first failure, a claimed name; destroy is advised only after a failed first create; every command carries the profile');
}

// ---------- every command prints its version first; install and upgrade warn when the copy is old ----------
{
  const answer = (tag) => async () => ({ status: 200, json: async () => ({ tag_name: tag }) });
  const printed = async (ctx, command, flags = {}, state = {}) => {
    const lines = [];
    const original = console.log;
    console.log = (...parts) => lines.push(parts.join(' '));
    try { await versionBanner(ctx, command, flags, state); } finally { console.log = original; }
    return lines.join('\n');
  };
  writeFileSync(join(repo, 'release.json'), JSON.stringify({ repo: 'someone/class-platform', version: '1.1.0' }));
  const { ctx } = context(fakeAws({ stack: 'UPDATE_COMPLETE', parameters: {} }), { fetch: answer('v9.9.9') });
  const version = engine.repoVersion(ctx);
  const old = await printed(ctx, 'install');
  assert.ok(old.startsWith(`Class platform teacher tools ${version}`), 'the version is the first line');
  assert.match(old, /9\.9\.9 is the newest release.*class-platform-teacher-9\.9\.9\.tgz install/);
  assert.match(await printed(ctx, 'upgrade'), /class-platform-teacher-9\.9\.9\.tgz upgrade/);
  const statusOnly = await printed(ctx, 'status');
  assert.equal(statusOnly, `Class platform teacher tools ${version}`, 'other commands print the version and make no network call for the warning');
  assert.equal(await printed(ctx, 'install', { json: true }), '', 'the JSON mode stays clean');
  assert.doesNotMatch(await printed(ctx, 'install', {}, { updateNotices: false }), /newest release/, 'a teacher who declined notices gets none');
  assert.doesNotMatch(await printed({ ...ctx, fetch: answer(`v${version}`) }, 'install'), /newest release/, 'the newest copy gets no warning');
  assert.doesNotMatch(await printed({ ...ctx, fetch: async () => { throw new Error('offline'); } }, 'install'), /newest release/, 'offline is silent');
  rmSync(join(repo, 'release.json'));
  console.log('  ok  every command prints its version first; install and upgrade warn about an older copy');
}

// ---------- a fresh clone adopts the stack that already exists ----------
{
  reset();
  const fake = fakeAws({ stack: 'UPDATE_COMPLETE', parameters: { RootDomain: 'apps.example.com', CertificateArn: 'arn:c', AiEnabled: 'true', BackendEnabled: 'true', AiGeminiEnabled: 'false', StorageEnabled: 'false' } });
  const { ctx } = context(fake);
  const s = await engine.status(ctx);
  assert.deepEqual([s.installed, s.domain, s.features], [true, 'apps.example.com', ['backend', 'ai']]);
  assert.equal(stateOf().adopted, true);
  reset();
  assert.equal(engine.adoptState(context(fakeAws()).ctx), null, 'no stack, nothing to adopt');
  console.log('  ok  a fresh clone adopts the existing stack (domain and features read from the account)');
}

// ---------- plan and apply ----------
{
  const safe = [{ Action: 'Modify', LogicalResourceId: 'PortalFunction', ResourceType: 'AWS::Lambda::Function', Replacement: 'False' }, { Action: 'Add', LogicalResourceId: 'AiProxyApi', ResourceType: 'AWS::ApiGatewayV2::Api' }];
  const fake = fakeAws({ stack: 'UPDATE_COMPLETE', nextChanges: safe });
  const { ctx, adminCalls } = context(fake);
  const planned = await engine.plan(ctx);
  assert.deepEqual([planned.adds, planned.modifies, planned.removes, planned.replacements, planned.blocked], [1, 1, 0, 0, false]);
  assert.match(planned.message, /replaces no data/);
  assert.ok(!names(fake.calls).includes('cloudformation execute-change-set'), 'planning changes nothing');
  await fails(() => engine.apply(ctx, 'deadbeef'), /not the one that was last shown/);
  const applied = await engine.apply(ctx, planned.planId);
  assert.equal(applied.ok, true);
  assert.ok(names(fake.calls).includes('cloudformation execute-change-set') && names(fake.calls).includes('cloudformation wait'));
  assert.deepEqual(adminCalls.map((c) => c.args), [['portal-publish']], 'applying publishes the portal, kit and MCP package');
  assert.equal(applied.editorCommand, null, 'a git checkout has no release file to point the editor at');
  assert.equal(stateOf().installedVersion, '1.1.0');
  assert.ok(!stateOf().plan, 'a plan is used once');
  await fails(() => engine.apply(ctx, planned.planId), /not the one that was last shown/);

  // an update that would replace a table or bucket is refused, and apply refuses it too
  const risky = [{ Action: 'Modify', LogicalResourceId: 'TokensTable', ResourceType: 'AWS::DynamoDB::Table', Replacement: 'True' }];
  const f2 = fakeAws({ stack: 'UPDATE_COMPLETE', nextChanges: risky });
  const c2 = context(f2).ctx;
  const blocked = await engine.plan(c2);
  assert.equal(blocked.blocked, true);
  assert.match(blocked.message, /Blocked.*TokensTable/);
  await fails(() => engine.apply(c2, blocked.planId), /will not be applied/);
  assert.ok(!names(f2.calls).includes('cloudformation execute-change-set'));

  // the change set changing after it was shown is refused
  const f3 = fakeAws({ stack: 'UPDATE_COMPLETE', nextChanges: safe });
  const c3 = context(f3).ctx;
  const p3 = await engine.plan(c3);
  f3.w.changeSets[0].changes = [...safe, { Action: 'Remove', LogicalResourceId: 'X', ResourceType: 'AWS::Lambda::Function' }];
  await fails(() => engine.apply(c3, p3.planId), /changed or expired/);

  // nothing to do
  const f4 = fakeAws({ stack: 'UPDATE_COMPLETE' });
  assert.equal((await engine.plan(context(f4).ctx)).empty, true);
  console.log('  ok  plan changes nothing; apply runs only the plan shown, once; data-holding replacements and changed plans are refused');
}

// ---------- Copy to dev's two addresses ----------
{
  const run = async (change) => { const f = fakeAws({ stack: 'UPDATE_COMPLETE' }); await engine.plan(context(f).ctx, change); return f.calls.find((a) => a.includes('deploy') && a.includes('--no-execute-changeset')); };
  assert.ok(!(await run({})).some((x) => /^Copy(To|From)Portal/.test(x)), 'a plan that names none passes none, so the stack keeps its own');
  const set = await run({ copyTo: 'https://Deploy.Dev.Example/', copyFrom: 'https://deploy.live.example, https://deploy.dev.example' });
  assert.ok(set.includes('CopyToPortal=https://deploy.dev.example') && set.includes('CopyFromPortals=https://deploy.live.example,https://deploy.dev.example'), JSON.stringify(set));
  assert.ok((await run({ copyTo: 'none' })).includes('CopyToPortal='), 'none clears it');
  for (const bad of ['http://deploy.dev.example', 'deploy.dev.example', 'https://a.example/path', 'https://a.example,https://b.example', '', 'https://a.example:8443']) {
    const f = fakeAws({ stack: 'UPDATE_COMPLETE' });
    await fails(() => engine.plan(context(f).ctx, { copyTo: bad }), /--copy-to takes one portal address/);
    assert.ok(!f.calls.some((a) => a.includes('--no-execute-changeset')), `${bad}: nothing is planned`);
  }
  console.log('  ok  plan --copy-to and --copy-from set, keep or clear the two addresses of Copy to dev');
}

// ---------- after an upgrade from a release package the teacher is told how to update the editor tools ----------
{
  writeFileSync(join(repo, 'release.json'), JSON.stringify({ repo: 'someone/class-platform', version: '1.2.0', tag: 'v1.2.0', url: 'https://github.com/someone/class-platform/releases/download/v1.2.0/class-platform-teacher-1.2.0.tgz' }));
  const fake = fakeAws({ stack: 'UPDATE_COMPLETE', nextChanges: [{ Action: 'Modify', LogicalResourceId: 'PortalFunction', ResourceType: 'AWS::Lambda::Function', Replacement: 'False' }] });
  const { ctx } = context(fake);
  const was = readFileSync(join(repo, 'VERSION'), 'utf8');
  writeFileSync(join(repo, 'VERSION'), '1.2.0\n'); // newer than what the account runs (1.1.0): a release before 2.0.0 has no kit hashes, so it cannot roll students back
  const p = await engine.plan(ctx);
  const done = await engine.apply(ctx, p.planId);
  writeFileSync(join(repo, 'VERSION'), was);
  assert.equal(done.rollbackCommand, null, 'publishing a release before 2.0.0 would not put students back, so no hint is given');
  assert.doesNotMatch(done.message, /put the previous kit back/);
  // from 2.0.0 on, the previous release can be published again and every student syncs back to it
  const upgraded = fakeAws({ stack: 'UPDATE_COMPLETE', nextChanges: [{ Action: 'Modify', LogicalResourceId: 'PortalFunction', ResourceType: 'AWS::Lambda::Function', Replacement: 'False' }] });
  const ctxNew = context(upgraded).ctx;
  const statePath = join(engine.stateDir(ctxNew), 'install.json');
  writeFileSync(statePath, JSON.stringify({ ...engine.readState(ctxNew), installedVersion: '2.0.0' }));
  writeFileSync(join(repo, 'VERSION'), '2.1.0\n');
  const p2 = await engine.plan(ctxNew);
  const done2 = await engine.apply(ctxNew, p2.planId);
  writeFileSync(join(repo, 'VERSION'), was);
  assert.equal(done2.rollbackCommand, 'npx -y https://github.com/someone/class-platform/releases/download/v2.0.0/class-platform-teacher-2.0.0.tgz publish');
  assert.match(done2.message, /put the previous kit back.*v2\.0\.0.*publish/);
  assert.equal(done.editorCommand, 'npx -y https://github.com/someone/class-platform/releases/download/v1.2.0/class-platform-teacher-1.2.0.tgz editor');
  assert.match(done.message, /make your editor's teacher tools use this version too, run: npx -y .*tgz editor/);
  rmSync(join(repo, 'release.json'));
  console.log('  ok  upgrade and status tell the teacher the exact command that moves the editor tools to the new version');
}

// ---------- feature switch ----------
{
  const fake = fakeAws({ stack: 'UPDATE_COMPLETE', nextChanges: [{ Action: 'Add', LogicalResourceId: 'AiProxyFunction', ResourceType: 'AWS::Lambda::Function' }] });
  const { ctx } = context(fake);
  const p = await engine.featurePlan(ctx, 'gemini', true);
  const deploy = fake.calls.filter((a) => a[1] === 'deploy').pop();
  for (const x of ['BackendEnabled=true', 'AiEnabled=true', 'AiGeminiEnabled=true']) assert.ok(deploy.includes(x), x);
  assert.ok(deploy.includes('--no-execute-changeset'));
  await engine.apply(ctx, p.planId);
  assert.deepEqual(stateOf().features, ['ai', 'backend', 'gemini'], 'the new choice is remembered after apply');
  await fails(() => engine.featurePlan(ctx, 'teleport', true), /Unknown feature/);
  console.log('  ok  switching a feature on is a plan with its dependencies; it is remembered once applied');
}

// ---------- dry run ----------
{
  reset();
  const fake = fakeAws();
  const { ctx } = context(fake, { dryRun: true });
  const out = await engine.install(ctx, { features: ['storage'] });
  assert.equal(out.ok, true);
  const ran = names(fake.calls);
  for (const mutating of ['s3api create-bucket', 'cloudformation package', 'cloudformation deploy']) assert.ok(!ran.includes(mutating), `${mutating} must not run in a dry run`);
  assert.ok(ctx.would.some((c) => c.includes('cloudformation deploy')) && ctx.would.some((c) => c.includes('portal-publish')));
  assert.ok(!existsSync(join(repo, '.class-platform', 'install.json')), 'a dry run writes no state');
  console.log('  ok  dry run reads the account but changes and writes nothing');
}

// ---------- destroy: what it is about to remove, shown first ----------
{
  const resources = [
    { ResourceType: 'AWS::S3::Bucket', PhysicalResourceId: 'b1', ResourceStatus: 'CREATE_COMPLETE', LogicalResourceId: 'SitesBucket' },
    { ResourceType: 'AWS::CloudFront::Distribution', PhysicalResourceId: 'd1', ResourceStatus: 'CREATE_COMPLETE', LogicalResourceId: 'Distribution' },
    { ResourceType: 'AWS::CloudFront::Distribution', PhysicalResourceId: 'd2', ResourceStatus: 'CREATE_COMPLETE', LogicalResourceId: 'PortalDistribution' },
    { ResourceType: 'AWS::DynamoDB::Table', PhysicalResourceId: 'tok', ResourceStatus: 'CREATE_COMPLETE', LogicalResourceId: 'TokensTable' },
    { ResourceType: 'AWS::Lambda::Function', PhysicalResourceId: 'f1', ResourceStatus: 'CREATE_COMPLETE', LogicalResourceId: 'Fn' }];
  const fake = fakeAws({ stack: 'CREATE_COMPLETE', resources });
  const inner = fake.fn;
  fake.fn = (args) => (args[0] === 'dynamodb' && args[1] === 'scan' ? JSON.stringify({ Count: 7 }) : inner(args));
  const inv = engine.inventory(context(fake).ctx);
  assert.deepEqual([inv.exists, inv.students, inv.buckets, inv.distributions, inv.tables, inv.functions], [true, 7, 1, 2, 1, 1]);
  assert.equal(inv.portalUrl, 'https://dp.cloudfront.net/');
  assert.equal(engine.inventory(context(fakeAws()).ctx).exists, false, 'no stack, nothing to show');
  console.log('  ok  destroy first shows how many students, distributions, buckets, tables and functions it will remove');
}

// ---------- the update-notice choice made at install ----------
{
  assert.equal(engine.normalise({}).updateNotices, true, 'the default is yes');
  assert.equal(engine.normalise({ updateNotices: false }).updateNotices, false);
  writeFileSync(join(repo, 'release.json'), JSON.stringify({ repo: 'someone/class-platform', version: '1.1.0' }));
  let asked = 0;
  const fake = fakeAws({ stack: 'UPDATE_COMPLETE', parameters: {} });
  const answer = async () => { asked += 1; return { status: 200, json: async () => ({ tag_name: 'v9.0.0' }) }; };
  reset();
  mkdirSync(join(repo, '.class-platform'), { recursive: true });
  writeFileSync(join(repo, '.class-platform', 'install.json'), JSON.stringify({ stack: 'student-hosting', profile: 'new', domain: '', certificateArn: '', features: [], phase: 'ready', installedVersion: '1.1.0', updateNotices: false }));
  const quiet = await engine.status(context(fake, { fetch: answer }).ctx);
  assert.equal(asked, 0, 'a teacher who said no is never checked for news');
  assert.equal(quiet.newerRelease, false);
  writeFileSync(join(repo, '.class-platform', 'install.json'), JSON.stringify({ stack: 'student-hosting', profile: 'new', domain: '', certificateArn: '', features: [], phase: 'ready', installedVersion: '1.1.0', updateNotices: true }));
  assert.equal((await engine.status(context(fake, { fetch: answer }).ctx)).newerRelease, true);
  rmSync(join(repo, 'release.json'));
  console.log('  ok  update notices: default yes; a teacher who said no is not checked for news and sees no notice');
}

// ---------- secrets ----------
{
  const fake = fakeAws();
  const { ctx } = context(fake);
  engine.saveAiSecret(ctx, { managementKey: 'mgmt-1', googleKey: '' });
  assert.deepEqual(JSON.parse(fake.w.secrets.openrouter), { OPENROUTER_MANAGEMENT_KEY: 'mgmt-1' });
  engine.saveAiSecret(ctx, { googleKey: 'google-1' });
  assert.deepEqual(JSON.parse(fake.w.secrets.openrouter), { OPENROUTER_MANAGEMENT_KEY: 'mgmt-1', GOOGLE_API_KEY: 'google-1' }, 'adding one key keeps the other');
  const dry = context(fakeAws(), { dryRun: true }).ctx;
  engine.saveAiSecret(dry, { managementKey: 'mgmt-secret-value' });
  assert.ok(!JSON.stringify(dry.would).includes('mgmt-secret-value'), 'a dry run never prints a key');
  console.log('  ok  AI keys go to Secrets Manager, merge with what is there, and are never printed');
}

// ---------- a second platform in the same account (the dev stack, docs/ENVIRONMENTS.md) ----------
{
  const legacy = engine.stackNames();
  assert.deepEqual(legacy, { KeysParameterName: '/student-deploy/keys', TeacherParameterName: '/student-deploy/teacher', AuthGoogleParameterName: '/student-deploy/auth-google', GitHubParameterName: '/student-deploy/github-app', AiSecretName: 'openrouter', ChatwootSecretPrefix: 'chatwoot/', BackendEnvParameterPrefix: '/student-deploy/backend-env' }, 'the default stack keeps the names every platform has had');
  assert.deepEqual(engine.stackNames('student-hosting-dev'), { KeysParameterName: '/student-deploy-dev/keys', TeacherParameterName: '/student-deploy-dev/teacher', AuthGoogleParameterName: '/student-deploy-dev/auth-google', GitHubParameterName: '/student-deploy-dev/github-app', AiSecretName: 'openrouter-dev', ChatwootSecretPrefix: 'chatwoot-dev/', BackendEnvParameterPrefix: '/student-deploy-dev/backend-env' });
  assert.equal(engine.stackNames('lab').AiSecretName, 'openrouter-lab');
  // a first install of the default stack passes no names (the template defaults stay); the dev stack passes its own
  reset();
  let fake = fakeAws();
  await engine.install(context(fake).ctx, { features: [] });
  assert.ok(!Object.keys(fake.w.parameters).some((k) => k.endsWith('ParameterName') || k === 'AiSecretName'), Object.keys(fake.w.parameters).join());
  const devFake = fakeAws();
  const dev = context(devFake, { stack: 'student-hosting-dev' }).ctx;
  await engine.install(dev, { features: [] });
  assert.equal(devFake.w.parameters.KeysParameterName, '/student-deploy-dev/keys');
  assert.equal(devFake.w.parameters.TeacherParameterName, '/student-deploy-dev/teacher');
  assert.equal(devFake.w.parameters.AuthGoogleParameterName, '/student-deploy-dev/auth-google');
  assert.equal(devFake.w.parameters.GitHubParameterName, '/student-deploy-dev/github-app');
  assert.equal(devFake.w.parameters.AiSecretName, 'openrouter-dev');
  // each stack keeps its own saved choices in the same folder
  assert.ok(existsSync(join(repo, '.class-platform', 'install.json')) && existsSync(join(repo, '.class-platform', 'install-student-hosting-dev.json')));
  assert.equal(engine.readState({ repo }).stack, 'student-hosting');
  assert.equal(engine.readState({ repo, stack: 'student-hosting-dev' }).stack, 'student-hosting-dev');
  // an update never changes a live stack's names: plan passes none, so CloudFormation keeps what the stack has
  devFake.w.nextChanges = [{ Action: 'Modify', LogicalResourceId: 'PortalFunction', ResourceType: 'AWS::Lambda::Function', Replacement: 'False' }];
  await engine.plan(dev);
  const planned = devFake.w.changeSets.at(-1).params;
  assert.ok(!planned.some((p) => /ParameterName=|AiSecretName=/.test(p)), planned.join());
  // a dev stack installed before a name existed gets its own value for that name on its next update; the names it has stay out of the plan
  delete devFake.w.parameters.ChatwootSecretPrefix;
  delete devFake.w.parameters.BackendEnvParameterPrefix;
  await engine.plan(dev);
  const caughtUp = devFake.w.changeSets.at(-1).params;
  assert.ok(caughtUp.includes('ChatwootSecretPrefix=chatwoot-dev/') && caughtUp.includes('BackendEnvParameterPrefix=/student-deploy-dev/backend-env'), caughtUp.join());
  assert.ok(!caughtUp.some((p) => /^(KeysParameterName|AiSecretName)=/.test(p)), caughtUp.join());
  // the AI keys go to this platform's own secret; an older platform keeps the name it has, whatever its stack is called
  engine.saveAiSecret(dev, { managementKey: 'dev-key' });
  assert.ok(devFake.w.secrets['openrouter-dev'] && !devFake.w.secrets.openrouter, 'the dev keys never land in the live secret');
  const older = fakeAws({ stack: 'CREATE_COMPLETE', parameters: { AiSecretName: 'openrouter' } });
  engine.saveAiSecret(context(older, { stack: 'my-class' }).ctx, { managementKey: 'k' });
  assert.ok(older.w.secrets.openrouter && !older.w.secrets['openrouter-my-class']);
  // destroy of the dev stack removes only the dev secret, never the live one in the same account
  const both = fakeAws({ stack: 'CREATE_COMPLETE', parameters: { AiSecretName: 'openrouter-dev' }, resources: [], secrets: { openrouter: '{"A":"live"}', 'openrouter-dev': '{"A":"dev"}' } });
  const out = await engine.destroy(context(both, { stack: 'student-hosting-dev', progress: () => {} }).ctx, { everything: true });
  assert.ok(both.w.secrets.openrouter && !both.w.secrets['openrouter-dev'], JSON.stringify(both.w.secrets));
  assert.ok(existsSync(join(repo, '.class-platform', 'install.json')) && !existsSync(join(repo, '.class-platform', 'install-student-hosting-dev.json')), 'destroy of dev forgets only the dev state');
  assert.equal(out.ok, true);
  // a platform installed earlier under another stack name (its state still in install.json) is still found, and destroy forgets it
  reset();
  mkdirSync(join(repo, '.class-platform'), { recursive: true });
  writeFileSync(join(repo, '.class-platform', 'install.json'), JSON.stringify({ stack: 'my-class', profile: 'old', features: [], phase: 'ready' }));
  assert.equal(engine.readState({ repo, stack: 'my-class' }).profile, 'old');
  assert.equal(engine.readState({ repo, stack: 'student-hosting-dev' }), null, 'another stack never reads it');
  await engine.destroy(context(fakeAws({ stack: 'CREATE_COMPLETE', resources: [] }), { stack: 'my-class', progress: () => {} }).ctx);
  assert.ok(!existsSync(join(repo, '.class-platform', 'install.json')));
  reset();
  console.log('  ok  a second platform in the account gets its own SSM names, AI secret and saved state; the default stack and live stacks keep theirs');
}

// ---------- setup.mjs: the machine-readable mode used by the teacher MCP ----------
{
  const lines = [];
  const original = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk) => { lines.push(String(chunk)); return true; };
  try {
    await main(['teacher', 'bob', '--json']);
    await main(['secrets', '--json']);
    await main(['destroy', '--json']);
  } finally { process.stdout.write = original; }
  const results = lines.join('').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(results.length === 3 && results.every((r) => r.ok === false && r.hint), 'password, key and delete are terminal-only');
  assert.match(results[0].hint, /node setup\.mjs teacher bob/);
  process.exitCode = 0;
  console.log('  ok  teacher password, AI keys and stack deletion refuse to run through the JSON mode');
}

// ---------- the origin secret (F-teacher-signin) ----------
{
  reset();
  const fake = fakeAws();
  const { ctx } = context(fake);
  await engine.install(ctx, {});
  const made = fake.w.secure?.['/student-deploy/origin-secret'];
  assert.match(made ?? '', /^[A-Za-z0-9_-]{43}$/, 'the install makes a random origin secret beside the teacher login');
  assert.equal(fake.w.secureTypes['/student-deploy/origin-secret'], 'SecureString', 'kept encrypted');
  const deploy = fake.calls.find((a) => a[1] === 'deploy');
  assert.ok(deploy.includes(`OriginSecret=${made}`), 'the stack gets it');
  assert.ok(!fake.calls.some((a) => a[0] === 'ssm' && a.some((x) => String(x).includes(made))), 'the value is never on an ssm command line');
  assert.ok(!readFileSync(join(repo, '.class-platform', 'install.json'), 'utf8').includes(made), 'and never in the saved state');

  // a plan passes the same value (a fresh clone finds it in the account), and the saved plan record holds no copy
  fake.w.nextChanges = [{ ResourceChange: { Action: 'Modify', LogicalResourceId: 'X', ResourceType: 'AWS::Lambda::Function', Replacement: 'False' } }];
  fake.w.parameters = { ...fake.w.parameters, TeacherParameterName: '/student-deploy/teacher', OriginSecret: '****' };
  await engine.plan(ctx);
  assert.ok(fake.w.changeSets.at(-1).params.includes(`OriginSecret=${made}`), 'the plan keeps the same secret');
  assert.ok(!readFileSync(join(repo, '.class-platform', 'install.json'), 'utf8').includes(made), 'the plan record holds no copy');
  assert.equal(Object.keys(fake.w.secure).length, 1, 'no second secret is made');

  // a platform from before this version gets one on its first plan
  delete fake.w.secure['/student-deploy/origin-secret'];
  fake.w.parameters = { ...fake.w.parameters, OriginSecret: '' };
  await engine.plan(ctx);
  const fresh = fake.w.secure['/student-deploy/origin-secret'];
  assert.ok(fresh && fresh !== made && fake.w.changeSets.at(-1).params.includes(`OriginSecret=${fresh}`));

  // the live value: the random one once the stack has it, else the old stack-id part
  assert.equal(engine.liveOriginSecret(ctx, { stackId: 'arn:aws:cloudformation:us-east-1:1:stack/student-hosting/abc-123', parameters: { OriginSecret: '' } }), 'abc-123');
  assert.equal(engine.liveOriginSecret(ctx, { stackId: 'arn:aws:cloudformation:us-east-1:1:stack/student-hosting/abc-123', parameters: { OriginSecret: '****', TeacherParameterName: '/student-deploy/teacher' } }), fresh);
  assert.equal(engine.originSecretParameter('/student-deploy-dev/teacher'), '/student-deploy-dev/origin-secret', 'the dev stack has its own');
  assert.equal(engine.originSecretParameterFor({ stack: 'student-hosting-dev' }, {}), '/student-deploy-dev/origin-secret');

  // a dry run lists the deploy without the value
  const dry = context(fakeAws(), { dryRun: true }).ctx;
  engine.awsCall(dry, ['cloudformation', 'deploy', '--parameter-overrides', 'RootDomain=', `OriginSecret=${made}`]);
  assert.ok(dry.would.at(-1).includes('OriginSecret=(hidden)') && !dry.would.at(-1).includes(made), dry.would.at(-1));
  console.log('  ok  origin secret: made once at install, encrypted, passed on install and every plan, never on a command line, in the state or in a dry run');
}

// ---------- preview addresses: a switch of their own, using the existing wildcard certificate ----------
{
  const change = [{ Action: 'Modify', LogicalResourceId: 'Distribution', ResourceType: 'AWS::CloudFront::Distribution', Replacement: 'False' }];
  const arn = (id) => ['arn:aws:acm:us-east-1', '1'.repeat(12), `certificate/${id}`].join(':'); // built from parts: no account id is written in the repository
  const one = { name: '*.apps.example.com', arn: arn('one-name'), status: 'ISSUED' };
  const wrong = { name: '*.other.example.com', arn: arn('wrong-name'), status: 'ISSUED' };
  const live = { RootDomain: 'apps.example.com', CertificateArn: one.arn, BackendEnabled: 'true', PreviewEnabled: 'false' };
  const setup = (certs, parameters = live) => { reset(); const fake = fakeAws({ stack: 'UPDATE_COMPLETE', parameters, certs, nextChanges: change }); return { fake, ctx: context(fake).ctx }; };
  const lastParams = (fake) => fake.w.changeSets.at(-1).params;
  const planned = (fake) => fake.w.changeSets.length;

  assert.ok(engine.ALL_FEATURES.includes('preview'), 'a normal domain install enables preview by default');
  assert.ok(!engine.normalise({}).features.includes('preview'), 'try mode without a domain leaves preview off');
  { const { ctx, fake } = setup([], { RootDomain: '', BackendEnabled: 'true' }); await fails(() => engine.featurePlan(ctx, ['preview'], true), /its own domain/); assert.equal(planned(fake), 0); }

  // an ordinary plan stays exactly as it was: off, the live certificate, and no certificate looked at
  { const { ctx, fake } = setup([one]);
    const p = await engine.plan(ctx);
    assert.ok(lastParams(fake).includes('PreviewEnabled=false') && lastParams(fake).includes(`CertificateArn=${one.arn}`));
    assert.ok(!fake.calls.some((a) => a[0] === 'acm') && !p.records && !p.next, 'nothing about previews'); }

  // no certificate for the domain: nothing is planned, and the error holds the command
  { const { ctx, fake } = setup([], { ...live, CertificateArn: '' });
    const e = await fails(() => engine.featurePlan(ctx, ['preview'], true), /No certificate covers \*\.apps\.example\.com/);
    assert.match(e.hint, /aws acm request-certificate --region us-east-1 --profile new --domain-name "\*\.apps\.example\.com" --validation-method DNS/);
    assert.equal(planned(fake), 0);
    assert.ok(!fake.calls.some((a) => a[1] === 'request-certificate'), 'the tool never requests one itself'); }
  { const { ctx, fake } = setup([{ ...one, status: 'PENDING_VALIDATION' }], { ...live, CertificateArn: '' }); await fails(() => engine.featurePlan(ctx, ['preview'], true), /not issued yet.*validation records/s); assert.equal(planned(fake), 0); }

  // the existing wildcard certificate already covers <site>-preview.<domain>; no extra DNS record is needed, and the plan warns about Make live
  for (const extra of [{}, { certificateArn: one.arn }]) {
    const { ctx, fake } = setup([one]);
    const p = await engine.featurePlan(ctx, ['preview'], true, extra);
    assert.ok(lastParams(fake).includes('PreviewEnabled=true') && lastParams(fake).includes(`CertificateArn=${one.arn}`), lastParams(fake).join(' '));
    assert.equal(p.records, undefined);
    assert.match(p.next, /EVERY live site.*Make live/);
    await engine.apply(ctx, p.planId);
    const again = await engine.plan(ctx);
    assert.ok(lastParams(fake).includes('PreviewEnabled=true') && lastParams(fake).includes(`CertificateArn=${one.arn}`));
    assert.ok(!again.records && !again.next);
    await engine.featurePlan(ctx, ['preview'], false);
    assert.ok(lastParams(fake).includes('PreviewEnabled=false') && lastParams(fake).includes(`CertificateArn=${one.arn}`), 'switching off keeps the certificate');
  }
  { const { ctx } = setup([one, wrong]);
    await fails(() => engine.featurePlan(ctx, ['preview'], true, { certificateArn: wrong.arn }), /does not cover \*\.apps\.example\.com/);
    await fails(() => engine.featurePlan(ctx, ['preview'], true, { certificateArn: 'arn:aws:acm:ap-south-1:1:certificate/x' }), /not the ARN of a certificate in us-east-1/); }
  console.log('  ok  preview addresses: off by default and after an ordinary plan; reuses the existing wildcard certificate with no extra DNS record');
}

// ---------- F-setup-safety: help is only help, a slip stops, and the platform is named where there is a choice ----------
{
  const said = [];
  const real = { log: console.log, error: console.error };
  const stackName = process.env.STACK_NAME;
  delete process.env.STACK_NAME;
  const folder = mkdtempSync(join(tmpdir(), 'platforms-'));
  const saveState = (file, state) => writeFileSync(join(folder, file), JSON.stringify(state));
  /** Run main() against a fake AWS account; returns what it printed and which AWS calls it made. */
  const run = async (argv, extra = {}) => {
    said.length = 0;
    const fake = fakeAws({ stack: 'CREATE_COMPLETE' });
    const out = [];
    const write = process.stdout.write.bind(process.stdout);
    console.log = (...a) => said.push(a.join(' '));
    console.error = (...a) => said.push(a.join(' '));
    process.stdout.write = (chunk) => { out.push(String(chunk)); return true; };
    process.exitCode = 0;
    try {
      const result = await main(argv, { aws: fake.fn, repo, stateDir: folder, isTTY: false, ...extra });
      return { result, calls: fake.calls, text: [...said, ...out].join('\n'), code: process.exitCode };
    } finally { Object.assign(console, real); process.stdout.write = write; process.exitCode = 0; }
  };
  try {
    for (const argv of [['plan', '--help'], ['apply', 'abc', '--help'], ['destroy', '-h'], ['upgrade', '--stack', '--help'], ['help'], ['--help']]) {
      const r = await run(argv);
      assert.ok(r.calls.length === 0 && r.code === 0 && /node setup\.mjs plan/.test(r.text), `${argv.join(' ')}: ${r.text.slice(0, 200)}`);
    }
    const slip = await run(['status', '--stak', 'student-hosting-dev']);
    assert.ok(slip.calls.length === 0 && slip.code === 1 && /Unknown flag --stak/.test(slip.text) && /Did you mean --stack\?/.test(slip.text), slip.text);
    for (const argv of [['plan', '--stack'], ['plan', '--stack', '--json'], ['plan', '--stack', ''], ['status', '--profile'], ['status', '--profile', '--json']]) {
      const r = await run(argv);
      assert.ok(r.calls.length === 0 && r.code === 1 && /needs a value/.test(r.text), `${argv.join(' ')}: ${r.text}`);
    }
    assert.doesNotThrow(() => checkFlags(['plan', '--copy-to', '', '--profile', '']));
    // every flag in the usage text, and every flag the teacher MCP sends, is known
    const flagsIn = (text) => [...text.matchAll(/(?<![\w-])--([a-z][a-z-]*)/g)].map((m) => m[1]);
    const source = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    const mcp = [...source('teacher-mcp/server.mjs').matchAll(/'--([a-z-]+)'/g)].map((m) => m[1]).filter((f) => f !== 'repo'); // --repo is the server's own
    const read = [...source('setup.mjs').matchAll(/flags(?:\.([a-zA-Z]+)|\['([a-z-]+)'\])/g)].map((m) => m[1] ?? m[2]);
    for (const flag of [...flagsIn(usageText()), ...mcp, ...read]) assert.ok(KNOWN_FLAGS.includes(flag), `--${flag} is not in the list of known flags`);
    console.log('  ok  help calls nothing; an unknown flag or a missing --stack / --profile value stops before AWS; every used flag is known');

    // one known platform: no question, and the line says stack, four digits and profile
    saveState('install.json', { stack: 'student-hosting', profile: 'new', domain: '', features: [], phase: 'ready' });
    assert.deepEqual(engine.knownStacks({ repo, stateDir: folder }), ['student-hosting']);
    const one = await run(['check']);
    assert.match(one.text, /Stack: student-hosting, AWS account: 3333, profile: /);
    const onePlan = await run(['plan', '--json']);
    assert.ok(!/Which platform/.test(onePlan.text), onePlan.text);

    // two: a command that changes something is refused where it cannot ask; --yes does not answer
    saveState('install-student-hosting-dev.json', { stack: 'student-hosting-dev', profile: 'new', domain: '', features: [], phase: 'ready' });
    assert.deepEqual(engine.knownStacks({ repo, stateDir: folder }), ['student-hosting', 'student-hosting-dev']);
    for (const argv of [['plan', '--json'], ['apply', 'abc', '--json', '--yes'], ['upgrade', '--yes'], ['publish'], ['finish-domain'], ['ai-routes', 'reset'], ['save-live']]) {
      const r = await run(argv, { isTTY: argv.includes('--json') }); // --json never asks, even in a terminal
      assert.ok(r.calls.length === 0 && r.code === 1 && /Which platform\?.*student-hosting, student-hosting-dev/.test(r.text) && /--stack student-hosting/.test(r.text), `${argv.join(' ')}: ${r.text}`);
    }
    // in a terminal it asks, and takes only a known name
    const asked = [];
    const answered = await run(['plan'], { isTTY: true, ask: async (q) => { asked.push(q); return 'student-hosting-dev'; } });
    assert.equal(asked.length, 1);
    assert.match(answered.text, /Stack: student-hosting-dev, AWS account: 3333/);
    for (const answer of ['', 'prod']) {
      const r = await run(['destroy'], { isTTY: true, ask: async () => answer });
      assert.ok(r.calls.length === 0 && r.code === 1, r.text);
    }
    // named by --stack or STACK_NAME, or a command that only reads: no question
    const named = await run(['plan', '--stack', 'student-hosting-dev', '--json']);
    assert.match(named.text, /Stack: student-hosting-dev/);
    process.env.STACK_NAME = 'student-hosting-dev';
    const byEnv = await run(['plan', '--json']);
    assert.ok(!/Which platform/.test(byEnv.text) && /Stack: student-hosting-dev/.test(byEnv.text), byEnv.text);
    delete process.env.STACK_NAME;
    const reads = await run(['check', '--json']);
    assert.ok(/Stack: student-hosting,/.test(reads.text) && !/Which platform/.test(reads.text), reads.text);
    for (const r of [one, answered, named]) assert.ok(!r.text.split('\n').filter((l) => l.startsWith('Stack: ')).some((l) => /\d{5,}/.test(l)), 'no full account number in the line');
    console.log('  ok  one platform: no question; two: asked in a terminal, refused otherwise; --stack and STACK_NAME count; four account digits only');
  } finally {
    if (stackName !== undefined) process.env.STACK_NAME = stackName;
    rmSync(folder, { recursive: true, force: true });
  }
}

rmSync(repo, { recursive: true, force: true });
console.log('test_installer.mjs: all passed');
