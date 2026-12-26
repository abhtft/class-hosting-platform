// The installer engine: everything `node setup.mjs` and the teacher MCP do, as small functions that take a context and return plain data.
// Nothing here prompts or prints on its own (the context's `say` and `ask` do), so the same code serves a wizard, an editor tool and tests.
//
// What it needs on the teacher's computer: Node, the AWS CLI with working credentials, and an AWS account. No SAM CLI (the Lambda code is plain
// Python in one folder, so `aws cloudformation package` + `deploy` is enough).
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { chatwootChecks, runVerify } from './verify.mjs';

export const REGION = 'us-east-1'; // CloudFront certificates must live here, so the whole stack does
export const STATEFUL = new Set(['AWS::DynamoDB::Table', 'AWS::S3::Bucket', 'AWS::SSM::Parameter', 'AWS::SecretsManager::Secret', 'AWS::CloudFront::Distribution']);
// every feature is installed by default; each stays OFF for every student until the teacher switches it on for that student
export const FEATURES = { backend: 'BackendEnabled', ai: 'AiEnabled', gemini: 'AiGeminiEnabled', storage: 'StorageEnabled', knowledge: 'KnowledgeEnabled', traces: 'TracesEnabled', worker: 'WorkerEnabled', connector: 'ConnectorEnabled', leads: 'LeadsEnabled', preview: 'PreviewEnabled' };
export const ALL_FEATURES = ['backend', 'ai', 'gemini', 'storage', 'knowledge', 'traces', 'customdomains', 'preview']; // the compute worker (a machine that costs money while on) is never part of "everything": it is asked for with --enable worker. The Claude connector is opt-in too (--enable connector): it is a new way to sign in. Lead analytics is opt-in (--enable leads): it is a public form endpoint. Preview addresses (<site>-preview.<domain>) are on by default when the platform has its own domain (and off in try mode).
export const FEATURE_NAMES = [...Object.keys(FEATURES), 'customdomains']; // customdomains has three parameters (ids), not one true/false
const NEEDS = { ai: ['backend'], gemini: ['backend', 'ai'], storage: ['backend'], knowledge: ['backend'], traces: ['backend'], customdomains: ['backend'] };
const STACK_RE = /^[A-Za-z][A-Za-z0-9-]{0,40}$/;
export const DEFAULT_STACK = 'student-hosting';

/**
 * The names of what one platform keeps OUTSIDE its stack's own resources: the SSM parameters (keys, teacher, Google sign-in, GitHub App) and the AI secret.
 * The default stack keeps the names every platform has had, so a live platform never changes. Any other stack gets its own, so a second platform in the
 * same account (for example the dev stack "student-hosting-dev", docs/ENVIRONMENTS.md) cannot read or overwrite the first one's keys:
 * "student-hosting-dev" gives /student-deploy-dev/... and openrouter-dev; "lab" gives /student-deploy-lab/... and openrouter-lab.
 */
export function stackNames(stack = DEFAULT_STACK) {
  const legacy = stack === DEFAULT_STACK;
  const suffix = legacy ? '' : (stack.startsWith(`${DEFAULT_STACK}-`) && stack.length > DEFAULT_STACK.length + 1 ? stack.slice(DEFAULT_STACK.length + 1) : stack);
  const root = legacy ? '/student-deploy' : `/student-deploy-${suffix}`;
  return { KeysParameterName: `${root}/keys`, TeacherParameterName: `${root}/teacher`, AuthGoogleParameterName: `${root}/auth-google`,
    GitHubParameterName: `${root}/github-app`, AiSecretName: legacy ? 'openrouter' : `openrouter-${suffix}`, ChatwootSecretPrefix: legacy ? 'chatwoot/' : `chatwoot-${suffix}/`,
    BackendEnvParameterPrefix: `${root}/backend-env` };
}

/** The AI secret this platform reads: the live stack's own name when there is a stack (older platforms keep "openrouter" whatever the stack is called), else the name a new install would give it. */
export function aiSecretName(ctx) {
  try { const live = stackOutputs(ctx).parameters.AiSecretName; if (live) return live; } catch { /* no stack yet */ }
  return stackNames(ctx.stack).AiSecretName;
}
const DOMAIN_RE = /^(?=.{4,100}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;
const MUTATING = /^(create|put|delete|request|execute|update|remove|empty|import|tag)-|^batch-write|^(mb|rb|rm|sync|cp|package|deploy|wait)$/;

export class InstallError extends Error {
  constructor(message, hint) { super(message); this.hint = hint; }
}

// ---------- the aws command ----------
/** The real runner: the AWS CLI with the chosen profile. Throws an Error with the CLI's own message. */
export function realAws({ profile, region = REGION, exec = execFileSync } = {}) {
  return (args) => {
    const full = [...args, '--region', region, ...(profile ? ['--profile', profile] : [])];
    try {
      return exec('aws', full, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      if (e.code === 'ENOENT') throw new InstallError('The AWS CLI is not installed.', 'Install it from https://aws.amazon.com/cli/ and run `aws configure`.');
      throw new InstallError(String(e.stderr || e.message).trim().split('\n').slice(-4).join('\n'));
    }
  };
}

/** AWS CloudShell is the terminal built into the AWS console: already signed in as the teacher, so no profile or key is needed there. */
export const inCloudShell = () => process.env.AWS_EXECUTION_ENV === 'CloudShell';

export const isMutating = (args) => MUTATING.test(args[1] ?? '') || (args[0] === 'cloudformation' && ['package', 'deploy'].includes(args[1]));

/** Run an AWS call. In a dry run anything that would change something is only reported. */
export function awsCall(ctx, args, { json = false } = {}) {
  if (ctx.dryRun && isMutating(args)) {
    ctx.would.push(`aws ${args.map(hideSecrets).join(' ')}`);
    return json ? {} : '';
  }
  const out = ctx.aws(json ? [...args, '--output', 'json'] : args);
  return json ? (out.trim() ? JSON.parse(out) : {}) : out;
}

const call = awsCall;

/** A dry run lists the commands it would run: never with the origin secret in them. */
const hideSecrets = (arg) => (String(arg).startsWith('OriginSecret=') && arg !== 'OriginSecret=' ? 'OriginSecret=(hidden)' : arg);

// ---------- the origin secret ----------
// CloudFront sends a secret header (x-origin-secret) to the platform's APIs, so they can trust the visitor address it passes and refuse a teacher
// login that skips CloudFront (F-teacher-signin, docs/SECURITY.md). Older platforms used part of the stack id, which anyone who sees an ARN can
// read. The installer now makes a random one, keeps it in an encrypted SSM parameter beside the teacher login (so a fresh clone finds it again),
// and passes it as the NoEcho parameter OriginSecret on install and on every plan. Other deploys leave it out, so CloudFormation keeps its value.
export const originSecretParameter = (teacherParam) => String(teacherParam).replace(/\/teacher$/, '/origin-secret');

/** The parameter that holds this stack's origin secret: beside the live stack's teacher login, else where a new install would put it. */
export function originSecretParameterFor(ctx, liveParameters = {}) {
  return originSecretParameter(liveParameters.TeacherParameterName || stackNames(ctx.stack).TeacherParameterName);
}

/** Read the secret (null when there is none yet). */
export function readOriginSecret(ctx, name) {
  try {
    const value = call(ctx, ['ssm', 'get-parameter', '--name', name, '--with-decryption'], { json: true }).Parameter?.Value;
    return value && /^[A-Za-z0-9_-]{32,128}$/.test(value) ? value : null;
  } catch (e) {
    if (/ParameterNotFound/.test(e.message)) return null;
    throw e;
  }
}

/** The origin secret, made once (32 random bytes) and then kept. The value goes through a private file, never the command line. */
export function ensureOriginSecret(ctx, name) {
  const found = readOriginSecret(ctx, name);
  if (found) return found;
  const value = randomBytes(32).toString('base64url');
  if (ctx.dryRun) { ctx.would.push(`aws ssm put-parameter --name ${name} --type SecureString (a new random origin secret, value hidden)`); return value; }
  const dir = mkdtempSync(join(tmpdir(), 'cp-origin-'));
  const file = join(dir, 'parameter.json');
  try {
    writeFileSync(file, JSON.stringify({ Name: name, Type: 'SecureString', Overwrite: false, Value: value }), { mode: 0o600 }); // never replaces one made meanwhile
    call(ctx, ['ssm', 'put-parameter', '--cli-input-json', `file://${file.replace(/\\/g, '/')}`]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  return readOriginSecret(ctx, name) ?? value;
}

/** The secret the live stack sends now: the random one once OriginSecret is set (CloudFormation shows a NoEcho value as ****), else the stack-id part. */
export function liveOriginSecret(ctx, live) {
  if (live.parameters?.OriginSecret) {
    const value = readOriginSecret(ctx, originSecretParameterFor(ctx, live.parameters));
    if (value) return value;
  }
  return String(live.stackId ?? '').split('/')[2] ?? '';
}

// ---------- configuration ----------
/** Where the install state lives: next to the clone, or (when run from the npm package, whose folder is a read-only cache) in the teacher's home folder. */
export const stateDir = (ctx) => ctx.stateDir ?? (existsSync(join(ctx.repo, '.packaged')) ? (process.env.CLASS_PLATFORM_TEACHER_HOME || join(homedir(), '.class-platform-teacher')) : join(ctx.repo, '.class-platform'));
// One file per platform: the default stack keeps install.json; any other stack (for example the dev stack) has install-<stack>.json beside it, so a plan
// or apply with --stack never reads, or overwrites, another platform's saved choices from the same folder.
export const statePath = (ctx) => join(stateDir(ctx), !ctx.stack || ctx.stack === DEFAULT_STACK ? 'install.json' : `install-${ctx.stack}.json`);

const legacyPath = (ctx) => join(stateDir(ctx), 'install.json');
/** The saved state of THIS stack. A platform installed under another stack name before each stack had its own file is still found in install.json. */
const legacyStateOf = (ctx) => { try { const old = JSON.parse(readFileSync(legacyPath(ctx), 'utf8')); return old?.stack === ctx.stack ? old : null; } catch { return null; } };

export function readState(ctx) {
  try { return JSON.parse(readFileSync(statePath(ctx), 'utf8')); } catch { if (ctx.stack && ctx.stack !== DEFAULT_STACK) return legacyStateOf(ctx); return null; }
}

function writeState(ctx, state) {
  if (ctx.dryRun) return;
  mkdirSync(stateDir(ctx), { recursive: true });
  writeFileSync(statePath(ctx), `${JSON.stringify(state, null, 2)}\n`);
}

/** A fresh clone has no saved state. If the stack exists in the account, rebuild the state from it (parameters tell the domain and features). */
/** The custom-domain ids a stack's parameters carry, or null when custom domains are not set up. */
export const tenantFromParameters = (p) => (p.TenantDistributionId ? { distributionId: p.TenantDistributionId, connectionGroupId: p.ConnectionGroupId || '', routingEndpoint: p.RoutingEndpoint || '' } : null);

const featuresFromParameters = (p, tenant) => [...Object.entries(FEATURES).filter(([, name]) => p[name] === 'true').map(([f]) => f), ...(tenant ? ['customdomains'] : [])].sort();
const liveComplete = (found) => Boolean(found.status) && /COMPLETE$/.test(found.status) && !/ROLLBACK|DELETE/.test(found.status);

export function adoptState(ctx) {
  const known = readState(ctx);
  if (known) return known;
  let found;
  try { found = stackOutputs(ctx); } catch { return null; }
  if (!liveComplete(found)) return null;
  const p = found.parameters;
  const tenant = tenantFromParameters(p);
  const features = featuresFromParameters(p, tenant);
  const state = { stack: ctx.stack, profile: ctx.profile, domain: p.RootDomain || '', certificateArn: p.CertificateArn || '', features, tenant, phase: 'ready', installedVersion: null, adopted: true };
  writeState(ctx, state);
  return state;
}

/**
 * What a plan starts from. The saved state only records what an earlier run chose; once the install is finished the live stack is the truth.
 * A state file left by another account or profile (the stack name is the same, "student-hosting") must never switch features off and so plan the
 * removal of a live platform's backend, AI or storage: when the live stack's features or domain differ from the saved ones, the live stack wins.
 */
export function currentState(ctx) {
  const known = readState(ctx);
  if (!known || known.phase !== 'ready') return adoptState(ctx);
  let found;
  try { found = stackOutputs({ ...ctx, stack: known.stack }); } catch { return known; }
  if (!liveComplete(found)) return known;
  const p = found.parameters;
  const tenant = tenantFromParameters(p);
  const features = featuresFromParameters(p, tenant);
  const domain = p.RootDomain || '';
  if (JSON.stringify(features) === JSON.stringify([...(known.features ?? [])].sort()) && domain === (known.domain || '')) return known;
  const state = { ...known, domain, certificateArn: p.CertificateArn || '', features, tenant, adopted: true };
  writeState(ctx, state);
  return state;
}

/** How the teacher runs this tool, for messages: from the npm/GitHub package it is an npx command, from a clone `node setup.mjs`. */
export function cli(ctx) {
  if (!existsSync(join(ctx.repo, '.packaged'))) return 'node setup.mjs';
  let repo = '';
  try {
    const release = JSON.parse(readFileSync(join(ctx.repo, 'release.json'), 'utf8'));
    if (release.url) return `npx -y ${release.url}`; // the exact release the teacher is running, so a repeated command cannot pick up an older saved copy
    repo = release.repo;
  } catch { /* no stamp */ }
  return repo ? `npx -y https://github.com/${repo}/releases/latest/download/class-platform-teacher.tgz` : 'npx -y class-platform-teacher';
}

export const repoVersion = (ctx) => { try { return readFileSync(join(ctx.repo, 'VERSION'), 'utf8').trim(); } catch { return '0.0.0'; } };

/** Check the choices and return them in their final form. Everything a teacher can choose is here. */
export function normalise(input) {
  const domain = (input.domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^\*\./, '');
  if (domain && !DOMAIN_RE.test(domain)) throw new InstallError(`"${input.domain}" is not a valid domain name (for example apps.example.com).`);
  const defaults = domain ? ALL_FEATURES : ALL_FEATURES.filter((f) => f !== 'preview');
  const features = new Set(input.features ?? defaults); // none given = all (including preview when a domain is set; the teacher can still choose fewer with --features)
  for (const f of [...features]) {
    if (!FEATURE_NAMES.includes(f)) throw new InstallError(`Unknown feature "${f}".`, `Choose from: ${FEATURE_NAMES.join(', ')}.`);
    for (const need of NEEDS[f] ?? []) features.add(need); // gemini brings ai and backend, ai brings backend
  }
  const stack = input.stack || DEFAULT_STACK;
  if (!STACK_RE.test(stack)) throw new InstallError('The stack name must start with a letter and use letters, digits and "-" (up to 41 characters).');
  if (features.has('preview') && !domain) throw new InstallError('Preview addresses need a platform with its own domain.', 'They are <site>-preview.<your domain>.');
  return { stack, profile: input.profile || '', domain, features: [...features].sort(), certificateArn: input.certificateArn || '', updateNotices: input.updateNotices !== false, tenant: input.tenant ?? null, alertParam: input.alertParam || '', capacity: input.capacity ?? null, ...(domain && input.deferSiteAlias ? { deferSiteAlias: true } : {}) };
}

/** The names of the parameters template.yaml declares (read from the text: the template uses CloudFormation tags a plain YAML reader refuses). Empty when it cannot be read. */
export function templateParameterNames(repo) {
  let text = '';
  try { text = readFileSync(join(repo, 'template.yaml'), 'utf8'); } catch { return new Set(); }
  const names = new Set();
  let inside = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\S/.test(line)) inside = /^Parameters:\s*$/.test(line);
    else if (inside) { const m = /^ {2}([A-Za-z0-9]+):/.exec(line); if (m) names.add(m[1]); }
  }
  return names;
}

/**
 * The CloudFormation parameters for a configuration. `aliasOn` is the second step of the domain install (see PortalAlias in template.yaml).
 * `carry` holds settings copied from another platform (a move between accounts, see transfer.mjs); it is used on the first deploy only and
 * everything the installer sets itself wins over it.
 */
export function parametersFor(config, { aliasOn = false, carry = {} } = {}) {
  const p = { ...carry, RootDomain: config.domain, CertificateArn: config.domain ? config.certificateArn : '', PortalAlias: config.domain && aliasOn ? 'true' : 'false' };
  if (config.deferSiteAlias) p.SiteAlias = aliasOn ? 'true' : 'false'; // a move: another account holds *.<domain> until the second step (transfer.mjs)
  for (const [name, parameter] of Object.entries(FEATURES)) p[parameter] = config.features.includes(name) ? 'true' : 'false';
  // the custom-domain ids are carried on EVERY update (an update that left them out would switch custom domains off)
  p.TenantDistributionId = config.tenant?.distributionId ?? '';
  p.ConnectionGroupId = config.tenant?.connectionGroupId ?? '';
  p.RoutingEndpoint = config.tenant?.routingEndpoint ?? '';
  for (const [k, v] of Object.entries(config.capacity ?? {})) if (CAPACITY_DEFAULTS[k] !== v) p[k] = v; // only what differs from the defaults
  for (const [k, v] of Object.entries(config.names ?? {})) p[k] = v; // a first install sets these; an update passes only a name the live stack does not have yet (plan)
  if (config.copyTo !== undefined) p.CopyToPortal = config.copyTo; // Copy to dev's two addresses: only a plan that names one passes it; without it the stack keeps its own
  if (config.copyFrom !== undefined) p.CopyFromPortals = config.copyFrom;
  if (config.alertParam) p.AlertEmailParameter = config.alertParam; // only when set: a stack that has one keeps it, and an empty value would switch the alarms off
  return Object.entries(p).map(([k, v]) => `${k}=${v}`);
}

// ---------- alerts: the alert email and the cost budget ----------
// The platform can email one address about crashes, throttling, errors and (with traces) a jump in refusals; the address lives in an SSM String parameter
// whose NAME is the stack parameter AlertEmailParameter. The installer asks for the address, stores it, passes the name, and creates an AWS Budget that
// emails the same address, so a new teacher is told when something is wrong or the bill grows. Both are optional but recommended.
export const DEFAULT_BUDGET_USD = 10;
export const alertParamName = (stack) => `/${stack}/alert-email`;
export const budgetName = (stack) => `${stack}-monthly`;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** { email, budgetUsd } from the teacher's input, or null when no alerts were asked for. Throws a clear error for a bad address or amount. */
export function validateAlerts(input = {}) {
  const email = String(input.alertEmail ?? '').trim();
  if (!email) return null;
  if (!EMAIL_RE.test(email) || email.length > 120) throw new InstallError(`"${email}" is not a valid e-mail address.`, 'Use an address you read.');
  const raw = input.budgetUsd ?? DEFAULT_BUDGET_USD;
  const budgetUsd = Number(raw);
  if (!Number.isFinite(budgetUsd) || budgetUsd < 1 || budgetUsd > 100000) throw new InstallError(`The monthly budget "${raw}" is not valid.`, 'Use a whole number of US dollars from 1 to 100000, for example 10.');
  return { email, budgetUsd: Math.round(budgetUsd) };
}

/** Store the address in SSM (overwrites: safe to repeat) and return the parameter name the stack needs. A platform that already has one keeps its name. */
export function putAlertEmail(ctx, email, existingParam = '') {
  const name = existingParam || alertParamName(ctx.stack);
  call(ctx, ['ssm', 'put-parameter', '--name', name, '--type', 'String', '--value', email, '--overwrite']);
  return name;
}

/** A monthly cost budget that emails at 80 percent and 100 percent of the amount (actual) and when 100 percent is forecast. Repeating it updates the amount. */
export function ensureBudget(ctx, account, { email, budgetUsd }) {
  const budget = { BudgetName: budgetName(ctx.stack), BudgetLimit: { Amount: String(budgetUsd), Unit: 'USD' }, TimeUnit: 'MONTHLY', BudgetType: 'COST' };
  const to = [{ SubscriptionType: 'EMAIL', Address: email }];
  const notes = [['ACTUAL', 80], ['ACTUAL', 100], ['FORECASTED', 100]].map(([NotificationType, Threshold]) => ({
    Notification: { NotificationType, ComparisonOperator: 'GREATER_THAN', Threshold, ThresholdType: 'PERCENTAGE' }, Subscribers: to }));
  try {
    call(ctx, ['budgets', 'create-budget', '--account-id', account, '--budget', JSON.stringify(budget), '--notifications-with-subscribers', JSON.stringify(notes)]);
    return 'created';
  } catch (e) {
    if (!/Duplicate|already exists/i.test(e.message)) throw e;
    call(ctx, ['budgets', 'update-budget', '--account-id', account, '--new-budget', JSON.stringify(budget)]);
    return 'updated';
  }
}

/** Set up the alert email and the budget on an EXISTING platform (the install does it for a new one). The alarms themselves are part of the stack: run `plan` and `apply` afterwards. */
export async function setupAlerts(ctx, input) {
  const alerts = validateAlerts(input);
  if (!alerts) throw new InstallError('An e-mail address is needed.', `Run: ${cli(ctx)} alerts --email <address> [--budget 10]`);
  const found = preflight(ctx);
  const live = found.stackStatus ? stackOutputs(ctx).parameters : {};
  const param = putAlertEmail(ctx, alerts.email, live.AlertEmailParameter || '');
  const budget = ensureBudget(ctx, found.account, alerts);
  const state = readState(ctx);
  if (state && !ctx.dryRun) writeState(ctx, { ...state, alertParam: param });
  const needsApply = found.stackStatus && !live.AlertEmailParameter;
  return { ok: true, alertParam: param, budget, needsApply,
    message: `Alert address saved and a monthly budget of $${alerts.budgetUsd} ${budget} (it emails at 80% and 100% of the amount, and when 100% is forecast). AWS sends each address a confirmation e-mail: open it and confirm, or nothing is delivered.${needsApply ? ` To switch the error alarms on, run \`${cli(ctx)} plan\`, read it, then \`${cli(ctx)} apply <plan id>\`.` : ''}` };
}

// ---------- capacity: how many student requests may run at once ----------
// A new AWS account allows only 10 concurrent function executions, and one student request can hold up to four of them (the gateway, the student's function,
// and the function it calls). So the gateway's caps must follow the account's real limit: too low and a class sees "busy"; too high and the account throttles
// everything. The installer reads the limit and sizes the caps; the template defaults (3 in flight, 10 requests a second) are right for a limit of 10.
export const LAMBDA_QUOTA_CODE = 'L-B99A9384'; // AWS Lambda: concurrent executions
export const CAPACITY_DEFAULTS = { BackendInflightGlobal: 3, BackendInflightPerStudent: 2, BackendApiRate: 10, BackendApiBurst: 20, BackendWaitMs: 0 };
export const CLASS_OF = 30; // the class size the platform is sized and advised for
const CHAIN = 4; // function executions one student request can hold at once

/** The caps for an account whose Lambda concurrency limit is `quota`. The whole limit may be used (the owner's choice); ten stay free for the portal and the daily jobs. */
export function capacityFor(quota) {
  const q = Math.max(1, Math.floor(Number(quota) || 10));
  const inflight = Math.min(250, Math.max(3, Math.floor((q - 10) / CHAIN)));
  const perStudent = Math.min(8, Math.max(2, Math.floor(inflight / 6)));
  const rate = Math.min(500, Math.max(10, inflight * 2));
  return { BackendInflightGlobal: inflight, BackendInflightPerStudent: perStudent, BackendApiRate: rate, BackendApiBurst: rate * 2, BackendWaitMs: inflight >= 20 ? 1500 : 0 };
}

/** The account's Lambda concurrency limit (the applied value, else the AWS default), or null when it cannot be read. Never fails the install. */
export function readLambdaQuota(ctx) {
  for (const op of ['get-service-quota', 'get-aws-default-service-quota']) {
    try {
      const value = Number(String(call(ctx, ['service-quotas', op, '--service-code', 'lambda', '--quota-code', LAMBDA_QUOTA_CODE, '--query', 'Quota.Value', '--output', 'text'])).trim());
      if (Number.isFinite(value) && value > 0) return Math.floor(value);
    } catch { /* try the next, then give up */ }
  }
  return null;
}

/** What to tell the teacher about capacity, in one or two lines. */
export function capacityNote(quota) {
  if (quota === null) return 'Could not read the account\'s Lambda concurrency limit, so the safe small caps are used (about 3 student requests at once). Check Service Quotas in the AWS console.';
  const inflight = capacityFor(quota).BackendInflightGlobal;
  if (inflight >= CLASS_OF) return null;
  return `This AWS account allows only ${quota} concurrent function executions, so about ${inflight} student requests can run at once: a class of ${CLASS_OF} asking the AI together will often see "busy". Ask AWS for more (free, usually granted within a day): AWS console, Service Quotas, AWS Lambda, "Concurrent executions", request 1000. Then run \`${'plan'}\` and apply: the caps follow.`;
}

/** The template parameters that differ from the defaults (an equal value is left out: a stack that already has it keeps it). */
export const capacityParameters = (capacity) => Object.entries(capacity ?? {}).filter(([k, v]) => CAPACITY_DEFAULTS[k] !== v).map(([k, v]) => `${k}=${v}`);

// ---------- steps ----------
/** Is this computer and account ready? Returns what it found; throws InstallError with a hint when something is wrong. */
export function preflight(ctx) {
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 20) throw new InstallError(`Node ${process.versions.node} is too old.`, inCloudShell() ? 'In AWS CloudShell try: sudo dnf install -y nodejs22   (or nodejs20), then run the command again.' : 'Install Node 20 or newer from https://nodejs.org/.');
  let identity;
  try { identity = call(ctx, ['sts', 'get-caller-identity'], { json: true }); } catch (e) {
    if (e instanceof InstallError && e.hint) throw e;
    throw new InstallError(`The AWS CLI could not sign in${ctx.profile ? ` with the profile "${ctx.profile}"` : ''}: ${e.message}`, 'Run `aws configure` (or `aws configure --profile <name>`) with an IAM user that has AdministratorAccess.');
  }
  const notes = [];
  try { call(ctx, ['cloudfront', 'list-distributions', '--max-items', '1'], { json: true }); } catch (e) {
    if (/verif/i.test(e.message)) throw new InstallError('AWS has not verified this account for CloudFront yet.', 'Open an AWS Support case (Account and billing) and ask them to verify the account for CloudFront; it clears in hours to days.');
    if (/AccessDenied|not authorized/i.test(e.message)) throw new InstallError('This AWS user is not allowed to use CloudFront.', 'Attach AdministratorAccess to the IAM user (a user with no policy can sign in but every call fails).');
    notes.push(`CloudFront check: ${e.message}`);
  }
  let stack = null;
  try { stack = call(ctx, ['cloudformation', 'describe-stacks', '--stack-name', ctx.stack], { json: true }).Stacks?.[0] ?? null; } catch { /* no such stack: a fresh install */ }
  return { account: identity.Account, arn: identity.Arn, stackStatus: stack?.StackStatus ?? null, notes };
}

export function ensureArtifactBucket(ctx, account) {
  const bucket = `${ctx.stack.toLowerCase()}-artifacts-${account}`;
  try { call(ctx, ['s3api', 'head-bucket', '--bucket', bucket]); return bucket; } catch { /* not there yet */ }
  call(ctx, ['s3api', 'create-bucket', '--bucket', bucket]);
  call(ctx, ['s3api', 'put-public-access-block', '--bucket', bucket, '--public-access-block-configuration', 'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true']);
  return bucket;
}

// The staging bucket each packaged template was uploaded with. `aws cloudformation deploy` refuses a template over 51,200 bytes unless it is told a bucket
// to put it in (found the first time the knowledge feature pushed the template over that size), so deployArgs adds it for every deploy of a packaged file.
const packagedWith = new Map();

export function packageTemplate(ctx, bucket) {
  const out = join(ctx.work ?? tmpdir(), `${ctx.stack}-packaged.yaml`);
  call(ctx, ['cloudformation', 'package', '--template-file', join(ctx.repo, 'template.yaml'), '--s3-bucket', bucket, '--output-template-file', out]);
  packagedWith.set(out, bucket);
  return out;
}

/** The machine image of the compute worker is chosen ONCE (the stack's own value when it has one, else the current Amazon Linux 2023 image for the machine's architecture) and then carried on
 *  every update, so a new image release never makes CloudFormation replace the machine. Nothing is added while the worker is off. */
export const WORKER_DEFAULT_TYPE = 'm7i-flex.large'; // a type a Free plan account may use (2 vCPUs, 8 GB, x86); keep in step with the WorkerInstanceType default in template.yaml
const WORKER_ARM = /^(a1|c6g|c7g|c8g|m6g|m7g|m8g|r6g|r7g|t4g)\./;
export const workerAmiParameter = (type = WORKER_DEFAULT_TYPE) => `/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-${WORKER_ARM.test(type) ? 'arm64' : 'x86_64'}`;
function withWorkerImage(ctx, params) {
  if (!params.includes('WorkerEnabled=true') || params.some((p) => p.startsWith('WorkerAmiId='))) return params;
  let ami = '';
  try { ami = stackOutputs(ctx).parameters.WorkerAmiId || ''; } catch { /* a first install has no stack yet */ }
  const type = params.find((p) => p.startsWith('WorkerInstanceType='))?.split('=')[1] || WORKER_DEFAULT_TYPE;
  if (!ami) ami = String(call(ctx, ['ssm', 'get-parameter', '--name', workerAmiParameter(type), '--query', 'Parameter.Value', '--output', 'text'])).trim();
  return ami ? [...params, `WorkerAmiId=${ami}`] : params;
}

export const deployArgs = (ctx, packaged, params, extra = []) => ['cloudformation', 'deploy', '--template-file', packaged, '--stack-name', ctx.stack, '--capabilities', 'CAPABILITY_IAM', 'CAPABILITY_AUTO_EXPAND',
  '--no-fail-on-empty-changeset', ...(packagedWith.has(packaged) ? ['--s3-bucket', packagedWith.get(packaged)] : []), '--parameter-overrides', ...withWorkerImage(ctx, params), ...extra];

// ---------- why a stack failed ----------
// `aws cloudformation deploy` only says "Failed to create/update the stack". The reason is in the stack events: the first resource that failed for
// its own reason (the ones after it fail with "cancelled"). Read it, and say it in words a teacher can act on.
const NOT_THE_CAUSE = /cancel|did not stabilize|rollback requested|rolled back/i;

/** { resource, reason, status } of the first real failure of a stack, or null when the events cannot be read. */
export function stackFailure(ctx, stack) {
  let events;
  try { events = call(ctx, ['cloudformation', 'describe-stack-events', '--stack-name', stack], { json: true }).StackEvents ?? []; } catch { return null; }
  const failed = events.filter((e) => /FAILED/.test(e.ResourceStatus ?? '') && e.ResourceStatusReason).sort((a, b) => String(a.Timestamp).localeCompare(String(b.Timestamp)));
  const root = failed.find((e) => !NOT_THE_CAUSE.test(e.ResourceStatusReason)) ?? failed[0];
  if (!root) return null;
  let status = '';
  try { status = call(ctx, ['cloudformation', 'describe-stacks', '--stack-name', stack], { json: true }).Stacks?.[0]?.StackStatus ?? ''; } catch { /* the stack is gone */ }
  return { resource: root.LogicalResourceId, reason: String(root.ResourceStatusReason).replace(/\s+/g, ' ').slice(0, 700), status };
}

/** Run a stack deploy. When it fails, replace AWS's "run the following command" line (which has no --profile and would read the DEFAULT account) with the real reason. */
export function deployStack(ctx, args) {
  try { return call(ctx, args); } catch (e) {
    if (ctx.dryRun || (e instanceof InstallError && e.hint)) throw e; // a failure that already explains itself (the CLI is missing, ...) is left alone
    const stack = args[args.indexOf('--stack-name') + 1] || ctx.stack;
    const profile = ctx.profile ? ` --profile ${ctx.profile}` : '';
    const events = `aws cloudformation describe-stack-events --stack-name ${stack}${profile}`;
    const found = stackFailure(ctx, stack);
    if (!found) throw new InstallError(e.message, `To read the reason: ${events}`);
    // a failed FIRST create leaves a stack that can only be deleted; a failed update is rolled back and the platform keeps working (never advise destroy then)
    const stuck = /^ROLLBACK_(COMPLETE|FAILED)$/.test(found.status);
    const next = stuck
      ? `The failed install left an empty stack behind: clear it with \`${cli(ctx)} destroy --everything${profile}\` (nothing of yours is in it), fix the cause, then run the install again.`
      : 'The platform was left as it was (the change was rolled back). Fix the cause and run the same command again.';
    const requestId = found.reason.match(/Request ID: ([0-9a-f-]{8,})/i)?.[1];
    if (/must be verified|account must be verified|verify your account/i.test(found.reason)) {
      throw new InstallError('AWS has not verified this account for CloudFront yet, so it refused to create the platform.',
        `Open an AWS Support case (Support Center, "Account and billing") and ask them to verify the account for CloudFront${requestId ? `; quote the request id ${requestId}` : ''}. It usually clears in hours to days, and AWS can ask again later. ${next} (AWS said: ${found.reason})`);
    }
    if (/CNAMEAlreadyExists|already associated|One or more of the CNAMEs/i.test(found.reason)) {
      throw new InstallError(`CloudFront refused ${found.resource}: a domain name is already claimed by another CloudFront distribution.`,
        `Another distribution (maybe in another AWS account, or one still being deleted) holds that name or an overlapping wildcard. Use a different domain, or wait for the old one to be gone. ${next} (AWS said: ${found.reason})`);
    }
    throw new InstallError(`CloudFormation could not finish: ${found.resource} failed.`, `AWS said: ${found.reason} ${next} All events: ${events}`);
  }
}

export function stackOutputs(ctx) {
  const stack = call(ctx, ['cloudformation', 'describe-stacks', '--stack-name', ctx.stack], { json: true }).Stacks?.[0];
  return { stackId: stack?.StackId ?? '', status: stack?.StackStatus ?? null, outputs: Object.fromEntries((stack?.Outputs ?? []).map((o) => [o.OutputKey, o.OutputValue])),
    parameters: Object.fromEntries((stack?.Parameters ?? []).map((p) => [p.ParameterKey, p.ParameterValue])) };
}

/** A wildcard certificate for the domain (us-east-1). Reuses one that exists. Returns its ARN and the DNS record that proves ownership. */
export async function ensureCertificate(ctx, domain) {
  const name = `*.${domain}`;
  const listed = call(ctx, ['acm', 'list-certificates', '--certificate-statuses', 'ISSUED', 'PENDING_VALIDATION'], { json: true }).CertificateSummaryList ?? [];
  let arn = listed.find((c) => c.DomainName === name)?.CertificateArn;
  if (!arn) arn = call(ctx, ['acm', 'request-certificate', '--domain-name', name, '--validation-method', 'DNS'], { json: true }).CertificateArn;
  if (ctx.dryRun && !arn) return { arn: 'arn:aws:acm:us-east-1:<account>:certificate/dry-run', record: null, issued: false };
  let cert;
  for (let i = 0; i < 12; i += 1) { // the validation record appears a few seconds after the request
    cert = call(ctx, ['acm', 'describe-certificate', '--certificate-arn', arn], { json: true }).Certificate;
    if (cert?.Status === 'ISSUED' || cert?.DomainValidationOptions?.[0]?.ResourceRecord) break;
    await ctx.sleep(5000);
  }
  const record = cert?.DomainValidationOptions?.[0]?.ResourceRecord;
  return { arn, issued: cert?.Status === 'ISSUED', record: record ? { type: record.Type, name: record.Name, value: record.Value } : null };
}

/** The names a platform's certificate must cover. Preview addresses (<site>-preview.<domain>) sit at the same wildcard level as live sites. */
export const certificateNames = (domain, _preview) => [`*.${domain}`];

const ACM_ARN = /^arn:aws[\w-]*:acm:us-east-1:\d{12}:certificate\/[\w-]+$/;

/**
 * The certificate a plan uses, checked before anything is planned, because CloudFront would refuse a wrong one only in the middle of the apply.
 * `given` is the teacher's choice (--certificate-arn): it must be issued and cover every name. Without one: the platform's own when it covers them,
 * else an issued one in the account that does. It never requests a certificate: when none fits, the error holds the exact command.
 */
export function certificateFor(ctx, domain, { preview = false, given = '', current = '' } = {}) {
  const wanted = certificateNames(domain, preview);
  const look = (arn) => {
    const c = call(ctx, ['acm', 'describe-certificate', '--certificate-arn', arn], { json: true }).Certificate ?? {};
    const names = new Set([c.DomainName, ...(c.SubjectAlternativeNames ?? [])]);
    return { arn, status: c.Status ?? 'unknown', missing: wanted.filter((n) => !names.has(n)) };
  };
  const request = `aws acm request-certificate --region ${REGION}${ctx.profile ? ` --profile ${ctx.profile}` : ''} --domain-name "${wanted[0]}"${wanted[1] ? ` --subject-alternative-names "${wanted[1]}"` : ''} --validation-method DNS`;
  if (given) {
    if (!ACM_ARN.test(given)) throw new InstallError(`"${given}" is not the ARN of a certificate in ${REGION}.`, `It looks like arn:aws:acm:${REGION}:<account>:certificate/<id>.`);
    const found = look(given);
    if (found.missing.length) throw new InstallError(`That certificate does not cover ${found.missing.join(' and ')}.`, `AWS can't add a name to a certificate. Request a new one:  ${request}`);
    if (found.status !== 'ISSUED') throw new InstallError(`That certificate is not issued yet (${found.status}).`, 'Add the validation records AWS shows at your DNS host, wait until it says Issued, then plan again.');
    return given;
  }
  if (current && !look(current).missing.length) return current;
  const listed = call(ctx, ['acm', 'list-certificates', '--certificate-statuses', 'ISSUED', 'PENDING_VALIDATION'], { json: true }).CertificateSummaryList ?? [];
  const fitting = listed.filter((c) => wanted.includes(c.DomainName)).map((c) => look(c.CertificateArn)).filter((c) => !c.missing.length);
  const issued = fitting.find((c) => c.status === 'ISSUED');
  if (issued) return issued.arn;
  if (fitting.length) throw new InstallError(`The certificate for ${wanted.join(' and ')} is not issued yet (${fitting[0].status}).`, `Add the validation records AWS shows for ${fitting[0].arn} at your DNS host, wait until it says Issued, then plan again.`);
  throw new InstallError(`No certificate covers ${wanted.join(' and ')}.`, `AWS can't add a name to a certificate you already have. Request a new one:  ${request}   Then add the validation records AWS shows, wait until it says Issued, and plan again.`);
}

export const dnsRecords = (domain, outputs) => [
  { name: `*.${domain}`, type: 'CNAME', value: outputs.DistributionDomain, for: 'student sites' },
  { name: `deploy.${domain}`, type: 'CNAME', value: outputs.PortalDistributionDomain, for: 'the portal' },
];

/** Run the portal's own admin script (teacher login, publishing pages) against the same account and stack. */
export function adminScript(ctx, args, { env = {}, inherit = false } = {}) {
  if (ctx.dryRun) { ctx.would.push(`node admin.mjs ${args.join(' ')}`); return ''; }
  const childEnv = { ...process.env, STACK_NAME: ctx.stack, AWS_DEFAULT_REGION: REGION, ...(ctx.profile ? { AWS_PROFILE: ctx.profile } : {}), ...env };
  try {
    return (ctx.node ?? execFileSync)(process.execPath, [join(ctx.repo, 'admin.mjs'), ...args], { encoding: 'utf8', env: childEnv, cwd: ctx.repo, stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'] }) ?? '';
  } catch (e) {
    throw new InstallError(`admin.mjs ${args[0]} failed: ${String(e.stderr || e.message).trim().split('\n').slice(-3).join(' ')}`);
  }
}

/** What every portal publish is told about the install (update plan, step 2): whether the teacher chose at install to be told about new releases,
 *  so the update card on the portal's Home follows that choice (web/updates.js). */
export const publishEnv = (state) => ({ PORTAL_UPDATE_NOTICES: state?.updateNotices === false ? 'false' : 'true' });

/** Fetch the portal's front page (and the MCP version file) and say whether it works. */
export async function smoke(ctx, portalUrl) {
  const get = ctx.fetch ?? fetch;
  const checks = [];
  for (const path of ['', 'mcp-version.json']) {
    try { const r = await get(new URL(path, portalUrl).href); checks.push({ path: `/${path}`, ok: r.status === 200, status: r.status }); } catch (e) { checks.push({ path: `/${path}`, ok: false, status: String(e.message) }); }
  }
  return checks;
}

// ---------- install ----------
/**
 * First install. Try mode (no domain) deploys once. With a domain it stops after the first deploy and returns the DNS records to add
 * (`needs: 'dns'`); `finishDomain` then attaches the portal's address. A wizard calls both in a row; an editor tool calls them separately.
 */
export async function install(ctx, input) {
  const say = ctx.progress ?? (() => {});
  const config = normalise({ ...input, profile: ctx.profile, stack: ctx.stack });
  const alerts = validateAlerts(input);
  let found = preflight(ctx);
  if (found.stackStatus === 'CREATE_IN_PROGRESS') { // an earlier session was closed while AWS was still building the stack
    say('An earlier install is still building the stack. Waiting for it to finish...');
    call(ctx, ['cloudformation', 'wait', 'stack-create-complete', '--stack-name', ctx.stack]);
    found = preflight(ctx);
  }
  if (found.stackStatus === 'ROLLBACK_COMPLETE') throw new InstallError(`The stack "${ctx.stack}" is in a failed state (ROLLBACK_COMPLETE) from an earlier attempt.`, `Delete it first: ${cli(ctx)} destroy`);
  const earlier = readState(ctx);
  const resuming = found.stackStatus === 'CREATE_COMPLETE' && earlier?.phase === 'deploying';
  if (found.stackStatus && !resuming && !found.stackStatus.endsWith('_FAILED') && !/ROLLBACK/.test(found.stackStatus)) throw new InstallError(`The stack "${ctx.stack}" already exists (${found.stackStatus}).`, `Use \`${cli(ctx)} upgrade\` to change or update it.`);
  const result = { ok: true, account: found.account, stack: ctx.stack, steps: [], notes: found.notes };
  if (resuming) { // the stack finished while this window was closed: carry on from there
    say('The stack from the earlier run is ready. Carrying on...');
    return afterDeploy(ctx, earlier, found, result);
  }
  config.alertParam = config.alertParam || earlier?.alertParam || '';
  if (config.stack !== DEFAULT_STACK) config.names = stackNames(config.stack); // a second platform in the account gets its own keys and AI secret
  const quota = readLambdaQuota(ctx);
  config.capacity = capacityFor(quota ?? 10);
  const lowNote = capacityNote(quota);
  if (lowNote) result.notes = [...(result.notes ?? []), lowNote];
  if (alerts) { // before the stack: it reads the address while it creates the alarms' subscription
    config.alertParam = putAlertEmail(ctx, alerts.email, config.alertParam);
    result.budget = ensureBudget(ctx, found.account, alerts);
    say(`Alert e-mail saved, and a monthly budget of $${alerts.budgetUsd} created. AWS sends a confirmation e-mail to ${alerts.email}: open it and confirm.`);
  } else if (!config.alertParam) {
    result.notes = [...(result.notes ?? []), `No alert e-mail was set up, so nobody will be told about errors or a growing bill. Add one any time:  ${cli(ctx)} alerts --email <address>`];
  }
  if (config.domain) {
    const cert = await ensureCertificate(ctx, config.domain);
    result.certificate = cert;
    if (!cert.issued) {
      writeState(ctx, { ...config, certificateArn: cert.arn, phase: 'certificate', account: found.account });
      return { ...result, needs: 'certificate', message: `Add this DNS record at your DNS host so AWS can issue the certificate, then run the install again.`, record: cert.record };
    }
    config.certificateArn = cert.arn;
  }
  const bucket = ensureArtifactBucket(ctx, found.account);
  const packaged = packageTemplate(ctx, bucket);
  say('Creating your platform in AWS. This takes 10 to 15 minutes (CloudFront is slow): leave this window open. If it closes, run the same command again and it carries on.');
  writeState(ctx, { ...config, account: found.account, phase: 'deploying', installedVersion: repoVersion(ctx) });
  const secret = `OriginSecret=${ensureOriginSecret(ctx, originSecretParameterFor(ctx, config.names ?? {}))}`; // never in the saved state
  deployStack(ctx, deployArgs(ctx, packaged, [...parametersFor(config, { carry: input.carry ?? {} }), secret])); // the carried settings are not kept in the state: a later update must never put them back
  return afterDeploy(ctx, config, found, result);
}

/** The stack exists: remember it, then either ask for the DNS records (domain install) or publish the portal. */
async function afterDeploy(ctx, config, found, result) {
  config = { ...config };
  const say = ctx.progress ?? (() => {});
  result.steps.push('stack deployed');
  if (config.features?.includes('customdomains') && !config.tenant && !ctx.dryRun) { // the pieces CloudFormation cannot make; a failure here never fails the install
    try {
      const { enableCustomDomains } = await import('./tenant.mjs');
      const done = await enableCustomDomains(ctx, config, { say });
      config = { ...config, tenant: done.tenant };
      result.steps.push('custom domains set up');
    } catch (e) {
      result.notes = [...(result.notes ?? []), `Custom domains could not be set up (${e.message.split('\n')[0]}). Everything else works. Try again later with: ${cli(ctx)} custom-domains`];
    }
  }
  const { outputs } = ctx.dryRun ? { outputs: {} } : stackOutputs(ctx);
  writeState(ctx, { ...config, account: found.account, phase: config.domain ? 'dns' : 'ready', installedVersion: repoVersion(ctx), installedAt: ctx.now() });
  if (config.domain) return { ...result, needs: 'dns', records: dnsRecords(config.domain, outputs), message: 'Add these DNS records, then finish the domain step.' };
  say('Publishing the portal pages, the student kit and the MCP package...');
  const finished = await finishInstall(ctx, config, outputs);
  return { ...result, ...finished, steps: [...result.steps, ...finished.steps] };
}

/** After the stack exists (and, with a domain, after DNS): publish the portal pages and check it answers. */
async function finishInstall(ctx, config, outputs) {
  adminScript(ctx, ['portal-publish'], { env: publishEnv(config) });
  const portalUrl = outputs.PortalUrl ?? (config.domain ? `https://deploy.${config.domain}/` : '');
  const checks = ctx.dryRun || !portalUrl ? [] : await smoke(ctx, portalUrl);
  return { portalUrl, checks, steps: ['portal published'], next: `Create your teacher login: ${cli(ctx)} teacher <username>` };
}

/**
 * A move between accounts: take deploy.<domain> and *.<domain> from the distributions of the old account. CloudFront allows a name on one
 * distribution only, and moves it across accounts when its DNS record already points here (or a TXT record says so). Names already here are
 * left alone, so this is safe to run again. The stack update that follows then records the same names.
 */
export function claimDomains(ctx, domain) {
  const resources = call(ctx, ['cloudformation', 'list-stack-resources', '--stack-name', ctx.stack], { json: true }).StackResourceSummaries ?? [];
  for (const [name, logical] of [[`deploy.${domain}`, 'PortalDistribution'], [`*.${domain}`, 'Distribution']]) {
    const id = resources.find((r) => r.LogicalResourceId === logical)?.PhysicalResourceId;
    if (ctx.dryRun) { ctx.would.push(`aws cloudfront update-domain-association --domain ${name} --target-resource DistributionId=<${logical}>`); continue; }
    if (!id) throw new InstallError(`The stack "${ctx.stack}" has no ${logical}.`, 'Run the transfer without --finish first.');
    const found = call(ctx, ['cloudfront', 'get-distribution', '--id', id], { json: true });
    if (found.Distribution?.DistributionConfig?.Aliases?.Items?.includes(name)) continue;
    ctx.progress?.(`Moving ${name} to this account...`);
    try {
      call(ctx, ['cloudfront', 'update-domain-association', '--domain', name, '--target-resource', `DistributionId=${id}`, '--if-match', found.ETag]);
    } catch (e) {
      const to = found.Distribution?.DomainName;
      throw new InstallError(`CloudFront did not move ${name} to this account: ${String(e.message).split('\n')[0]}`,
        `Its DNS record must point at ${to} (DNS only, no proxy), or add a TXT record _${name} with the value ${to}. Wait a few minutes and run the same command again. An old AWS CLI does not know this command: update it.`);
    }
    call(ctx, ['cloudfront', 'wait', 'distribution-deployed', '--id', id]);
  }
}

/** The second step of a domain install: attach deploy.<domain> to the portal now that DNS points at it. */
export async function finishDomain(ctx) {
  const state = readState(ctx);
  if (!state?.domain || state.phase !== 'dns') throw new InstallError('There is no domain install waiting for DNS.', `Run \`${cli(ctx)} install --domain <name>\` first.`);
  const bucket = ensureArtifactBucket(ctx, state.account);
  const packaged = packageTemplate(ctx, bucket);
  if (state.deferSiteAlias) claimDomains(ctx, state.domain);
  deployStack(ctx, deployArgs(ctx, packaged, parametersFor(state, { aliasOn: true })));
  const { outputs } = ctx.dryRun ? { outputs: {} } : stackOutputs(ctx);
  const { deferSiteAlias: _moved, ...kept } = state;
  writeState(ctx, { ...kept, phase: 'ready', installedVersion: repoVersion(ctx), installedAt: ctx.now() });
  return { ok: true, ...(await finishInstall(ctx, state, outputs)) };
}

/** Set the teacher login. The password never travels through an editor tool: the wizard reads it with a hidden prompt, or the admin script asks. */
export function teacherLogin(ctx, username, password) {
  adminScript(ctx, ['teacher-setup', username], { env: password ? { TEACHER_PASSWORD: password } : {}, inherit: !password });
  return { ok: true, username };
}

// ---------- is a newer release out? ----------
export const newerThan = (a, b) => {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i += 1) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
};

/** The repository this package was released from (stamped when it was built), or null for a git checkout. */
export function releaseInfo(ctx) {
  try { const r = JSON.parse(readFileSync(join(ctx.repo, 'release.json'), 'utf8')); return r.repo ? r : null; } catch { return null; }
}

/** Ask GitHub for the newest release of that repository (two seconds at most; null when it cannot say). Only a version number is read from the answer. */
export async function latestRelease(ctx) {
  const info = releaseInfo(ctx);
  if (!info) return null;
  try {
    const response = await (ctx.fetch ?? fetch)(`https://api.github.com/repos/${info.repo}/releases/latest`, { signal: AbortSignal.timeout(2000), headers: { accept: 'application/vnd.github+json' } });
    if (response.status !== 200) return null;
    const version = String((await response.json()).tag_name ?? '').replace(/^v/, '');
    if (!/^\d+\.\d+\.\d+$/.test(version)) return null;
    const base = `npx -y https://github.com/${info.repo}/releases/download/v${version}/class-platform-teacher-${version}.tgz`;
    return { version, command: `${base} upgrade`, editorCommand: `${base} editor` };
  } catch { return null; }
}

// ---------- status ----------
export async function status(ctx) {
  const state = adoptState(ctx);
  const info = { ok: true, repoVersion: repoVersion(ctx), installedVersion: state?.installedVersion ?? null, installed: false };
  if (!state) return { ...info, message: `Nothing is installed yet. Run \`${cli(ctx)} install\`.` };
  const stackName = state.stack ?? ctx.stack;
  const now = stackOutputs({ ...ctx, stack: stackName });
  const features = [...Object.entries(FEATURES).filter(([, p]) => now.parameters[p] === 'true').map(([f]) => f), ...(tenantFromParameters(now.parameters) ? ['customdomains'] : [])];
  const upgrade = info.installedVersion !== info.repoVersion; // an adopted install has no recorded version: the next plan will say what differs
  const latest = state.updateNotices === false ? null : await latestRelease(ctx); // the teacher chose at install whether to be told about new releases
  const newer = latest && newerThan(latest.version, info.repoVersion);
  return { ...info, installed: true, stack: stackName, stackStatus: now.status, portalUrl: now.outputs.PortalUrl ?? null, domain: now.parameters.RootDomain || null, features, phase: state.phase,
    upgradeAvailable: upgrade, latestVersion: latest?.version ?? null, newerRelease: Boolean(newer), upgradeCommand: newer ? latest.command : null, editorCommand: newer ? latest.editorCommand : null,
    message: newer ? `Version ${latest.version} is out (this is ${info.repoVersion}). To update: ${latest.command}   Then update your editor's teacher tools to that version: ${latest.editorCommand}` : upgrade ? (info.installedVersion ? `This copy is version ${info.repoVersion}; the account runs ${info.installedVersion}. Run \`${cli(ctx)} upgrade\`.` : `Installed from another copy. To compare with this version (${info.repoVersion}) run \`${cli(ctx)} plan\`; nothing changes until you apply.`) : 'Up to date with this folder.' };
}

// ---------- plan, apply ----------
const summarise = (changes) => changes.map((c) => c.ResourceChange).filter(Boolean).map((r) => ({ action: r.Action, id: r.LogicalResourceId, type: r.ResourceType, replacement: r.Replacement ?? 'False' }));

export const planId = (changeSetId, items) => createHash('sha256').update(JSON.stringify([changeSetId, items])).digest('hex').slice(0, 16);

/** One portal address, or a few with commas between them, as the template takes them; "none" clears the setting. */
export function portalAddresses(text, flag, most) {
  if (String(text).trim() === 'none') return '';
  const list = String(text).split(',').map((a) => a.trim().toLowerCase().replace(/\/+$/, '')).filter(Boolean);
  if (!list.length || list.length > most || list.some((a) => !/^https:\/\/[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(a))) {
    throw new InstallError(`${flag} takes ${most === 1 ? 'one portal address' : `up to ${most} portal addresses, with commas between them`}, for example https://deploy.example.com, or "none".`);
  }
  return list.join(',');
}

/** Describe what a deploy would change, in plain words, without changing anything. `change` edits the stored configuration (for example turning a feature on). */
export async function plan(ctx, change = {}) {
  const state = currentState(ctx);
  if (!state) throw new InstallError('Nothing is installed from this folder yet.', `Run \`${cli(ctx)} install\` first.`);
  if (state.phase !== 'ready') throw new InstallError(`The install is not finished (step: ${state.phase}).`, 'Finish the install first.');
  const config = normalise({ ...state, ...change, features: change.features ?? state.features, stack: state.stack, profile: ctx.profile || state.profile });
  config.copyTo = change.copyTo === undefined ? undefined : portalAddresses(change.copyTo, '--copy-to', 1);
  config.copyFrom = change.copyFrom === undefined ? undefined : portalAddresses(change.copyFrom, '--copy-from', 3);
  const found = preflight({ ...ctx, stack: config.stack });
  const live = stackOutputs({ ...ctx, stack: config.stack });
  config.tenant = tenantFromParameters(live.parameters); // the live stack is the truth: an update must never clear the ids it already has
  config.alertParam = live.parameters.AlertEmailParameter || config.alertParam || '';
  // the live stack's certificate wins over the one an older state file remembers (another computer may have changed it), unless this plan names one
  config.certificateArn = live.parameters.CertificateArn || config.certificateArn;
  const previewOn = config.features.includes('preview');
  const previewNew = previewOn && live.parameters.PreviewEnabled !== 'true';
  if (change.certificateArn && !config.domain) throw new InstallError('This platform has no domain of its own, so it uses no certificate.');
  if (config.domain && (change.certificateArn || previewNew)) {
    config.certificateArn = certificateFor({ ...ctx, stack: config.stack, profile: config.profile }, config.domain, { preview: previewOn, given: change.certificateArn, current: config.certificateArn });
  }
  // a name the stack already has never changes (CloudFormation keeps it). A second platform installed before a name existed gets that name's own value
  // on this update, never the first platform's default (so the dev stack never shares the live stack's Chatwoot connections or saved backend settings)
  if (config.stack !== DEFAULT_STACK) config.names = Object.fromEntries(Object.entries(stackNames(config.stack)).filter(([k]) => !(k in live.parameters)));
  const quota = readLambdaQuota({ ...ctx, stack: config.stack });
  config.capacity = capacityFor(quota ?? Number(live.parameters.BackendInflightGlobal ?? 3) * CHAIN + 10); // unreadable: keep what the stack has
  if (config.tenant && !config.features.includes('customdomains')) config.features = [...config.features, 'customdomains'].sort();
  const bucket = ensureArtifactBucket({ ...ctx, stack: config.stack }, found.account);
  const packaged = packageTemplate({ ...ctx, stack: config.stack }, bucket);
  // the origin secret is passed on every plan (made on the first one after this version), and kept out of the saved plan record
  const secret = `OriginSecret=${ensureOriginSecret({ ...ctx, stack: config.stack }, originSecretParameterFor({ ...ctx, stack: config.stack }, live.parameters))}`;
  call(ctx, deployArgs({ ...ctx, stack: config.stack }, packaged, [...parametersFor(config, { aliasOn: Boolean(config.domain) }), secret], ['--no-execute-changeset']));
  if (ctx.dryRun) return { ok: true, dryRun: true, would: ctx.would };
  const listed = call(ctx, ['cloudformation', 'list-change-sets', '--stack-name', config.stack], { json: true }).Summaries ?? [];
  const latest = listed.filter((s) => s.Status === 'CREATE_COMPLETE').sort((a, b) => String(b.CreationTime).localeCompare(String(a.CreationTime)))[0];
  if (!latest) return { ok: true, empty: true, message: 'Nothing would change.', fromVersion: state.installedVersion, toVersion: repoVersion(ctx) };
  const described = call(ctx, ['cloudformation', 'describe-change-set', '--stack-name', config.stack, '--change-set-name', latest.ChangeSetId], { json: true });
  const items = summarise(described.Changes ?? []);
  const risky = items.filter((i) => STATEFUL.has(i.type) && (i.action === 'Remove' || i.replacement !== 'False'));
  const id = planId(latest.ChangeSetId, items);
  const record = { id, changeSetId: latest.ChangeSetId, config, items, risky: risky.length, fromVersion: state.installedVersion, toVersion: repoVersion(ctx), at: ctx.now() };
  writeState(ctx, { ...state, plan: record });
  const count = (a) => items.filter((i) => i.action === a).length;
  return { ok: true, planId: id, fromVersion: state.installedVersion, toVersion: repoVersion(ctx), adds: count('Add'), modifies: count('Modify'), removes: count('Remove'),
    replacements: items.filter((i) => i.replacement !== 'False').length, blocked: risky.length > 0, items,
    ...(previewNew ? { next: 'This plan switches preview addresses on. Once it is applied, the code of EVERY live site on this platform changes only with Make live in the portal: older kits and old deploy keys are refused (docs/PREVIEW.md).' } : {}),
    message: risky.length ? `Blocked: this change would replace or remove data-holding resources (${risky.map((r) => r.id).join(', ')}). Nothing was changed.`
      : `This update adds ${count('Add')}, modifies ${count('Modify')} and removes ${count('Remove')} resources and replaces no data. Apply it with plan id ${id}.` };
}

/** Run exactly the plan that was shown (same id), then publish the portal. A changed or missing plan is refused. */
export async function apply(ctx, id) {
  const state = readState(ctx);
  const saved = state?.plan;
  if (!saved || saved.id !== id) throw new InstallError('That plan is not the one that was last shown.', 'Create a new plan and apply the id it prints.');
  if (saved.risky) throw new InstallError('This plan would replace or remove data-holding resources, so it will not be applied.');
  const described = call(ctx, ['cloudformation', 'describe-change-set', '--stack-name', saved.config.stack, '--change-set-name', saved.changeSetId], { json: true });
  if (described.Status !== 'CREATE_COMPLETE' || planId(saved.changeSetId, summarise(described.Changes ?? [])) !== id) throw new InstallError('The change set changed or expired since it was shown.', 'Create a new plan.');
  call(ctx, ['cloudformation', 'execute-change-set', '--stack-name', saved.config.stack, '--change-set-name', saved.changeSetId]);
  call(ctx, ['cloudformation', 'wait', 'stack-update-complete', '--stack-name', saved.config.stack]);
  const { plan: _done, ...rest } = state;
  const { outputs } = stackOutputs({ ...ctx, stack: saved.config.stack });
  writeState(ctx, { ...rest, ...saved.config, installedVersion: saved.toVersion, installedAt: ctx.now() });
  adminScript({ ...ctx, stack: saved.config.stack }, ['portal-publish'], { env: publishEnv(saved.config) });
  let tenantNote = '';
  if (saved.config.tenant?.distributionId) { // custom domains live outside the template: their /api origin must send the same origin secret as the stack
    try {
      const { refreshCustomDomains } = await import('./tenant.mjs');
      tenantNote = await refreshCustomDomains({ ...ctx, stack: saved.config.stack }, saved.config.tenant.distributionId, { say: ctx.progress ?? (() => {}) });
    } catch (e) {
      tenantNote = `Custom domains were not brought up to date (${e.message.split('\n')[0]}): their sites' /api calls may be refused until you run: ${cli(ctx)} custom-domains`;
    }
  }
  const release = releaseInfo(ctx);
  const editorCommand = release?.url ? `npx -y ${release.url} editor` : null; // the editor's teacher tools stay on the version they were set up with until this is run
  // going back: publishing the PREVIOUS release puts its portal pages, student kit and editor package back, and every student's next command syncs to it
  // (only a release from 2.0.0 on publishes the kit file hashes that make students follow; an older one would leave their projects on the new kit)
  const rollbackCommand = release?.repo && /^\d+\.\d+\.\d+$/.test(String(saved.fromVersion ?? '')) && saved.fromVersion !== saved.toVersion && !newerThan('2.0.0', saved.fromVersion)
    ? `npx -y https://github.com/${release.repo}/releases/download/v${saved.fromVersion}/class-platform-teacher-${saved.fromVersion}.tgz publish` : null;
  return { ok: true, version: saved.toVersion, portalUrl: outputs.PortalUrl, editorCommand, rollbackCommand,
    ...(tenantNote ? { customDomains: tenantNote } : {}),
    message: `Updated to ${saved.toVersion} and published the portal pages, the student kit and the MCP package.${tenantNote ? ` ${tenantNote}` : ''}${editorCommand ? ` To make your editor's teacher tools use this version too, run: ${editorCommand}` : ''}${rollbackCommand ? ` If students report a problem with the new student kit, put the previous kit back (it takes effect on their next command): ${rollbackCommand}` : ''}` };
}

/** Feature switch = a plan with that feature turned on or off. */
export const featurePlan = (ctx, feature, on, change = {}) => {
  const state = currentState(ctx);
  const wanted = (Array.isArray(feature) ? feature : [feature]).filter(Boolean);
  for (const name of wanted) if (!FEATURES[name]) throw new InstallError(`Unknown feature "${name}".`, `Choose from: ${Object.keys(FEATURES).join(', ')}.`);
  const features = new Set(state?.features ?? []);
  for (const name of wanted) { if (on) features.add(name); else features.delete(name); }
  return plan(ctx, { ...change, features: [...features] });
};

/** `custom-domains`: set the custom-domain pieces up on an existing platform (the install does this itself; this is for a platform that has none, or a retry). */
export async function setupCustomDomains(ctx) {
  const state = adoptState(ctx);
  if (!state) throw new InstallError('Nothing is installed here yet.', `Run \`${cli(ctx)} install\` first.`);
  const config = normalise({ ...state, features: [...new Set([...(state.features ?? []), 'customdomains'])], stack: state.stack, profile: ctx.profile || state.profile });
  const { enableCustomDomains } = await import('./tenant.mjs');
  const done = await enableCustomDomains(ctx, config, { say: ctx.progress });
  if (done.tenant) writeState(ctx, { ...state, features: config.features, tenant: done.tenant });
  return { ok: true, tenant: done.tenant, already: done.already ?? false, message: done.message };
}

/** `custom-domains --disable`: remove the custom-domain pieces and switch the feature off (the opposite of setupCustomDomains). */
export async function removeCustomDomains(ctx) {
  const state = adoptState(ctx);
  if (!state) throw new InstallError('Nothing is installed here yet.');
  const live = stackOutputs(ctx);
  const config = normalise({ ...state, features: (state.features ?? []).filter((f) => f !== 'customdomains'), tenant: null, stack: state.stack, profile: ctx.profile || state.profile });
  const { disableCustomDomains } = await import('./tenant.mjs');
  const done = await disableCustomDomains({ ...ctx, stack: state.stack }, { ...config, domain: live.parameters.RootDomain || config.domain }, { say: ctx.progress });
  if (!ctx.dryRun) writeState(ctx, { ...state, features: config.features, tenant: null });
  return done;
}

// ---------- secrets (AI keys) ----------
/** Store the AI keys in Secrets Manager (the name the template reads). Values come from a hidden prompt in the teacher's terminal, never from an editor. */
export function saveAiSecret(ctx, { managementKey, googleKey, name = aiSecretName(ctx) }) {
  const value = JSON.stringify({ ...(managementKey ? { OPENROUTER_MANAGEMENT_KEY: managementKey } : {}), ...(googleKey ? { GOOGLE_API_KEY: googleKey } : {}) });
  let exists = true;
  try { call(ctx, ['secretsmanager', 'describe-secret', '--secret-id', name]); } catch { exists = false; }
  if (ctx.dryRun) { ctx.would.push(`aws secretsmanager ${exists ? 'put-secret-value' : 'create-secret'} --name ${name} (value hidden)`); return { ok: true, name }; }
  if (exists) {
    const old = JSON.parse(call(ctx, ['secretsmanager', 'get-secret-value', '--secret-id', name, '--query', 'SecretString', '--output', 'text']) || '{}');
    ctx.aws(['secretsmanager', 'put-secret-value', '--secret-id', name, '--secret-string', JSON.stringify({ ...old, ...JSON.parse(value) })]);
  } else {
    ctx.aws(['secretsmanager', 'create-secret', '--name', name, '--secret-string', value]);
  }
  return { ok: true, name };
}

// ---------- environment check, destroy ----------
export function checkEnvironment(ctx) {
  const out = { ok: true, node: process.versions.node, repo: ctx.repo, template: existsSync(join(ctx.repo, 'template.yaml')) };
  if (!out.template) return { ...out, ok: false, message: 'This folder is not the platform repository (no template.yaml).' };
  const found = preflight(ctx);
  return { ...out, account: found.account, identity: found.arn, stackStatus: found.stackStatus, notes: found.notes, message: `Ready. AWS account ${found.account}${found.stackStatus ? `, stack ${ctx.stack}: ${found.stackStatus}` : ', no stack yet'}.` };
}

/** The student backend functions (`sd-<slug>`) of THIS platform. They are created at run time, so they are not part of the stack and deleting the stack leaves them
 *  behind (with no role to run as). A function counts as ours when its name starts with sd- AND it runs as this stack's sandbox role, so an unrelated function or
 *  another platform's student functions in the same account are never touched. Returns [] when they cannot be listed (the count is then unknown, not an error). */
export function studentFunctions(ctx, resources) {
  const role = resources.find((r) => r.LogicalResourceId === 'StudentSandboxRole' && r.ResourceStatus !== 'DELETE_COMPLETE')?.PhysicalResourceId;
  if (!role) return [];
  try {
    const names = call(ctx, ['lambda', 'list-functions', '--query', `Functions[?starts_with(FunctionName, 'sd-') && ends_with(Role, '/${role}')].FunctionName`], { json: true });
    return Array.isArray(names) ? names : [];
  } catch { return []; }
}

/** Delete a log group; one that is not there is fine. Lambda creates these itself, so the stack never owns them and never removes them. */
function deleteLogGroup(ctx, name) {
  try { call(ctx, ['logs', 'delete-log-group', '--log-group-name', name]); } catch { /* not there */ }
}

/** What `destroy` is about to remove, in numbers a teacher understands. Read only. */
export function inventory(ctx) {
  let resources = [];
  try { resources = call(ctx, ['cloudformation', 'list-stack-resources', '--stack-name', ctx.stack], { json: true }).StackResourceSummaries ?? []; } catch { return { exists: false }; }
  const live = resources.filter((r) => r.ResourceStatus !== 'DELETE_COMPLETE');
  const count = (type) => live.filter((r) => r.ResourceType === type).length;
  const tokens = live.find((r) => r.LogicalResourceId === 'TokensTable')?.PhysicalResourceId;
  let students = null;
  if (tokens) {
    try {
      students = call(ctx, ['dynamodb', 'scan', '--table-name', tokens, '--select', 'COUNT', '--filter-expression', 'begins_with(pk, :p)', '--expression-attribute-values', JSON.stringify({ ':p': { S: 'slug#' } })], { json: true }).Count ?? null;
    } catch { /* the count is only for the preview */ }
  }
  let portalUrl = null;
  try { portalUrl = stackOutputs(ctx).outputs.PortalUrl ?? null; } catch { /* no outputs */ }
  return { exists: true, portalUrl, students, buckets: count('AWS::S3::Bucket'), tables: count('AWS::DynamoDB::Table'), distributions: count('AWS::CloudFront::Distribution'), functions: count('AWS::Lambda::Function'), studentFunctions: studentFunctions(ctx, live).length, parameters: count('AWS::SSM::Parameter') };
}

/** Run the checks against the installed platform. `login` is {username, password} (used once, never stored) or null for the public checks only. */
export async function verifyInstall(ctx, { login = null, portal, siteBase = '' } = {}) {
  const found = stackOutputs(ctx);
  if (!found.status) throw new InstallError(`There is no stack "${ctx.stack}" in this account.`, `Run \`${cli(ctx)} install\` first.`);
  const url = portal ?? found.outputs.PortalUrl;
  const features = [...Object.entries(FEATURES).filter(([, p]) => found.parameters[p] === 'true').map(([f]) => f), ...(tenantFromParameters(found.parameters) ? ['customdomains'] : [])];
  const result = await runVerify({ portal: url, siteBase, login, features, repo: ctx.repo, fetchImpl: ctx.fetch ?? fetch, sleep: ctx.sleep, publish: ctx.publish, cleanup: async (slug) => { adminScript(ctx, ['verify-cleanup', slug]); } });
  if (found.parameters.ChatwootEnabled === 'true' && found.outputs.ChatwootWebhookUrl) { // the Chatwoot adapter: its tables, and its two public doors from outside
    const table = found.outputs.ChatwootTableName;
    result.checks.push({ name: 'Chatwoot: its table exists', ok: Boolean(table) && exists(ctx, ['dynamodb', 'describe-table', '--table-name', table]), detail: 'the Chatwoot table is missing (the stack\'s last apply may have failed)' });
    result.checks.push(...await chatwootChecks({ webhook: found.outputs.ChatwootWebhookUrl, fetchImpl: ctx.fetch ?? fetch }));
    const failed = result.checks.filter((c) => !c.ok && !c.warn && !(result.publicOnly && c.name === 'Signed-in checks'));
    Object.assign(result, { ok: failed.length === 0, failed: failed.length, ...(failed.length ? { message: `${failed.length} check${failed.length === 1 ? '' : 's'} failed: ${failed.map((c) => c.name).join('; ')}` } : {}) });
  }
  const alertSet = Boolean(found.parameters.AlertEmailParameter);
  let budgetSet = false;
  try { call(ctx, ['budgets', 'describe-budget', '--account-id', call(ctx, ['sts', 'get-caller-identity'], { json: true }).Account, '--budget-name', budgetName(ctx.stack)]); budgetSet = true; } catch { /* none, or not allowed to read it */ }
  const quotaNow = readLambdaQuota(ctx);
  const classReady = quotaNow !== null && capacityFor(quotaNow).BackendInflightGlobal >= CLASS_OF;
  const recommended = [
    { name: `Capacity: the account allows about ${CLASS_OF} student requests at once (recommended for a class)`, ok: classReady, warn: true, detail: quotaNow === null ? 'the Lambda concurrency limit could not be read' : `the limit is ${quotaNow} concurrent executions (about ${capacityFor(quotaNow).BackendInflightGlobal} requests at once). Request 1000 in Service Quotas, AWS Lambda, Concurrent executions, then run plan and apply` },
    { name: 'Alerts: an alert e-mail is set up (recommended)', ok: alertSet, warn: true, detail: `not set up: nobody is told about errors. Run: ${cli(ctx)} alerts --email <address>` },
    { name: 'Cost: a monthly budget with an e-mail alert exists (recommended)', ok: budgetSet, warn: true, detail: `not found. Run: ${cli(ctx)} alerts --email <address>` },
  ];
  return { ...result, checks: [...result.checks, ...recommended], portalUrl: url };
}

/** Delete every version and delete marker in a bucket (a versioned bucket cannot be deleted, or its stack removed, while it holds any). */
export function emptyBucket(ctx, bucket) {
  if (ctx.dryRun) { ctx.would.push(`empty bucket ${bucket} (all versions)`); return; }
  for (let round = 0; round < 100000; round += 1) {
    const page = call(ctx, ['s3api', 'list-object-versions', '--bucket', bucket, '--max-items', '100'], { json: true });
    const objects = [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])].map((o) => ({ Key: o.Key, VersionId: o.VersionId }));
    if (!objects.length) return;
    call(ctx, ['s3api', 'delete-objects', '--bucket', bucket, '--delete', JSON.stringify({ Objects: objects, Quiet: true })]);
  }
}

const exists = (ctx, args) => { try { call(ctx, args); return true; } catch { return false; } };

/**
 * Delete the platform. The sites bucket is emptied first, versions included (CloudFormation cannot remove a bucket that holds any). The installer's own
 * staging bucket always goes too. Resources the stack keeps on purpose (the student data table) and the AI secret stay unless `everything` is set, which
 * leaves the account as it was before the install: use it for a test account, not for a class that has data.
 */
export async function destroy(ctx, { everything = false } = {}) {
  const say = ctx.progress ?? (() => {});
  const account = call(ctx, ['sts', 'get-caller-identity'], { json: true }).Account;
  let resources = [];
  try { resources = call(ctx, ['cloudformation', 'list-stack-resources', '--stack-name', ctx.stack], { json: true }).StackResourceSummaries ?? []; } catch { /* no stack: only leftovers to clean */ }
  const of = (type) => resources.filter((r) => r.ResourceType === type && r.ResourceStatus !== 'DELETE_COMPLETE').map((r) => r.PhysicalResourceId);
  const secret = aiSecretName(ctx); // read before the stack goes: only THIS platform's AI secret, never another platform's in the same account
  const buckets = of('AWS::S3::Bucket');
  const tables = of('AWS::DynamoDB::Table');
  const parameters = of('AWS::SSM::Parameter');
  const studentFns = studentFunctions(ctx, resources);
  const removedFunctions = [];
  const failedFunctions = [];
  if (resources.length) {
    const { teardownCustomDomains } = await import('./tenant.mjs');
    await teardownCustomDomains(ctx, { say });
    // the students' own backend functions are not in the stack: delete them (and their log groups) first, or they would be left running as a deleted role
    for (const name of studentFns) {
      try { call(ctx, ['lambda', 'delete-function', '--function-name', name]); removedFunctions.push(name); } catch (e) { failedFunctions.push(`${name}: ${e.message}`); }
      deleteLogGroup(ctx, `/aws/lambda/${name}`);
    }
    say('Emptying the sites bucket (all versions)...');
    for (const bucket of buckets) emptyBucket(ctx, bucket);
    say('Deleting the stack. CloudFront takes a few minutes to remove...');
    call(ctx, ['cloudformation', 'delete-stack', '--stack-name', ctx.stack]);
    call(ctx, ['cloudformation', 'wait', 'stack-delete-complete', '--stack-name', ctx.stack]);
  }
  const kept = [];
  for (const bucket of buckets) { // a bucket the stack keeps (Retain) is still there after the stack is gone
    if (!exists(ctx, ['s3api', 'head-bucket', '--bucket', bucket])) continue;
    if (everything) { emptyBucket(ctx, bucket); call(ctx, ['s3api', 'delete-bucket', '--bucket', bucket]); } else kept.push(`bucket ${bucket}`);
  }
  for (const table of tables) {
    if (!exists(ctx, ['dynamodb', 'describe-table', '--table-name', table])) continue;
    if (everything) call(ctx, ['dynamodb', 'delete-table', '--table-name', table]); else kept.push(`table ${table}`);
  }
  for (const name of parameters) {
    if (!exists(ctx, ['ssm', 'get-parameter', '--name', name])) continue;
    if (everything) call(ctx, ['ssm', 'delete-parameter', '--name', name]); else kept.push(`parameter ${name}`);
  }
  // the platform's own functions' log groups: Lambda created them at the first run, so the stack never owned them; a clean account has none (kept by default: they help diagnose)
  if (everything) for (const fn of of('AWS::Lambda::Function')) deleteLogGroup(ctx, `/aws/lambda/${fn}`);
  try { call(ctx, ['budgets', 'delete-budget', '--account-id', account, '--budget-name', budgetName(ctx.stack)]); } catch { /* there was none */ }
  const alertParam = readState(ctx)?.alertParam || alertParamName(ctx.stack);
  if (everything && exists(ctx, ['ssm', 'get-parameter', '--name', alertParam])) call(ctx, ['ssm', 'delete-parameter', '--name', alertParam]);
  const staging = `${ctx.stack.toLowerCase()}-artifacts-${account}`;
  if (exists(ctx, ['s3api', 'head-bucket', '--bucket', staging])) { emptyBucket(ctx, staging); call(ctx, ['s3api', 'delete-bucket', '--bucket', staging]); }
  const hasSecret = exists(ctx, ['secretsmanager', 'describe-secret', '--secret-id', secret]);
  if (hasSecret && everything) call(ctx, ['secretsmanager', 'delete-secret', '--secret-id', secret, '--force-delete-without-recovery']);
  else if (hasSecret) kept.push(`secret ${secret} (your AI keys)`);
  if (!ctx.dryRun) { rmSync(statePath(ctx), { force: true }); if (legacyStateOf(ctx) && legacyPath(ctx) !== statePath(ctx)) rmSync(legacyPath(ctx), { force: true }); }
  const main = kept.length
    ? `Deleted the platform ${ctx.stack}. Kept on purpose (data you may want): ${kept.join(', ')}. For a completely clean account run destroy again with --everything. DNS records you added are yours to remove.`
    : `Deleted the platform ${ctx.stack} and everything the install created. DNS records you added are yours to remove.`;
  const functionsNote = removedFunctions.length ? `Also deleted ${removedFunctions.length} student backend function${removedFunctions.length === 1 ? '' : 's'} and their logs.` : '';
  const failedNote = failedFunctions.length ? `Could NOT delete these student functions: ${failedFunctions.join('; ')}. Delete each with: aws lambda delete-function --function-name <name>.` : '';
  const aiNote = hasSecret && everything ? 'If you used class AI, the per-student keys the platform created at OpenRouter stay valid until their spending cap: revoke them in your OpenRouter dashboard.' : '';
  return { ok: failedFunctions.length === 0, kept, removedFunctions, failedFunctions, message: [main, functionsNote, failedNote, aiNote].filter(Boolean).join(' ') };
}
